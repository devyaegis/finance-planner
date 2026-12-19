// Paste a product link -> a goal to save for, with the shop's price as the target.
// The bot reads the link (lib/product.js), shows what it found with an "Add as goal"
// button, and opens a pre-filled form so you confirm or fix the price. Goals with a
// link get their price re-checked daily; you're told when it changes.
const FP = require('./engine');
const msg = require('./messages');
const product = require('./product');
const { goalDate } = require('./onboard');

const KEEP_PENDING = 20;
const CHECK_EVERY_H = 20;
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const names = s => FP.person(s).names;
const isCouple = s => !!(s.household && s.household.couple);
const peso = (s, x) => msg.money(s, x);
const ownerName = (o, s) => (o === 'a' ? names(s)[0] : o === 'b' ? names(s)[1] : 'both');

// Words around the link: "for Lea", "@Lea", "by Dec 2027", "in 6 months", or a price "3500".
function hints(text, s, today) {
  const rest = String(text || '').replace(/<?https?:\/\/\S+>?/g, ' ').replace(/<@!?\d+>/g, ' ').trim();
  const t = rest.toLowerCase();
  let owner = null;
  if (isCouple(s)) {
    const [a, b] = names(s).map(n => n.toLowerCase());
    const re = n => new RegExp(`(@|\\bfor\\s+)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re(b).test(t)) owner = 'b'; else if (re(a).test(t)) owner = 'a'; else if (/\b(for )?(both|us|shared|together)\b/.test(t)) owner = 'joint';
  }
  const date = goalDate(rest, today);
  const noDates = rest.replace(/\b20\d\d(-\d\d)?\b/g, ' ').replace(/\bin\s+\d+\s*(months?|years?|yrs?)\b/gi, ' ');
  const m = noDates.match(/(?:₱|php\s?)?\b(\d{1,3}(?:,\d{3})+|\d{3,})(\.\d{1,2})?\s*(k)?\b/i);
  const price = m ? parseFloat((m[1] + (m[2] || '')).replace(/,/g, '')) * (m[3] ? 1000 : 1) : null;
  return { owner, date, price: price > 0 ? price : null };
}

function newPending(store, item, { by = 'a', userId = null, text = '', today } = {}) {
  const m = store.meta;
  m.pendingLinks = m.pendingLinks || {};
  const id = `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const h = hints(text, store.state, today || new Date().toISOString().slice(0, 10));
  m.pendingLinks[id] = Object.assign({}, item, { by, userId, hint: h, at: new Date().toISOString() });
  const ids = Object.keys(m.pendingLinks);
  for (const old of ids.slice(0, Math.max(0, ids.length - KEEP_PENDING))) delete m.pendingLinks[old];
  store.save();
  return id;
}

const howText = how => ({ shopify: 'from the shop', page: 'from the shop page', preview: 'from the link preview', text: 'read from the listing text' }[how] || '');

// The reply to a pasted link: what was found, and buttons.
function pendingMessage(store, id) {
  const s = store.state;
  const p = (store.meta.pendingLinks || {})[id];
  if (!p) return { content: 'That link has expired. Paste it again.', ephemeral: true };
  const price = p.hint && p.hint.price ? p.hint.price : p.price;
  const lines = [];
  if (p.foreign) lines.push(`Price shown in ${p.foreign}: type the peso amount in the form.`);
  else if (price) lines.push(`**${peso(s, price)}**${p.hint && p.hint.price ? ' (your price)' : p.how ? ` · ${howText(p.how)}` : ''}${p.available === false ? ' · sold out right now' : ''}`);
  else lines.push(p.error ? `Couldn't open the page (${p.error}). Add it anyway and type the price.` : 'Couldn\'t read the price from this page. Add it anyway and type the price in the form.');
  const embed = {
    title: clip(p.title || 'Product link', 250),
    url: p.url,
    description: lines.join('\n'),
    color: price ? 0x199e70 : 0xe8a70b,
    footer: { text: clip(`${p.site || 'Link'}${p.hint && p.hint.owner ? ` · for ${ownerName(p.hint.owner, s)}` : ''}${p.hint && p.hint.date ? ` · by ${p.hint.date}` : ''}`, 200) }
  };
  if (p.image && /^https:\/\//.test(p.image)) embed.thumbnail = { url: p.image };
  return {
    embeds: [embed],
    components: [{ type: 1, components: [
      { type: 2, style: 1, label: 'Add as goal', emoji: { name: '🎯' }, custom_id: `link:add:${id}` },
      { type: 2, style: 2, label: 'Dismiss', custom_id: `link:dismiss:${id}` }
    ] }]
  };
}

function input(id, label, { value, placeholder, required = false, max = 100 } = {}) {
  const c = { type: 4, custom_id: id, label: clip(label, 45), style: 1, required, max_length: max };
  if (value != null && value !== '') c.value = clip(value, max);
  if (placeholder) c.placeholder = clip(placeholder, 100);
  return { type: 1, components: [c] };
}

function modal(store, id, today) {
  const s = store.state;
  const p = (store.meta.pendingLinks || {})[id];
  if (!p) return null;
  const price = p.hint && p.hint.price ? p.hint.price : p.foreign ? null : p.price;
  const n = names(s);
  return { custom_id: `link:save:${id}`, title: 'Save up for this', components: [
    input('name', 'Name', { value: clip(p.title || '', 40), required: true, max: 40, placeholder: 'PS5 controller' }),
    input('target', 'Price / target (₱)', { value: price ? String(Math.round(price * 100) / 100) : '', required: true, max: 20, placeholder: '3590' }),
    input('date', 'By (YYYY-MM, blank = whenever)', { value: (p.hint && p.hint.date) || FP.addMonths(today, 6), max: 7 }),
    input('owner', isCouple(s) ? `For (both, ${n.join(', ')})` : 'For', { value: isCouple(s) ? ownerName((p.hint && p.hint.owner) || p.by || 'joint', s) : 'me', max: 40 }),
    input('saved', 'Already saved (₱)', { value: '0', max: 20 })
  ] };
}

function num(text) {
  const t = String(text == null ? '' : text).trim().toLowerCase().replace(/[₱,\s]|php/g, '');
  const m = t.match(/^(\d+(?:\.\d+)?)(k)?$/);
  return m ? parseFloat(m[1]) * (m[2] ? 1000 : 1) : null;
}
function ownerFrom(text, s) {
  const t = String(text || '').trim().toLowerCase();
  if (!t || /^(shared|joint|both|ours?|together|us|me)$/.test(t)) return isCouple(s) && t === 'me' ? null : 'joint';
  const [a, b] = names(s).map(x => x.toLowerCase());
  return t === a ? 'a' : t === b ? 'b' : null;
}

function save(store, id, f, { now = new Date(), who = 'a' } = {}) {
  const s = store.state;
  const p = (store.meta.pendingLinks || {})[id];
  if (!p) return { reply: { content: 'That link has expired. Paste it again.', ephemeral: true } };
  const today = FP.localParts(now, store.meta.timezone).date;
  const name = (f.name || '').trim();
  const target = num(f.target);
  if (!name || !(target > 0)) return { reply: { content: 'Give it a name and a price above zero, like 3590.', ephemeral: true } };
  const date = (f.date || '').trim();
  if (date && !/^\d{4}-\d{2}$/.test(date)) return { reply: { content: '"By" should look like 2027-06, or leave it blank.', ephemeral: true } };
  let owner = ownerFrom(f.owner, s);
  if (owner === null) owner = isCouple(s) && /^me$/i.test((f.owner || '').trim()) ? who : 'joint';
  const seen = p.foreign ? null : p.price || null;
  const g = FP.addGoal(s, {
    name, target: Math.round(target * 100) / 100, date: date || null, owner,
    startSaved: Math.max(0, num(f.saved) || 0),
    url: p.url, site: p.site || null, image: p.image || null,
    price: seen, priceAt: seen ? now.toISOString() : null,
    priceHistory: seen ? [{ date: today, price: seen }] : []
  });
  delete store.meta.pendingLinks[id];
  s.updatedAt = now.toISOString();
  store.save();
  const st = FP.goalStatus(s, g, today, 0);
  const need = st.requiredMonthly ? ` That's about **${peso(s, st.requiredMonthly)}/month**${g.date ? ` until ${g.date}` : ''}.` : '';
  return { reply: { content: `🎯 New goal **[${g.name}](${g.url})**: ${peso(s, g.target)}${g.site ? ` on ${g.site}` : ''}${isCouple(s) ? `, for ${ownerName(g.owner, s)}` : ''}.${need}${seen ? ' I\'ll check the price daily and tell you if it changes.' : ''}\n_The website updates within about 20 seconds._` } };
}

/* ---------- daily price checks ---------- */

// Goals with a link whose price wasn't checked in the last ~day (after 10:00 local).
function checksDue(store, now = new Date(), { limit = 3 } = {}) {
  const p = FP.localParts(now, store.meta.timezone);
  if (p.h < 10) return [];
  return (store.state.goals || [])
    .filter(g => g.url && FP.savedFor(store.state, g) < g.target && (!g.priceCheckedAt || now - Date.parse(g.priceCheckedAt) > CHECK_EVERY_H * 3600000))
    .sort((a, b) => (Date.parse(a.priceCheckedAt || 0) || 0) - (Date.parse(b.priceCheckedAt || 0) || 0))
    .slice(0, limit);
}

// Record a check; returns a channel message when the price moved (≥1% and ≥ ₱10).
function applyCheck(store, goalId, item, now = new Date()) {
  const s = store.state;
  const g = (s.goals || []).find(x => x.id === goalId);
  if (!g) return null;
  g.priceCheckedAt = now.toISOString();
  if (!item || !(item.price > 0) || item.foreign) { g.priceError = item && item.error ? item.error : 'price not readable'; store.save(); return null; }
  delete g.priceError;
  const today = FP.localParts(now, store.meta.timezone).date;
  const was = g.price || null;
  g.price = item.price; g.priceAt = now.toISOString();
  if (item.available === false) g.soldOut = true; else delete g.soldOut;
  g.priceHistory = (g.priceHistory || []).filter(h => h.date !== today).concat([{ date: today, price: item.price }]).slice(-90);
  s.updatedAt = now.toISOString();
  store.save();
  if (!was || Math.abs(item.price - was) < Math.max(10, was * 0.01)) return null;
  const saved = FP.savedFor(s, g);
  const down = item.price < was;
  const canBuy = down && saved >= item.price;
  const lines = [
    `${down ? '📉' : '📈'} **[${g.name}](${g.url})** is now **${peso(s, item.price)}**${g.site ? ` on ${g.site}` : ''} (was ${peso(s, was)}, ${down ? '−' : '+'}${peso(s, Math.abs(item.price - was))}).`,
    canBuy ? `🎉 You've saved ${peso(s, saved)} for it, enough to buy it now.` : `Saved so far: ${peso(s, saved)} of your ${peso(s, g.target)} target.`
  ];
  const differs = Math.abs(g.target - item.price) >= 1;
  return {
    content: lines.join('\n'),
    components: differs ? [{ type: 1, components: [
      { type: 2, style: 1, label: `Set target to ${peso(s, item.price)}`, custom_id: `link:retarget:${g.id}:${item.price}` },
      { type: 2, style: 2, label: 'Keep target', custom_id: `link:keep:${g.id}` }
    ] }] : []
  };
}

function retarget(store, goalId, price) {
  const s = store.state;
  const g = (s.goals || []).find(x => x.id === goalId);
  if (!g) return 'That goal no longer exists.';
  const v = Math.round(+price * 100) / 100;
  if (!(v > 0)) return 'That price isn\'t valid.';
  const was = g.target;
  g.target = v;
  s.updatedAt = new Date().toISOString();
  store.save();
  return `🎯 **${g.name}** target: ${peso(s, was)} → **${peso(s, v)}**.`;
}

// Read a link: the page itself, then Discord's preview of it if the page said little.
async function read(url, { embeds = null, fetchImpl, lookup } = {}) {
  const page = await product.fetchProduct(url, { fetchImpl, lookup });
  const preview = embeds ? product.fromEmbeds(embeds, url) : null;
  const r = product.merge(page, preview);
  r.url = url;
  if (!r.title && !r.price && page.error) r.error = page.error;
  return r;
}

module.exports = { hints, newPending, pendingMessage, modal, save, checksDue, applyCheck, retarget, read };
