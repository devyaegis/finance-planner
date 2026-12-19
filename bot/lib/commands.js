// Slash command definitions and their handlers.
// Handlers are plain functions of (options, ctx) so they can be tested without Discord.
const FP = require('./engine');
const msg = require('./messages');

const T = { STRING: 3, INTEGER: 4, NUMBER: 10, ATTACHMENT: 11 };

const ENTRY_CHOICES = [
  ['spend', 'Spending'], ['goal', 'Add to a goal'], ['newgoal', 'New goal'], ['editgoal', 'Edit or delete a goal'], ['income', 'Income'],
  ['budget', 'Budget'], ['balances', 'Balances / monthly check-in'], ['plan', 'Plan settings'], ['about', 'About us']
].map(([value, name]) => ({ name, value }));

const DEFINITIONS = [
  {
    name: 'entry', description: 'Open a pre-filled form to enter or update anything: spending, goals, income, budget, balances',
    options: [
      { type: T.STRING, name: 'mode', description: 'What to enter (leave out to get buttons for everything)', choices: ENTRY_CHOICES },
      { type: T.STRING, name: 'for', description: 'Whose income (default: you)', choices: [{ name: 'Me', value: 'me' }, { name: 'My partner', value: 'partner' }] }
    ]
  },
  {
    name: 'spent', description: 'Log something you spent',
    options: [
      { type: T.NUMBER, name: 'amount', description: 'How much', required: true, min_value: 0.01 },
      { type: T.STRING, name: 'item', description: 'Budget item (start typing)', autocomplete: true },
      { type: T.STRING, name: 'note', description: 'What it was, e.g. "lunch with team"', max_length: 80 },
      { type: T.STRING, name: 'who', description: 'Who paid (default: you)', choices: [{ name: 'Me', value: 'me' }, { name: 'My partner', value: 'partner' }] },
      { type: T.STRING, name: 'date', description: '"yesterday" or YYYY-MM-DD (default: today)', max_length: 10 }
    ]
  },
  {
    name: 'log', description: 'Quick entry in plain words, e.g. "12.50 grab home" or "fairprice 84 yesterday"',
    options: [{ type: T.STRING, name: 'text', description: 'Amount and a word or two', required: true, max_length: 120 }]
  },
  {
    name: 'receipt', description: 'Log a receipt from a photo',
    options: [
      { type: T.ATTACHMENT, name: 'photo', description: 'Photo of the receipt', required: true },
      { type: T.STRING, name: 'item', description: 'Budget item, if you want to choose it yourself', autocomplete: true }
    ]
  },
  {
    name: 'payslip', description: 'Read a payslip (PDF or photo) so actual pay is tracked against the plan',
    options: [
      { type: T.ATTACHMENT, name: 'file', description: 'The payslip: PDF, screenshot or photo', required: true },
      { type: T.STRING, name: 'for', description: 'Whose payslip (default: worked out from the name on it)', choices: [{ name: 'me', value: 'me' }, { name: 'partner', value: 'partner' }] }
    ]
  },
  {
    name: 'statement', description: 'Read a bank or e-wallet statement: balance, and spending not logged yet',
    options: [{ type: T.ATTACHMENT, name: 'file', description: 'The statement: PDF or CSV from the bank or app, or a screenshot', required: true }]
  },
  { name: 'start', description: 'Set up (or redo) your plan as a quick chat: income, paydays, budget, savings, goals' },
  { name: 'budget', description: 'This month against the plan' },
  { name: 'today', description: 'The daily update now: spending, goal check, what you are saving for, what is coming up' },
  {
    name: 'summary', description: 'A summary sheet of the month: this month so far, or last month',
    options: [{ type: T.STRING, name: 'month', description: 'Which month (default: this month so far)', choices: [{ name: 'This month so far', value: 'this' }, { name: 'Last month', value: 'last' }] }]
  },
  {
    name: 'goal', description: 'Add money to a savings goal (a negative amount takes some out)',
    options: [
      { type: T.STRING, name: 'goal', description: 'Which goal (start typing)', required: true, autocomplete: true },
      { type: T.NUMBER, name: 'amount', description: 'How much you put aside', required: true }
    ]
  },
  { name: 'goals', description: 'Progress on your savings goals' },
  {
    name: 'goalplan', description: 'Which goal first? Compare ways to prioritise, by year, with fixes for late goals',
    options: [{ type: T.STRING, name: 'rule', description: 'Switch to this way of prioritising', choices: [['needs', 'Needs first, then soonest (default)'], ['deadline', 'Soonest due first'], ['smallest', 'Smallest first (quick wins)'], ['parallel', 'All at once, in proportion'], ['manual', 'My own order']].map(([value, name]) => ({ name, value })) }]
  },
  {
    name: 'priority', description: 'How important a goal is: need, want or nice to have',
    options: [
      { type: T.STRING, name: 'goal', description: 'Which goal (start typing)', required: true, autocomplete: true },
      { type: T.STRING, name: 'level', description: 'How important', required: true, choices: [['need', 'Need: has to happen on time'], ['want', 'Want'], ['nice', 'Nice to have: fine if it slips']].map(([value, name]) => ({ name, value })) }
    ]
  },
  {
    name: 'stock', description: 'Analysis of a stock or fund: PSE (BDO, ALI), US (VOO, AAPL), PSEI, BTC',
    options: [{ type: T.STRING, name: 'symbol', description: 'e.g. BDO, JFC, VOO, AAPL, PSEI', required: true, max_length: 20 }]
  },
  {
    name: 'watch', description: 'Add or remove a symbol on your investments watchlist',
    options: [
      { type: T.STRING, name: 'action', description: 'Add or remove', required: true, choices: [{ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }] },
      { type: T.STRING, name: 'symbol', description: 'e.g. BDO, VOO', required: true, max_length: 20 }
    ]
  },
  { name: 'invest', description: 'Your watchlist ranked, what you own, and whether you are ready to invest' },
  {
    name: 'want', description: 'Save up for something: paste a product link (Shopee, Lazada, DataBlitz, TikTok Shop, FB…)',
    options: [
      { type: T.STRING, name: 'link', description: 'The product link', required: true },
      { type: T.STRING, name: 'for', description: 'Who it is for: both, or a name' },
      { type: T.STRING, name: 'by', description: 'When: e.g. 2027-06, Dec 2027, in 6 months' },
      { type: T.NUMBER, name: 'price', description: 'The price, if the bot can\'t read it (₱)', min_value: 1 }
    ]
  },
  { name: 'plan', description: 'Your savings moves, the joint-account split and tax deadlines' },
  { name: 'undo', description: 'Remove the last entry you logged' },
  {
    name: 'iam', description: 'Tell the bot which partner you are',
    options: [{ type: T.STRING, name: 'person', description: 'Your name in the plan', required: true, autocomplete: true }]
  },
  {
    name: 'setup', description: 'Send reminders to this channel and set their times',
    options: [
      { type: T.STRING, name: 'timezone', description: 'e.g. Asia/Singapore, Asia/Manila, America/New_York', autocomplete: true },
      { type: T.INTEGER, name: 'nudge_hour', description: 'Hour for the evening "log your spending" nudge (0-23)', min_value: 0, max_value: 23 },
      { type: T.INTEGER, name: 'daily_hour', description: 'Hour for the morning daily update (0-23, default 8)', min_value: 0, max_value: 23 },
      { type: 5, name: 'daily', description: 'Post the daily update (default: on)' },
      { type: 5, name: 'backup', description: 'Post a backup file here every week, a copy outside Render (default: off)' },
      { type: T.INTEGER, name: 'payday1', description: 'First payday: day of the month (31 = last day)', min_value: 1, max_value: 31 },
      { type: T.INTEGER, name: 'payday2', description: 'Second payday (0 = paid once a month)', min_value: 0, max_value: 31 }
    ]
  },
  {
    name: 'paydays', description: 'Set your paydays: one or two days of the month (also on the website)',
    options: [
      { type: T.INTEGER, name: 'first', description: 'First payday: day of the month (31 = last day)', required: true, min_value: 1, max_value: 31 },
      { type: T.INTEGER, name: 'second', description: 'Second payday, if paid twice a month (leave out or 0 = once a month)', min_value: 0, max_value: 31 }
    ]
  },
  {
    name: 'sync', description: 'Load your plan from the app (the file from "Download file for the bot")',
    options: [{ type: T.ATTACHMENT, name: 'file', description: 'surplus-YYYY-MM-DD.json', required: true }]
  },
  { name: 'export', description: 'Get a file with everything logged, to merge into the app' },
  { name: 'link', description: 'Private link to the web app, synced with this bot (only you see it)' }
];

const TIMEZONES = ['Asia/Singapore', 'Asia/Manila', 'Asia/Kuala_Lumpur', 'Asia/Jakarta', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/London',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Pacific/Honolulu', 'UTC'];

const personOf = (store, userId) => store.meta.people[userId] || 'a';

// Who may use the bot: the Discord accounts in ALLOWED_USERS, plus whoever has
// claimed a partner slot with /iam. Until both slots are claimed, /iam is open;
// after that the bot answers nobody else.
function allowedUsers(store, env = process.env) {
  const fromEnv = String(env.ALLOWED_USERS || '').split(/[\s,]+/).filter(Boolean);
  return new Set([...fromEnv, ...Object.keys(store.meta.people || {})]);
}

function authorize(store, { userId, guildId, command }, env = process.env) {
  if (env.DISCORD_GUILD_ID && guildId !== env.DISCORD_GUILD_ID) return 'This bot only works in its own server.';
  if (!guildId) return 'This bot only works in its server, not in direct messages.';
  const allowed = allowedUsers(store, env);
  if (allowed.has(userId)) return null;
  if (command === 'iam' || command === 'start') {
    const fromEnv = String(env.ALLOWED_USERS || '').split(/[\s,]+/).filter(Boolean);
    // Two slots (one per partner); a single person simply leaves the second unclaimed
    // or sets ALLOWED_USERS to lock it.
    if (!fromEnv.length && Object.keys(store.meta.people || {}).length < 2) return null;   // claiming a free slot
  }
  return Object.keys(store.meta.people || {}).length || String(env.ALLOWED_USERS || '').trim()
    ? 'This bot is private to its household. Ask them if you need access.'
    : 'Run `/iam` first to claim this bot for your household.';
}
const isCouple = s => !!(s.household && s.household.couple);

function needPlanHint(store) {
  return store.hasPlan() ? '' : '\n_Nothing set up yet: run `/start` (or just say hi in #financial-obligations) and I\'ll walk you through it._';
}

// Log an entry and collect any budget alerts it triggers.
function logEntry(store, fields, ctx) {
  const s = store.state;
  const today = FP.localParts(ctx.now, store.meta.timezone).date;
  const before = fields.expenseId ? (FP.monthSummary(s, fields.date.slice(0, 7), today).items.find(x => x.id === fields.expenseId) || { spent: 0 }).spent : 0;
  const tx = FP.addTransaction(s, fields);
  store.meta.sent[`seen:${tx.id}`] = new Date().toISOString();
  store.save();
  const sm = FP.monthSummary(s, tx.date.slice(0, 7), today);
  const item = sm.items.find(x => x.id === tx.expenseId);
  const broadcast = [];
  if (item && tx.date.slice(0, 7) === today.slice(0, 7)) {
    for (const t of FP.crossedThresholds(before, item.spent, item.target)) {
      const key = `alert:${tx.date.slice(0, 7)}:${item.id}:${t}`;
      if (!store.meta.sent[key]) {
        store.meta.sent[key] = new Date().toISOString();
        broadcast.push(msg.threshold(s, item, t));
      }
    }
    if (broadcast.length) store.save();
  }
  return {
    reply: {
      content: msg.logged(s, tx, today) + needPlanHint(store),
      components: [{ type: 1, components: [{ type: 2, style: 2, label: 'Undo', custom_id: `undo:${tx.id}` }] }]
    },
    broadcast,
    tx
  };
}

// Alerts for entries that arrived from the app (sync), not through a command.
function alertsForNewEntries(store, incoming, now) {
  const s = store.state;
  const goalAlerts = [];
  const recent = FP.shiftDate(FP.localParts(now, store.meta.timezone).date, -2);
  for (const t of incoming.goalTx || []) {
    if (store.meta.sent[`seen:${t.id}`]) continue;
    store.meta.sent[`seen:${t.id}`] = new Date().toISOString();
    if (String(t.date) < recent) continue;   // old history arriving on a first sync isn't news
    const g = (s.goals || []).find(x => x.id === t.goalId);
    if (!g || !(g.target > 0)) continue;
    const after = FP.savedFor(s, g), before = after - (+t.amount || 0);
    const hit = [0.25, 0.5, 0.75, 1].filter(m => before < m * g.target && after >= m * g.target).pop();
    const key = `goal:${g.id}:${hit}`;
    if (hit && !store.meta.sent[key]) { store.meta.sent[key] = new Date().toISOString(); goalAlerts.push(msg.goalMilestone(s, g, hit)); }
  }
  const today = FP.localParts(now, store.meta.timezone).date;
  const month = today.slice(0, 7);
  const newOnes = (incoming.transactions || []).filter(t => String(t.date).startsWith(month) && t.expenseId);
  if (!newOnes.length) { if (goalAlerts.length) store.save(); return goalAlerts; }
  const sm = FP.monthSummary(s, month, today);
  const out = [];
  const touched = new Set(newOnes.map(t => t.expenseId));
  // Only entries this bot hasn't seen before count as new.
  const fresh = newOnes.filter(t => !store.meta.sent[`seen:${t.id}`]);
  for (const t of newOnes) store.meta.sent[`seen:${t.id}`] = new Date().toISOString();
  for (const item of sm.items.filter(x => touched.has(x.id))) {
    const added = fresh.filter(t => t.expenseId === item.id).reduce((a, t) => a + (+t.amount || 0), 0);
    if (!added) continue;
    for (const th of FP.crossedThresholds(item.spent - added, item.spent, item.target)) {
      const key = `alert:${month}:${item.id}:${th}`;
      if (store.meta.sent[key]) continue;
      store.meta.sent[key] = new Date().toISOString();
      out.push(msg.threshold(s, item, th));
    }
  }
  store.save();
  return goalAlerts.concat(out);
}

function resolveDate(str, today) {
  if (!str) return today;
  if (/^yesterday$/i.test(str.trim())) return FP.shiftDate(today, -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str.trim()) && str.trim() <= today) return str.trim();
  return null;
}

const handlers = {
  async entry(o, ctx) {
    return { reply: require('./entry').panel() };
  },

  async spent(o, ctx) {
    const { store } = ctx;
    const s = store.state;
    const today = FP.localParts(ctx.now, store.meta.timezone).date;
    const date = resolveDate(o.date, today);
    if (!date) return { reply: { content: 'Use "yesterday" or a date like 2026-11-20 (not in the future).', ephemeral: true } };
    const me = personOf(store, ctx.userId);
    const by = o.who === 'partner' ? (me === 'a' ? 'b' : 'a') : me;
    let expenseId = o.item && s.expenses.some(e => e.id === o.item) ? o.item : null;
    if (!expenseId && (o.item || o.note)) { const c = FP.categorize(`${o.item || ''} ${o.note || ''}`, s.expenses); expenseId = c ? c.id : null; }
    return logEntry(store, { amount: o.amount, expenseId, note: o.note || (expenseId ? '' : o.item || ''), by, date, source: 'discord' }, ctx);
  },

  async log(o, ctx) {
    const { store } = ctx;
    const s = store.state;
    const today = FP.localParts(ctx.now, store.meta.timezone).date;
    const q = FP.parseQuick(o.text, { expenses: s.expenses, names: isCouple(s) ? FP.person(s).names : [], by: personOf(store, ctx.userId), today });
    if (!(q.amount > 0)) return { reply: { content: 'Start with an amount, like `/log 12.50 lunch`.', ephemeral: true } };
    return logEntry(store, { amount: q.amount, expenseId: q.expenseId, note: q.note, by: q.by, date: q.date > today ? today : q.date, source: 'discord' }, ctx);
  },

  async receipt(o, ctx) {
    const { store } = ctx;
    const s = store.state;
    const att = o.photo;
    if (!att || !/^image\//.test(att.contentType || '')) return { reply: { content: 'Attach a photo of the receipt.', ephemeral: true } };
    if (att.size > 15 * 1024 * 1024) return { reply: { content: 'That photo is over 15 MB; send a smaller one.', ephemeral: true } };
    const img = await ctx.fetchAttachment(att);
    let r;
    try {
      r = await ctx.readReceipt({ data: img.toString('base64'), mediaType: att.contentType.split(';')[0], prompt: FP.receiptPrompt(s.expenses, FP.RULES[FP.jur(s.profile)].currency) });
    } catch (e) {
      return { reply: { content: `${e.message} You can still log it with \`/spent\`.`, ephemeral: true } };
    }
    if (!r || !(r.total > 0)) return { reply: { content: 'I could not find a total on that receipt. Log it with `/spent` instead.', ephemeral: true } };
    const today = FP.localParts(ctx.now, store.meta.timezone).date;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') && r.date <= today ? r.date : today;
    const expenseId = (o.item && s.expenses.some(e => e.id === o.item)) ? o.item
      : (r.expenseId && s.expenses.some(e => e.id === r.expenseId)) ? r.expenseId
      : (FP.categorize(r.merchant || '', s.expenses) || {}).id || null;
    const out = logEntry(store, { amount: r.total, expenseId, note: r.merchant || 'Receipt', by: personOf(store, ctx.userId), date, source: 'receipt' }, ctx);
    out.reply.content = `🧾 ${r.merchant || 'Receipt'}: ` + out.reply.content;
    return out;
  },

  async goal(o, ctx) {
    const { store } = ctx;
    const s = store.state;
    const g = FP.findGoal(s, o.goal);
    if (!g) return { reply: { content: `I couldn't find a goal called "${o.goal}". \`/goals\` lists them.`, ephemeral: true } };
    if (!o.amount) return { reply: { content: 'Enter an amount.', ephemeral: true } };
    const today = FP.localParts(ctx.now, store.meta.timezone).date;
    const r = FP.addToGoal(s, g.id, o.amount, { by: personOf(store, ctx.userId), date: today, source: 'discord' });
    store.meta.sent[`seen:${r.tx.id}`] = new Date().toISOString();
    store.save();
    return {
      reply: { content: msg.goalAdded(s, g, r, today), components: [{ type: 1, components: [{ type: 2, style: 2, label: 'Undo', custom_id: `undogoal:${r.tx.id}` }] }] },
      broadcast: r.milestones.map(m => msg.goalMilestone(s, g, m))
    };
  },

  async today(o, ctx) {
    if (!ctx.store.hasPlan()) return { reply: { content: 'No plan loaded yet.' + needPlanHint(ctx.store), ephemeral: true } };
    return { reply: msg.daily(ctx.store.state, FP.localParts(ctx.now, ctx.store.meta.timezone).date) };
  },

  async summary(o, ctx) {
    if (!ctx.store.hasPlan()) return { reply: { content: 'No plan loaded yet.' + needPlanHint(ctx.store), ephemeral: true } };
    const today = FP.localParts(ctx.now, ctx.store.meta.timezone).date;
    const month = o.month === 'last' ? FP.shiftDate(`${today.slice(0, 7)}-01`, -1).slice(0, 7) : today.slice(0, 7);
    return { reply: msg.summary(ctx.store.state, today, { month }) };
  },

  async goals(o, ctx) {
    return { reply: msg.goals(ctx.store.state, FP.localParts(ctx.now, ctx.store.meta.timezone).date) };
  },

  async paydays(o, ctx) {
    const { store } = ctx;
    const v = FP.setPaydays(store.state, o.first, o.second);
    if (!v) return { reply: { content: 'Paydays are days of the month from 1 to 31 (31 = last day).', ephemeral: true } };
    store.save();
    const days = FP.paydayList(v);
    return {
      reply: {
        content: `📅 Paydays set: **${FP.paydaysText(v)}** of each month${days.length === 1 ? ' (once a month)' : ''}. ` +
          `Payday reminders go out at ${pad(store.meta.paydayHour)}:00 on ${days.length > 1 ? 'both days, each with half the month\'s transfers and savings' : 'that day'}. ` +
          'Months without that day use their last day. The website shows the same setting.'
      }
    };
  },

  async undoGoalButton(id, ctx) {
    const s = ctx.store.state;
    const t = (s.goalTx || []).find(x => x.id === id);
    if (!t) return { reply: { content: 'Already removed.', ephemeral: true } };
    s.goalTx = s.goalTx.filter(x => x.id !== id);
    s.deletedTx = (s.deletedTx || []).concat(id).slice(-1000);
    s.updatedAt = new Date().toISOString();
    ctx.store.save();
    return { reply: { content: `Removed ${msg.money(s, t.amount, 2)} from the goal.`, ephemeral: true } };
  },

  async budget(o, ctx) {
    return { reply: Object.assign(msg.budget(ctx.store.state, FP.localParts(ctx.now, ctx.store.meta.timezone).date)) };
  },

  async plan(o, ctx) {
    if (!ctx.store.hasPlan()) return { reply: { content: 'No plan loaded yet.' + needPlanHint(ctx.store), ephemeral: true } };
    return { reply: msg.planMoves(ctx.store.state) };
  },

  async undo(o, ctx) {
    const { store } = ctx;
    const mine = (store.state.transactions || [])
      .filter(t => t.by === personOf(store, ctx.userId)).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    const last = mine[mine.length - 1];
    if (!last) return { reply: { content: 'Nothing to undo.', ephemeral: true } };
    FP.removeTransaction(store.state, last.id);
    store.save();
    return { reply: { content: `Removed ${msg.money(store.state, last.amount, 2)} (${last.note || msg.itemName(store.state, last.expenseId)}, ${last.date}).`, ephemeral: true } };
  },

  async undoButton(id, ctx) {
    const { store } = ctx;
    const t = (store.state.transactions || []).find(x => x.id === id);
    if (!t) return { reply: { content: 'Already removed.', ephemeral: true } };
    FP.removeTransaction(store.state, id);
    store.save();
    return { reply: { content: `Removed ${msg.money(store.state, t.amount, 2)} (${t.note || msg.itemName(store.state, t.expenseId)}).`, ephemeral: true } };
  },

  async iam(o, ctx) {
    const { store } = ctx;
    const v = o.person === 'b' ? 'b' : 'a';
    const taken = Object.entries(store.meta.people || {}).find(([id, who]) => who === v && id !== ctx.userId);
    if (taken) return { reply: { content: `${FP.person(store.state).names[v === 'b' ? 1 : 0]} is already linked to another Discord account.`, ephemeral: true } };
    store.meta.people[ctx.userId] = v;
    store.save();
    const n = FP.person(store.state).names[v === 'b' ? 1 : 0];
    return { reply: { content: `Got it: you're **${n}**. Your entries, nudges and alerts will use that name.`, ephemeral: true } };
  },

  async setup(o, ctx) {
    const { store } = ctx;
    const m = store.meta;
    if (o.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: o.timezone }); } catch (e) { return { reply: { content: `"${o.timezone}" isn't a time zone I know. Try Asia/Singapore or America/New_York.`, ephemeral: true } }; }
      m.timezone = o.timezone;
    }
    if (o.nudge_hour != null) m.nudgeHour = o.nudge_hour;
    if (o.daily_hour != null) m.dailyHour = o.daily_hour;
    if (o.daily != null) m.dailyOn = !!o.daily;
    if (o.backup != null) m.weeklyBackup = !!o.backup;
    if (o.payday1 != null) FP.setPaydays(store.state, o.payday1, o.payday2);
    else if (o.payday2 != null) FP.setPaydays(store.state, FP.paydayList(store.state.settings.paydays)[0], o.payday2);
    m.channelId = ctx.channelId;
    store.save();
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return {
      reply: {
        content: `Reminders will post in this channel (${m.timezone}):\n` +
          (m.dailyOn !== false ? `• **${pad(m.dailyHour == null ? 8 : m.dailyHour)}:00 daily**: the daily update (spending, goal check, what you're saving for, what's coming up)\n` : '• Daily update: off\n') +
          `• **${pad(m.nudgeHour)}:00 daily**: a nudge if nothing was logged that day\n` +
          `• **${days[m.weeklyDay]} ${pad(m.weeklyHour)}:00**: weekly check-in\n` +
          `• **Paydays (${paydayText(store.state)}), ${pad(m.paydayHour)}:00**: transfers, savings moves and freelance tax set-aside\n` +
          '• **Last day of the month, 20:00**: wrap-up\n' +
          '• **30, 14, 7 and 1 days before 31 Dec**: tax deadline reminders\n' +
          '• **Right away**: when a budget item passes 80% and 100%\n' +
          (m.weeklyBackup ? `• **${days[m.weeklyDay]} ${pad(m.weeklyHour)}:00**: a backup file of all your data (restore with \`/sync\`)\n` : '') +
          'Each partner should run `/iam` once so mentions reach the right person.\n' +
          '**Tip:** run `/entry` here and pin the message. Its buttons open pre-filled forms for spending, goals, income, budget, balances and plan settings.' + needPlanHint(store)
      }
    };
  },

  async sync(o, ctx) {
    const { store } = ctx;
    const att = o.file;
    if (!att) return { reply: { content: 'Attach the file from the app.', ephemeral: true } };
    let parsed;
    try {
      parsed = JSON.parse((await ctx.fetchAttachment(att)).toString('utf8'));
      if (!parsed || !parsed.profile || !Array.isArray(parsed.expenses)) throw new Error('shape');
    } catch (e) {
      return { reply: { content: 'That isn\'t a Surplus file. In the app, open Spend and choose "Download file for the bot".', ephemeral: true } };
    }
    const before = (store.state.transactions || []).length;
    store.merge(FP.normalize(parsed));
    const s = store.state;
    const sm = FP.monthSummary(s, null, FP.localParts(ctx.now, store.meta.timezone).date);
    return {
      reply: {
        content: `Plan loaded: **${s.expenses.length} budget items**, ${(s.goals || []).length} goals, ${(s.transactions || []).length} entries (${(s.transactions || []).length - before >= 0 ? '+' : ''}${(s.transactions || []).length - before}). ` +
          `This month's target is **${msg.money(s, sm.target)}**; ${msg.money(s, sm.spent)} spent so far.` +
          (isCouple(s) ? `\nEach of you: run \`/iam\` and pick your name (${FP.person(s).names.join(' or ')}).` : '') +
          (store.meta.channelId ? '' : '\nRun `/setup` in the channel where you want reminders.')
      }
    };
  },

  async export(o, ctx) {
    const s = ctx.store.state;
    const name = `surplus-${FP.localParts(ctx.now, ctx.store.meta.timezone).date}.json`;
    return {
      reply: {
        content: `Everything the bot knows: ${(s.transactions || []).length} entries. In the app, open Spend → "Merge a file from the bot".`,
        files: [{ name, data: Buffer.from(JSON.stringify(s, null, 1)) }],
        ephemeral: true
      }
    };
  },

  async link(o, ctx) {
    if (!ctx.publicUrl) return { reply: { content: 'Set PUBLIC_URL on the bot to get a link.', ephemeral: true } };
    const url = `${ctx.publicUrl.replace(/\/$/, '')}/?key=${encodeURIComponent(ctx.store.meta.appKey)}#spend`;
    const lan = ctx.lanUrl ? `\nOn a phone on the same Wi-Fi as the computer running Surplus: ${ctx.lanUrl}/?key=${encodeURIComponent(ctx.store.meta.appKey)}#spend` : '';
    return { reply: { content: `Your private link (don't share it outside the household): ${url}${lan}\nOpen it once on each device; it remembers the key and syncs with this bot.`, ephemeral: true } };
  }
};

const pad = n => String(n).padStart(2, '0');
const paydayText = s => FP.paydaysText((s.settings || {}).paydays);

// Suggestions while typing an option.
function autocomplete(command, option, typed, store) {
  const s = store.state;
  const q = String(typed || '').toLowerCase();
  if (option === 'item') {
    let list = s.expenses.filter(e => !q || e.name.toLowerCase().includes(q));
    if (!list.length && q) { const c = FP.categorize(q, s.expenses); if (c) list = s.expenses.filter(e => e.id === c.id); }
    return list.slice(0, 25).map(e => ({ name: e.name.slice(0, 100), value: e.id }));
  }
  if (option === 'goal') {
    return FP.sortedGoals(s).filter(g => !q || g.name.toLowerCase().includes(q)).slice(0, 25).map(g => ({ name: g.name.slice(0, 100), value: g.id }));
  }
  if (option === 'person') {
    return FP.person(s).names.map((n, i) => ({ name: n, value: i ? 'b' : 'a' })).filter(x => !q || x.name.toLowerCase().includes(q));
  }
  if (option === 'timezone') {
    return TIMEZONES.filter(z => !q || z.toLowerCase().includes(q)).slice(0, 25).map(z => ({ name: z, value: z }));
  }
  return [];
}

// Guild-only commands: never usable in DMs.
for (const d of DEFINITIONS) d.dm_permission = false;

module.exports = { personOf, authorize, allowedUsers, DEFINITIONS, handlers, autocomplete, logEntry, alertsForNewEntries, resolveDate, TIMEZONES };
