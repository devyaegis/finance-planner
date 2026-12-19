// Surplus Discord bot: the only file that talks to Discord. Everything else is in lib/.
const path = require('path');
const fs = require('fs');

const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile) && process.loadEnvFile) process.loadEnvFile(envFile);

const { Client, GatewayIntentBits, Events, REST, Routes, MessageFlags } = require('discord.js');
const FP = require('./lib/engine');
const { Store } = require('./lib/store');
const { DEFINITIONS, handlers, autocomplete, alertsForNewEntries, authorize } = require('./lib/commands');
const { due } = require('./lib/schedule');
const { createServer } = require('./lib/server');
const receipt = require('./lib/receipt');
const entry = require('./lib/entry');
const { personOf } = require('./lib/commands');
const ocr = require('./lib/ocr');
const flow = require('./lib/receiptflow');
const payslips = require('./lib/payslips');
const statements = require('./lib/statements');
const chatlog = require('./lib/chatlog');
const onboard = require('./lib/onboard');
const wishlist = require('./lib/wishlist');
const msg = require('./lib/messages');
const { missedMessages } = require('./lib/catchup');
const { Market } = require('./lib/market');
const advisor = require('./lib/advisor');
const product = require('./lib/product');

const env = process.env;
const storage = require('./lib/storage');
const DATA_FILE = storage.dataFile(env, path.join(__dirname, 'lib'));
const port = +(env.PORT || 8787);
const store = new Store(DATA_FILE, { timezone: env.TZ_NAME, appKey: env.APP_KEY || null });
// Payslips dropped here are read automatically; Discord uploads are copied here too (not with Supabase or on Render).
const PAYSLIP_DIR = env.RENDER ? null : payslips.folderFor(DATA_FILE, env);
const STATEMENT_DIR = env.RENDER ? null : statements.folderFor(DATA_FILE, env);
// The "Review in Surplus" button needs an address phones can open; no key in it (it's posted in the channel).
const REVIEW_URL = /^https:\/\//.test(env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '') ? (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL) : null;
const remote = require('./lib/remote');
// Market price history: cached next to your data, not inside it (it's large and easy to re-fetch).
const market = new Market(path.join(path.dirname(DATA_FILE), 'market.json'));
remote.attach(store);
// With Supabase on, the local file is only a cache: no disk needed.
const disk = remote.state.on ? { persistent: true, mount: 'supabase', warning: null } : storage.check(DATA_FILE, env);
if (remote.state.on) console.log(`Data: Supabase table ${remote.state.table}${remote.state.error ? ` (not reachable yet: ${remote.state.error})` : ''}, cached at ${DATA_FILE}`);
if (disk.warning) console.error(`⚠️  ${disk.warning}`);
else console.log(`Data: ${DATA_FILE}${disk.persistent ? ` (on the ${disk.mount} disk)` : ''} · backups in ${store.backupDir}`);
if (store.recovered) console.warn(`Data file was unreadable or missing: restored from backups/${store.recovered}`);
// Reminders, alerts and receipt photos all use one channel, found by name.
const CHANNEL_NAME = String(env.NOTIFY_CHANNEL || 'financial-obligations').replace(/^#/, '');
// What the setup checklist in the web app shows.
const status = {
  discord: env.DISCORD_TOKEN ? 'connecting' : 'not configured', tag: null, appId: env.DISCORD_APP_ID || null,
  servers: [], commands: 0, error: null, channelName: CHANNEL_NAME, channelFound: false, photos: false,
  get storage() { return { persistent: disk.persistent, warning: disk.warning, recovered: store.recovered, supabase: remote.state.on ? { ok: remote.state.ok, lastSaved: remote.state.lastSaved, error: remote.state.error } : null }; }
};
let client = null;

// Read a receipt photo: OCR on this server first; Claude only if OCR finds no total and a key is set.
function readSmart(buffer, mediaType, text) {
  return ocr.readReceiptSmart(buffer, {
    mediaType, expenses: store.state.expenses, ocr: text != null ? async () => text : undefined,
    readWithClaude: receipt.available() ? receipt.readReceipt : null
  });
}
const today = () => FP.localParts(new Date(), store.meta.timezone).date;

async function fetchAttachment(att) {
  const r = await fetch(att.url);
  if (!r.ok) throw new Error(`Could not download the attachment (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

function ctxFor(interaction) {
  return {
    store,
    userId: interaction.user.id,
    channelId: interaction.channelId,
    now: new Date(),
    fetchAttachment,
    readReceipt: async ({ data, mediaType }) => readSmart(Buffer.from(data, 'base64'), mediaType),
    publicUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || storage.localUrls(port).local,
    lanUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL ? null : storage.localUrls(port).lan
  };
}

// Our plain payloads -> discord.js message options.
function toDiscord(payload) {
  if (!payload) return { content: 'Done.' };
  const out = {};
  if (payload.content) out.content = payload.content;
  if (payload.embeds) out.embeds = payload.embeds;
  if (payload.components) out.components = payload.components;
  if (payload.files) out.files = payload.files.map(f => ({ attachment: f.data, name: f.name }));
  if (payload.ephemeral) out.flags = MessageFlags.Ephemeral;
  out.allowedMentions = { users: Object.keys(store.meta.people || {}) };
  return out;
}

async function sendToChannel(payload, fallbackChannelId) {
  const id = store.meta.channelId || fallbackChannelId;
  if (!id) return;
  try {
    const ch = await client.channels.fetch(id);
    if (ch && ch.isTextBased()) await ch.send(toDiscord(payload));
  } catch (e) {
    console.error('send failed:', e.message);
  }
}

function wire(client) {
client.on(Events.InteractionCreate, async interaction => {
  try {
    const command = interaction.isButton() ? 'button' : interaction.isModalSubmit() ? 'modal' : interaction.commandName;
    const denied = authorize(store, { userId: interaction.user.id, guildId: interaction.guildId, command });
    if (interaction.isAutocomplete()) {
      if (denied) { await interaction.respond([]); return; }
      const focused = interaction.options.getFocused(true);
      await interaction.respond(autocomplete(interaction.commandName, focused.name, focused.value, store));
      return;
    }
    if (denied) {
      if (interaction.isRepliable()) await interaction.reply({ content: denied, flags: MessageFlags.Ephemeral });
      return;
    }
    // Entry forms: a button or /entry mode:... opens a pre-filled form; submitting it saves.
    const me = personOf(store, interaction.user.id);
    const openForm = async (mode, who) => {
      if (mode === 'editgoal') return interaction.reply(toDiscord(entry.goalPicker(store)));
      const modal = entry.buildModal(mode, store, { who, today: FP.localParts(new Date(), store.meta.timezone).date });
      if (modal) await interaction.showModal(modal);
    };
    if (interaction.isButton() && interaction.customId.startsWith('entrybtn:')) {
      await openForm(interaction.customId.slice(9), me);
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'entry' && interaction.options.getString('mode')) {
      const who = interaction.options.getString('for') === 'partner' ? (me === 'a' ? 'b' : 'a') : me;
      await openForm(interaction.options.getString('mode'), who);
      return;
    }
    if (interaction.isStringSelectMenu() && interaction.customId === 'editgoal') {
      const modal = entry.editGoalModal(store, interaction.values[0]);
      if (modal) await interaction.showModal(modal);
      else await interaction.reply({ content: 'That goal no longer exists.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith('entry:')) {
      const [, mode, who] = interaction.customId.split(':');
      const fields = {};
      for (const [id, c] of interaction.fields.fields) fields[id] = c.value;
      const result = entry.applyModal(mode, fields, store, Object.assign(ctxFor(interaction), { who }));
      await interaction.reply(toDiscord(result.reply));
      for (const b of result.broadcast || []) await sendToChannel(b, interaction.channelId);
      return;
    }
    // Receipt photo confirmations
    if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('rcpt:')) {
      const [, action, id] = interaction.customId.split(':');
      if (action === 'item') { flow.setItem(store, id, interaction.values[0]); await interaction.update(toDiscord(flow.pendingMessage(store, id, today()))); return; }
      if (action === 'edit') { await interaction.showModal(flow.editModal(store, id, today())); return; }
      if (action === 'discard') { flow.discard(store, id); await interaction.update({ content: '🧾 Receipt discarded.', components: [] }); return; }
      if (action === 'save') {
        const r = flow.save(store, id, ctxFor(interaction));
        if (r.reply.ephemeral) { await interaction.reply(toDiscord(r.reply)); return; }
        await interaction.update(Object.assign(toDiscord(r.reply), { components: r.reply.components || [] }));
        for (const b of r.broadcast || []) await sendToChannel(b, interaction.channelId);
        return;
      }
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith('rcptmodal:')) {
      const id = interaction.customId.slice(10);
      const fields = {};
      for (const [fid, c] of interaction.fields.fields) fields[fid] = c.value;
      const r = flow.save(store, id, ctxFor(interaction), fields);
      if (r.reply.ephemeral || !interaction.isFromMessage()) await interaction.reply(toDiscord(r.reply));
      else await interaction.update(Object.assign(toDiscord(r.reply), { components: r.reply.components || [] }));
      for (const b of r.broadcast || []) await sendToChannel(b, interaction.channelId);
      return;
    }
    // Payslips: confirm, edit, whose, delete, update the salary
    if (interaction.isButton() && interaction.customId.startsWith('slip:')) {
      const [, action, id] = interaction.customId.split(':');
      if (action === 'edit') { await interaction.showModal(payslips.editModal(store, id)); return; }
      const r = payslips.act(store, action, id);
      if (r.reply) await interaction.reply({ content: r.reply, flags: MessageFlags.Ephemeral });
      else await interaction.update(toDiscord(r.update));
      return;
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith('slipmodal:')) {
      const fields = {};
      for (const [fid, c] of interaction.fields.fields) fields[fid] = c.value;
      const r = payslips.act(store, 'save', interaction.customId.slice(10), fields);
      if (r.reply) await interaction.reply({ content: r.reply, flags: MessageFlags.Ephemeral });
      else if (interaction.isFromMessage()) await interaction.update(toDiscord(r.update));
      else await interaction.reply(toDiscord(r.update));
      return;
    }
    // Bank statements: pick the account, add the new spending, skip, delete
    if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('stmt:')) {
      const [, action, id] = interaction.customId.split(':');
      const r = statements.act(store, action, id, interaction.isStringSelectMenu() ? interaction.values[0] : null, { by: me, url: REVIEW_URL });
      if (r.reply) await interaction.reply({ content: r.reply, flags: MessageFlags.Ephemeral });
      else await interaction.update(toDiscord(r.update));
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'statement') {
      const att = interaction.options.getAttachment('file');
      if (!att) { await interaction.reply({ content: 'Attach the statement (PDF, CSV or a screenshot).', flags: MessageFlags.Ephemeral }); return; }
      if (att.size > 20 * 1024 * 1024) { await interaction.reply({ content: 'That file is over 20 MB.', flags: MessageFlags.Ephemeral }); return; }
      await interaction.deferReply();
      const r = await statements.handleDocument(store, await fetchAttachment(att), { mediaType: (att.contentType || '').split(';')[0], name: att.name, by: me, source: 'discord', dir: STATEMENT_DIR, payslipDir: PAYSLIP_DIR, want: 'statement' });
      await interaction.editReply(toDiscord(docReply(r)));
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'payslip') {
      const att = interaction.options.getAttachment('file');
      if (!att || !(payslips.isPdf(null, { mediaType: att.contentType, name: att.name }) || /^image\//.test(att.contentType || ''))) { await interaction.reply({ content: 'Attach the payslip as a PDF or a photo.', flags: MessageFlags.Ephemeral }); return; }
      if (att.size > 20 * 1024 * 1024) { await interaction.reply({ content: 'That file is over 20 MB.', flags: MessageFlags.Ephemeral }); return; }
      await interaction.deferReply();
      const forWho = interaction.options.getString('for');
      // through the shared reader, so a locked PDF opens with the passwords saved on the PC
      const r = await statements.handleDocument(store, await fetchAttachment(att), { mediaType: (att.contentType || '').split(';')[0], name: att.name, by: me, who: forWho === 'partner' ? (me === 'a' ? 'b' : 'a') : forWho === 'me' ? me : null, source: 'discord', dir: STATEMENT_DIR, payslipDir: PAYSLIP_DIR, want: 'payslip' });
      await interaction.editReply(toDiscord(docReply(r)));
      return;
    }
    // Goal strategy and investments
    if (interaction.isChatInputCommand() && interaction.commandName === 'goalplan') {
      const rule = interaction.options.getString('rule');
      if (rule) { await interaction.reply({ content: advisor.setStrategy(store, rule) }); await interaction.followUp(toDiscord(advisor.goalPlan(store.state, today()))); return; }
      await interaction.reply(toDiscord(advisor.goalPlan(store.state, today())));
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('gstrat:')) {
      advisor.setStrategy(store, interaction.customId.slice(7));
      await interaction.update(toDiscord(advisor.goalPlan(store.state, today())));
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'priority') {
      await interaction.reply(toDiscord(advisor.setImportance(store, interaction.options.getString('goal'), interaction.options.getString('level'))));
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'stock') {
      await interaction.deferReply();
      const sym = interaction.options.getString('symbol');
      const q = await market.quote(sym).catch(e => ({ error: e.message }));
      await interaction.editReply(toDiscord(advisor.stock(store.state, Object.assign(q, { requested: sym }))));
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'watch') {
      await interaction.reply({ content: advisor.watchChange(store, interaction.options.getString('action'), interaction.options.getString('symbol')) });
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('watch:add:')) {
      await interaction.reply({ content: advisor.watchChange(store, 'add', interaction.customId.slice(10)) });
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'invest') {
      await interaction.deferReply();
      const inv = store.state.investments || { watchlist: [], holdings: [] };
      const quotes = await market.quotes([...new Set([...inv.watchlist, ...inv.holdings.map(h => h.symbol)])]);
      await interaction.editReply(toDiscord(advisor.invest(store.state, quotes, await market.fx())));
      return;
    }
    // Product links -> goals
    if (interaction.isChatInputCommand() && interaction.commandName === 'want') {
      const url = (product.findUrls(interaction.options.getString('link')) || [])[0];
      if (!url) { await interaction.reply({ content: 'Paste a full link, starting with https://', flags: MessageFlags.Ephemeral }); return; }
      await interaction.deferReply();
      const item = await wishlist.read(url);
      const text = [interaction.options.getString('for') ? `for ${interaction.options.getString('for')}` : '', interaction.options.getString('by') ? `by ${interaction.options.getString('by')}` : '', interaction.options.getNumber('price') || ''].join(' ');
      const id = wishlist.newPending(store, item, { by: me, userId: interaction.user.id, text, today: today() });
      await interaction.editReply(toDiscord(wishlist.pendingMessage(store, id)));
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('link:')) {
      const [, action, id, price] = interaction.customId.split(':');
      if (action === 'add') {
        const modal = wishlist.modal(store, id, today());
        if (modal) await interaction.showModal(modal);
        else await interaction.reply({ content: 'That link has expired. Paste it again.', flags: MessageFlags.Ephemeral });
      } else if (action === 'dismiss') {
        if (store.meta.pendingLinks) { delete store.meta.pendingLinks[id]; store.save(); }
        await interaction.update({ content: 'Dismissed.', embeds: [], components: [] });
      } else if (action === 'retarget') {
        await interaction.update({ content: `${interaction.message.content}\n${wishlist.retarget(store, id, price)}`, components: [] });
      } else if (action === 'keep') {
        await interaction.update({ components: [] });
      }
      return;
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith('link:save:')) {
      const fields = {};
      for (const [fid, c] of interaction.fields.fields) fields[fid] = c.value;
      const r = wishlist.save(store, interaction.customId.slice(10), fields, { now: new Date(), who: me });
      if (r.reply.ephemeral || !interaction.isFromMessage()) await interaction.reply(toDiscord(r.reply));
      else await interaction.update(Object.assign(toDiscord(r.reply), { components: [] }));
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'start') {
      await interaction.reply(toDiscord(onboard.start(store, { userId: interaction.user.id, restart: true })));
      if (!store.meta.people[interaction.user.id]) { store.meta.people[interaction.user.id] = Object.values(store.meta.people).includes('a') ? 'b' : 'a'; store.save(); }
      return;
    }
    // /receipt photo: same read-and-confirm flow as posting a photo in the channel
    if (interaction.isChatInputCommand() && interaction.commandName === 'receipt') {
      const att = interaction.options.getAttachment('photo');
      if (!att || !/^image\//.test(att.contentType || '')) { await interaction.reply({ content: 'Attach a photo of the receipt.', flags: MessageFlags.Ephemeral }); return; }
      await interaction.deferReply();
      const read = await readSmart(await fetchAttachment(att), att.contentType.split(';')[0]);
      const pick = interaction.options.getString('item');
      if (pick && store.state.expenses.some(e => e.id === pick)) read.expenseId = pick;
      const id = flow.newPending(store, read, { by: me, userId: interaction.user.id });
      await interaction.editReply(toDiscord(flow.pendingMessage(store, id, today())));
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('undomany:')) {
      const n = chatlog.undoMany(store, interaction.customId.slice(9).split(','));
      await interaction.update({ content: n ? `↩️ Undone (${n} entr${n === 1 ? 'y' : 'ies'} removed).` : 'Already removed.', components: [] });
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('undo:')) {
      const r = await handlers.undoButton(interaction.customId.slice(5), ctxFor(interaction));
      await interaction.reply(toDiscord(r.reply));
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('undogoal:')) {
      const r = await handlers.undoGoalButton(interaction.customId.slice(9), ctxFor(interaction));
      await interaction.reply(toDiscord(r.reply));
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    const handler = handlers[interaction.commandName];
    if (!handler) return;
    const options = {};
    for (const o of interaction.options.data) options[o.name] = o.attachment ? { url: o.attachment.url, contentType: o.attachment.contentType, size: o.attachment.size, name: o.attachment.name } : o.value;
    // Receipts and file imports can take a few seconds; tell Discord we're on it.
    const slow = ['receipt', 'sync'].includes(interaction.commandName);
    if (slow) await interaction.deferReply();
    const result = await handler(options, ctxFor(interaction));
    const reply = toDiscord(result.reply);
    if (slow) {
      delete reply.flags;   // a deferred reply keeps the visibility it started with
      await interaction.editReply(reply);
    } else {
      await interaction.reply(reply);
    }
    for (const b of result.broadcast || []) await sendToChannel(b, interaction.channelId);
  } catch (e) {
    console.error(e);
    const r = { content: 'Something went wrong handling that. Try again in a moment.', flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.followUp(r).catch(() => {});
    else if (interaction.isRepliable()) await interaction.reply(r).catch(() => {});
  }
});

// Photos posted in the reminders channel are read as receipts.
client.on(Events.MessageCreate, message => { handleMessage(message); });

// One message in the channel. Also used to catch up on messages sent while the bot was
// off: then `late` is true, and dates come from when the message was sent.
async function handleMessage(message, { late = false } = {}) {
  try {
    if (message.author.bot || !message.guildId) return null;
    if (!store.meta.channelId || message.channelId !== store.meta.channelId) return null;
    markSeen(message.id);
    const sentAt = late ? message.createdAt : new Date();
    const day = FP.localParts(sentAt, store.meta.timezone).date;
    const today = () => day;
    const tag = late ? `🕘 _Sent ${fmtWhen(sentAt)}, while I was off._\n` : '';
    const images = [...message.attachments.values()].filter(a => /^image\//.test(a.contentType || ''));
    const pdfs = [...message.attachments.values()].filter(a => payslips.isPdf(null, { mediaType: a.contentType, name: a.name }) || statements.isCsv({ mediaType: a.contentType, name: a.name }));
    const files = images.length + pdfs.length;
    // "@Surplus couple" works even without the Message Content intent
    const botId = client.user && client.user.id;
    message.content = String(message.content || '').replace(new RegExp(`<@!?${botId}>`, 'g'), '').trim();
    if (!message.content && !files && !status.photos) {
      // Discord hid the text from us: say so (at most every 10 minutes)
      if (Date.now() - (status.hintAt || 0) > 600000) {
        status.hintAt = Date.now();
        await message.reply({ content: INTENT_HINT, allowedMentions: { repliedUser: false } }).catch(() => {});
      }
      return;
    }
    // First run / setup chat: the bot asks, you answer here. While slots are free, answering claims one.
    if (!files && (onboard.active(store) || (!store.hasPlan() && !store.meta.onboard))) {
      const denied = authorize(store, { userId: message.author.id, guildId: message.guildId, command: 'iam' });
      if (denied) { await message.reply({ content: denied, allowedMentions: { repliedUser: false } }).catch(() => {}); return; }
      if (!store.meta.people[message.author.id]) {
        const taken = new Set(Object.values(store.meta.people));
        store.meta.people[message.author.id] = taken.has('a') ? 'b' : 'a';
        store.save();
      }
      const r = onboard.active(store) ? onboard.answer(store, message.content, { userId: message.author.id }) : onboard.start(store, { userId: message.author.id });
      if (r) await message.reply(Object.assign(toDiscord(r), { allowedMentions: { repliedUser: false } }));
      return 'setup';
    }
    if (authorize(store, { userId: message.author.id, guildId: message.guildId, command: 'receipt' })) return null;   // not the household: ignore
    const by = personOf(store, message.author.id);
    // A product link: read the price and offer to make it a goal.
    const urls = files ? [] : product.findUrls(message.content);
    if (urls.length) {
      const note = await message.reply({ content: '🔎 Reading that link…', allowedMentions: { repliedUser: false } });
      // Discord adds its own link preview to the message a moment later; use it too.
      const [page, embeds] = await Promise.all([
        product.fetchProduct(urls[0]),
        new Promise(r => setTimeout(r, 2500)).then(() => message.fetch().then(m => m.embeds.map(e => e.toJSON ? e.toJSON() : e)).catch(() => []))
      ]);
      const item = product.merge(page, product.fromEmbeds(embeds, urls[0]));
      item.url = urls[0];
      if (!item.title && !item.price && page.error) item.error = page.error;
      const id = wishlist.newPending(store, item, { by, userId: message.author.id, text: message.content, today: today() });
      const card = toDiscord(wishlist.pendingMessage(store, id));
      if (tag) card.content = tag + (card.content || '');
      await note.edit(card);
      return 'link';
    }
    // Typed expenses: "jeep 13", one per line
    if (!files) {
      const { entries } = chatlog.parseChat(message.content, store, { by, today: today(), botId: client.user && client.user.id });
      if (!entries.length) return null;
      const r = chatlog.logChat(store, entries, { store, userId: message.author.id, channelId: message.channelId, now: sentAt });
      const reply = toDiscord(r.reply);
      if (tag) reply.content = tag + (reply.content || '');
      await message.reply(Object.assign(reply, { allowedMentions: { repliedUser: false } }));
      for (const b of r.broadcast) await sendToChannel(b, message.channelId);
      return { logged: entries.length, total: entries.reduce((a, e) => a + e.amount, 0) };
    }
    // PDFs and CSVs are payslips or bank statements, depending on what they say. A photo is a
    // payslip or statement screenshot if its text reads like one, otherwise a receipt.
    let kind = null;
    for (const att of pdfs.slice(0, 3)) {
      if (att.size > 20 * 1024 * 1024) { await message.reply('That file is over 20 MB.'); continue; }
      const note = await message.reply({ content: '📄 Reading…', allowedMentions: { repliedUser: false } });
      const r = await statements.handleDocument(store, await fetchAttachment(att), { mediaType: (att.contentType || '').split(';')[0], name: att.name, by, source: 'discord', dir: STATEMENT_DIR, payslipDir: PAYSLIP_DIR });
      const card = toDiscord(docReply(r));
      if (tag) card.content = tag + (card.content || '');
      await note.edit(card);
      kind = kind || r.kind || 'document';
    }
    for (const att of images.slice(0, 3)) {
      if (att.size > 15 * 1024 * 1024) { await message.reply('That photo is over 15 MB; send a smaller one.'); continue; }
      const note = await message.reply({ content: '🧾 Reading…', allowedMentions: { repliedUser: false } });
      const buffer = await fetchAttachment(att);
      const text = await ocr.ocrText(buffer).catch(() => null);
      if (text && !FP.looksLikePayslip(text) && FP.looksLikeStatement(text)) {
        const r = await statements.handleDocument(store, buffer, { text, name: att.name, by, source: 'discord', dir: STATEMENT_DIR });
        if (r.kind === 'statement' && !r.r.error) {
          const card = toDiscord(docReply(r));
          if (tag) card.content = tag + (card.content || '');
          await note.edit(card);
          kind = 'statement';
          continue;
        }
      }
      if (text && FP.looksLikePayslip(text)) {
        const r = await payslips.ingest(store, buffer, { text, name: att.name, by, source: 'discord', dir: PAYSLIP_DIR });
        const card = toDiscord(slipReply(r));
        if (tag) card.content = tag + (card.content || '');
        await note.edit(card);
        kind = 'payslip';
        continue;
      }
      kind = kind || 'receipt';
      const read = await readSmart(buffer, att.contentType.split(';')[0], text);
      if (late && !read.date) read.date = day;   // a receipt without a readable date: the day it was sent
      const id = flow.newPending(store, read, { by, userId: message.author.id });
      const card = toDiscord(flow.pendingMessage(store, id, today()));
      if (tag) card.content = tag + (card.content || '');
      await note.edit(card);
    }
    return kind;
  } catch (e) {
    console.error('message:', e);
    await message.reply({ content: 'Something went wrong handling that. Try again, or type `/start`.', allowedMentions: { repliedUser: false } }).catch(() => {});
    return null;
  }
}

client.once(Events.ClientReady, async c => {
  console.log(`Logged in as ${c.user.tag}`);
  Object.assign(status, { discord: 'online', tag: c.user.tag, appId: env.DISCORD_APP_ID || c.application.id, servers: c.guilds.cache.map(g => g.name) });
  setInterval(() => tick().catch(e => console.error('tick:', e.message)), 60000);
  await resolveChannel();
  // Say it where you'll see it: data that a deploy would erase, or a restore from backup.
  if (disk.warning) await sendToChannel({ content: `⚠️ **Your data isn't safe yet.** ${disk.warning}` });
  if (store.recovered) await sendToChannel({ content: `🛟 The data file couldn't be read, so I restored the latest backup (\`${store.recovered}\`). Check that recent entries are there.` });
  await catchUp();
  tick().catch(() => {});
  await registerCommands();
});

client.on(Events.GuildCreate, guild => {
  status.servers = client.guilds.cache.map(g => g.name);
  resolveChannel();
  if (!status.commands && (!env.DISCORD_GUILD_ID || guild.id === env.DISCORD_GUILD_ID)) registerCommands();
});
client.on(Events.GuildDelete, () => { status.servers = client.guilds.cache.map(g => g.name); });
client.on(Events.ChannelCreate, ch => { if (ch.name === CHANNEL_NAME) resolveChannel(); });
}

/* ---------- messages sent while the bot was off ---------- */
// Discord keeps the channel's messages, so nothing typed while this PC was off is lost:
// the bot remembers the last message it handled, and on start reads everything after it.
const CATCH_UP_DAYS = 30;
const newer = (a, b) => !b || BigInt(a) > BigInt(b);
function markSeen(id) {
  if (newer(id, store.meta.lastMessageId)) { store.meta.lastMessageId = id; store.save(); }
}
const fmtWhen = d => d.toLocaleString('en-PH', { timeZone: store.meta.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

async function catchUp() {
  if (catchUp.running || !store.meta.channelId) return;
  catchUp.running = true;
  try {
    const ch = await client.channels.fetch(store.meta.channelId).catch(() => null);
    if (!ch || !ch.isTextBased()) return;
    const last = store.meta.lastMessageId;
    if (!last) {   // first start with this feature: just remember where we are
      const latest = await ch.messages.fetch({ limit: 1 }).catch(() => null);
      if (latest && latest.first()) markSeen(latest.first().id);
      return;
    }
    const { todo, newest } = await missedMessages(ch, last, { days: CATCH_UP_DAYS });
    if (!todo.length) { if (newest) markSeen(newest); return; }
    if (!status.photos) {
      await sendToChannel({ content: `🕘 ${todo.length} message${todo.length === 1 ? '' : 's'} came in while I was off, but I can't read message text yet. ${INTENT_HINT}` });
      return;   // keep lastMessageId, so they're read once the intent is on
    }
    console.log(`Catching up on ${todo.length} message(s) sent while offline`);
    await sendToChannel({ content: `🕘 Back online. Going through **${todo.length}** message${todo.length === 1 ? '' : 's'} sent while I was off, in order…` });
    let logged = 0, total = 0, other = 0;
    for (const m of todo) {
      const r = await handleMessage(m, { late: true });
      if (r && r.logged) { logged += r.logged; total += r.total; } else if (r) other++;
    }
    const parts = [];
    if (logged) parts.push(`logged **${logged}** entr${logged === 1 ? 'y' : 'ies'} (${msg.money(store.state, total)}), each dated when you sent it`);
    if (other) parts.push(`${other} receipt${other === 1 ? '' : 's'}, link${other === 1 ? '' : 's'} or setup answer${other === 1 ? '' : 's'} handled above`);
    await sendToChannel({ content: `✅ Caught up: ${parts.join('; ') || 'nothing to log'}. Undo any of them with the buttons above.` });
  } catch (e) {
    const access = /Missing Access|Missing Permissions/i.test(e.message);
    console.error('catch-up:', e.message);
    if (access) await sendToChannel({ content: '⚠️ I couldn\'t read messages sent while I was off: give me **Read Message History** in this channel (channel settings → Permissions → Surplus).' });
  } finally { catchUp.running = false; }
}

// Find #financial-obligations (or NOTIFY_CHANNEL) and use it for everything.
const INTENT_HINT = '⚠️ **I can\'t read messages in this channel yet.** In the Discord Developer Portal, open your app → **Bot** → turn on **Message Content Intent** → Save, then restart the bot (Render → your service → **Manual Deploy → Restart** or **Restart service**). Until then, start your reply with a mention, e.g. `@Surplus couple`.';

async function resolveChannel() {
  try {
    if (store.meta.channelId) {
      const ch = await client.channels.fetch(store.meta.channelId).catch(() => null);
      if (ch) { status.channelFound = true; status.channelName = ch.name; return; }
      store.meta.channelId = null;
    }
    const guilds = env.DISCORD_GUILD_ID ? [client.guilds.cache.get(env.DISCORD_GUILD_ID)].filter(Boolean) : [...client.guilds.cache.values()];
    for (const g of guilds) {
      const chans = await g.channels.fetch();
      const ch = chans.find(c => c && c.name === CHANNEL_NAME && c.isTextBased());
      if (ch) {
        store.meta.channelId = ch.id;
        store.save();
        Object.assign(status, { channelFound: true, channelName: ch.name });
        console.log(`Using #${ch.name} for reminders and receipts`);
        // A blank copy: greet the household and start the setup chat.
        if (!store.hasPlan() && !store.meta.onboard) {
          const hello = toDiscord(onboard.start(store, {}));
          if (!status.photos) hello.content += `\n\n${INTENT_HINT}`;
          await ch.send(hello).catch(e => console.error('welcome:', e.message));
        }
        return;
      }
    }
    status.channelFound = false;
  } catch (e) {
    console.error('channel lookup:', e.message);
  }
}

// What to show after reading a payslip.
function slipReply(r) {
  if (r.error) return { content: `💼 ${r.error}` };
  if (r.duplicate) return Object.assign(payslips.card(store, r.duplicate.id), { content: `💼 I already have this payslip (same pay date and net pay):\n${payslips.card(store, r.duplicate.id).content}` });
  return payslips.card(store, r.slip.id);
}

// After reading any document: the payslip or statement card, or why it couldn't be read.
function docReply(r) {
  if (r.locked) return { content: `🔒 That PDF is password-protected and none of the saved passwords open it.${STATEMENT_DIR ? ' I kept it in the Statements/Locked folder on the PC.' : ''} On the PC, run:\n\`cd ${__dirname} && node passwords.js add <bank name>\`\nand type the password there (never send it here). I'll open it within a minute after that.` };
  if (r.error) return { content: `📄 ${r.error}` };
  if (r.kind === 'payslip') return slipReply(r.r);
  const x = r.r;
  if (x.error) return { content: `🏦 ${x.error}` };
  if (x.duplicate) { const c = statements.card(store, x.duplicate.id, { url: REVIEW_URL }); return Object.assign(c, { content: `🏦 I already have this statement:\n${c.content}` }); }
  return statements.card(store, x.statement.id, { url: REVIEW_URL });
}

// The statements drop folder: PDFs and CSVs from the bank or e-wallet app. Locked ones wait in
// Locked/ and are retried whenever a password is added with `node passwords.js add`.
if (STATEMENT_DIR) {
  const scan = () => statements.scanFolder(store, STATEMENT_DIR, {
    payslipDir: PAYSLIP_DIR,
    onDoc: async r => {
      if (!client || !client.isReady()) return;
      if (r.locked) return sendToChannel(docReply({ locked: true }));
      if (r.error) return sendToChannel({ content: `🏦 Couldn't read **${r.name}** from the statements folder: ${r.error} (moved to Unreadable/)` });
      const c = r.statement ? statements.card(store, r.statement.id, { url: REVIEW_URL }) : payslips.card(store, r.slip.id);
      if (r.unlocked) c.content = `🔓 Opened **${r.name}** with the saved password.\n` + c.content;
      await sendToChannel(c);
    }
  });
  setInterval(() => scan().catch(e => console.error('statements:', e.message)), 60000).unref();
  setTimeout(() => scan().catch(() => {}), 7000).unref();
  console.log(`Statements: drop PDFs or CSVs into ${STATEMENT_DIR}`);
}

// The payslip drop folder: checked every minute, whether or not Discord is connected.
if (PAYSLIP_DIR) {
  const scan = () => payslips.scanFolder(store, PAYSLIP_DIR, {
    onSlip: async r => {
      if (!client || !client.isReady()) return;
      await sendToChannel(r.error ? { content: `💼 Couldn't read **${r.name}** from the payslip folder: ${r.error} (moved to Unreadable/)` } : payslips.card(store, r.slip.id));
    }
  });
  setInterval(() => scan().catch(e => console.error('payslips:', e.message)), 60000).unref();
  setTimeout(() => scan().catch(() => {}), 5000).unref();
  console.log(`Payslips: drop PDFs or photos into ${PAYSLIP_DIR}`);
}

// Scheduled nudges and summaries: check once a minute.
let checking = false;
async function tick() {
  for (const n of due(store.state, store.meta, new Date())) {
    if (!store.meta.channelId) break;
    store.meta.sent[n.key] = new Date().toISOString();
    store.save();
    await sendToChannel(n.payload);
  }
  // Keep watchlist prices fresh (and record the PSEi's daily close) a few times a day.
  if (!market.refreshing && Date.now() - (market.lastRefresh || 0) > 3 * 3600000) {
    market.refreshing = true; market.lastRefresh = Date.now();
    const inv = store.state.investments || {};
    const syms = [...new Set(['PSEI', ...(inv.watchlist || []), ...(inv.holdings || []).map(h => h.symbol)])];
    (async () => { for (const s of syms) await market.series(s).catch(() => {}); })().finally(() => { market.refreshing = false; });
  }
  // Daily price check for goals with a shop link (a few per minute, one at a time).
  if (checking || !store.meta.channelId) return;
  checking = true;
  try {
    for (const g of wishlist.checksDue(store, new Date())) {
      const item = await product.fetchProduct(g.url);
      const note = wishlist.applyCheck(store, g.id, item, new Date());
      if (note) await sendToChannel(note);
    }
  } finally { checking = false; }
}

async function registerCommands() {
  const appId = env.DISCORD_APP_ID || client.application.id;
  const route = env.DISCORD_GUILD_ID ? Routes.applicationGuildCommands(appId, env.DISCORD_GUILD_ID) : Routes.applicationCommands(appId);
  try {
    await new REST().setToken(env.DISCORD_TOKEN).put(route, { body: DEFINITIONS });
    status.commands = DEFINITIONS.length;
    status.error = null;
    console.log(`Registered ${DEFINITIONS.length} commands ${env.DISCORD_GUILD_ID ? 'in your server' : 'globally (can take up to an hour to appear)'}`);
  } catch (e) {
    // Usually: the bot hasn't been invited to DISCORD_GUILD_ID yet. We retry when it joins.
    status.error = env.DISCORD_GUILD_ID && !client.guilds.cache.has(env.DISCORD_GUILD_ID)
      ? 'The bot isn\'t in your server yet. Use the invite link; commands register as soon as it joins.'
      : `Registering commands failed: ${e.message}. Check DISCORD_APP_ID and DISCORD_GUILD_ID.`;
    console.error(status.error);
  }
}

// The web app and its sync API.

const server = createServer(store, {
  // The website's receipt scanner on the hosted app uses the same OCR-first reader.
  readReceipt: async ({ data, mediaType }) => {
    const r = await readSmart(Buffer.from(data, 'base64'), mediaType);
    if (!r.total) throw Object.assign(new Error('Could not find a total on that photo.'), { code: 'unreadable' });
    return r;
  },
  // Payslips and statements uploaded on the website: same reader as Discord and the folders.
  readDocument: async ({ data, name, mediaType, want, who, by, password }) => {
    const r = await statements.handleDocument(store, Buffer.from(data, 'base64'), { mediaType, name, by, who, want, password, source: 'web', keepLocked: false, dir: STATEMENT_DIR, payslipDir: PAYSLIP_DIR });
    return statements.webResult(r, { password, folder: !!STATEMENT_DIR });
  },
  readProduct: url => wishlist.read(url),
  market: async symbols => {
    const quotes = await market.quotesFast(symbols);
    const fxQ = market.data.series['USDPHP=X'];
    if (!fxQ) market.series('USDPHP=X').catch(() => {});
    return { quotes, fx: fxQ && fxQ.points.length ? { USD: fxQ.points[fxQ.points.length - 1].close } : {}, loading: Object.values(quotes).some(q => q.loading || q.refreshing) };
  },
  status: () => status,
  onChange: ({ incoming }) => {
    // Entries logged on a phone can push an item past 80% or 100%: tell the channel.
    for (const b of alertsForNewEntries(store, incoming, new Date())) sendToChannel(b);
  }
});
server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${port} is already in use: Surplus is probably already running (check your other windows), or set PORT to another number.`);
  else console.error('web server:', e.message);
  process.exit(1);
});
server.listen(port, () => {
  const hosted = env.PUBLIC_URL || env.RENDER_EXTERNAL_URL;
  if (hosted) return console.log(`Web app and sync on port ${port} (private link: /link in Discord)`);
  const u = storage.localUrls(port);
  const key = encodeURIComponent(store.meta.appKey);
  console.log(`\n  Surplus is running. Keep this window open.\n  Open on this computer:  ${u.local}/?key=${key}`);
  if (u.lan) console.log(`  Phones on your Wi-Fi:   ${u.lan}/?key=${key}`);
  console.log(`  Your data:              ${env.DATA_SHOWN_AS || DATA_FILE}\n`);
  if (env.OPEN_BROWSER === '1') openBrowser(`${u.local}/?key=${key}`);
});

function openBrowser(url) {
  const { spawn } = require('child_process');
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch (_) { /* the link is printed above */ }
}

// Reading photos posted in the channel needs Discord's Message Content intent
// (Developer Portal -> Bot -> Privileged Gateway Intents). Without it the bot still
// runs, and /receipt still works.
async function start(withPhotos) {
  // GuildMessages isn't privileged: without Message Content we still see messages,
  // with text only when they @mention the bot, so the bot can say what's wrong.
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages];
  if (withPhotos) intents.push(GatewayIntentBits.MessageContent);
  client = new Client({ intents });
  wire(client);
  status.photos = withPhotos;   // set before login: the ready handler reads it
  try {
    await client.login(env.DISCORD_TOKEN);
  } catch (e) {
    status.photos = false;
    if (withPhotos && /disallowed intents/i.test(e.message)) {
      console.warn('Message Content intent is off: photos posted in the channel won\'t be read (use /receipt, or turn the intent on).');
      client.destroy();
      status.photoHint = 'Turn on Message Content Intent (Developer Portal → Bot) so photos posted in the channel are read. /receipt works meanwhile.';
      return start(false);
    }
    status.discord = 'error';
    // A bad token won't fix itself; anything else (no network yet at boot, Discord down) is retried.
    if (/token/i.test(e.code || '') || /invalid token|TokenInvalid|401/i.test(e.message)) {
      status.error = `Discord login failed: ${e.message}. Check DISCORD_TOKEN.`;
      console.error(status.error);
    } else {
      status.error = `Can't reach Discord yet (${e.message}); retrying in 30 seconds.`;
      console.error(status.error);
      try { client.destroy(); } catch (_) { /* already closed */ }
      setTimeout(() => start(withPhotos), 30000);
    }
  }
}

if (!env.DISCORD_TOKEN) {
  console.warn('DISCORD_TOKEN is not set: running the web app and sync only. See bot/README.md.');
} else {
  start(String(env.RECEIPT_PHOTOS || 'on').toLowerCase() !== 'off');
}

process.on('SIGTERM', async () => { store.save(); await remote.flush(store).catch(() => {}); await ocr.shutdown(); process.exit(0); });
