// Plain messages in the channel as spending entries: "jeep 13", "13 jeep",
// "₱1,250 puregold", one per line, optionally "@Sam" or "yesterday".
// Only short lines that start or end with an amount count, so normal chat is left alone.
const FP = require('./engine');
const msg = require('./messages');

const MAX_LINES = 5;
const AMOUNT = '(?:₱|php|p)?\\s?\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|(?:₱|php|p)?\\s?\\d+(?:\\.\\d{1,2})?';
const STARTS = new RegExp(`^(${AMOUNT})\\s+\\S`, 'i');
const ENDS = new RegExp(`\\S\\s+(${AMOUNT})$`, 'i');

// Is this line meant as an expense?
function looksLikeEntry(line) {
  // "@Sam", "yesterday" and mentions are extras; the amount must start or end what's left.
  const t = line.replace(/<@!?\d+>/g, ' ').replace(/(^|\s)@\S+/g, ' ').replace(/\b(yesterday|today|kahapon)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 60 || t.startsWith('/') || t.includes('?')) return false;
  if (/\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\b\d{1,2}:\d{2}\b/i.test(t)) return false;          // a time, not a price
  if (/https?:\/\//i.test(t)) return false;
  const words = t.replace(/<@!?\d+>/g, '').split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 7) return false;
  return STARTS.test(t) || ENDS.test(t);
}

/**
 * @returns {{entries: object[], skipped: string[]}} entries ready for logEntry
 */
function parseChat(text, store, { by = 'a', today, botId } = {}) {
  const s = store.state;
  const names = s.household && s.household.couple ? FP.person(s).names : [];
  const clean = String(text || '').replace(botId ? new RegExp(`<@!?${botId}>`, 'g') : /$^/, '').trim();
  const lines = clean.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length || lines.length > MAX_LINES) return { entries: [], skipped: [] };
  const entries = [];
  const skipped = [];
  for (const line of lines) {
    if (!looksLikeEntry(line)) { skipped.push(line); continue; }
    const q = FP.parseQuick(line, { expenses: s.expenses, names, by, today });
    if (!(q.amount > 0) || q.amount > 1e7) { skipped.push(line); continue; }
    entries.push({ amount: q.amount, expenseId: q.expenseId, note: q.note, by: q.by, date: q.date > today ? today : q.date, source: 'discord' });
  }
  // A message that's mostly chat with one number in it isn't an entry list.
  if (entries.length && skipped.length > entries.length) return { entries: [], skipped: lines };
  return { entries, skipped };
}

// Log the entries and build one compact reply (with Undo) plus any budget alerts.
function logChat(store, entries, ctx) {
  const { logEntry } = require('./commands');
  const s = store.state;
  const today = FP.localParts(ctx.now, store.meta.timezone).date;
  const lines = [];
  const ids = [];
  const broadcast = [];
  for (const e of entries) {
    const r = logEntry(store, e, ctx);
    ids.push(r.tx.id);
    broadcast.push(...r.broadcast);
    const sm = FP.monthSummary(s, r.tx.date.slice(0, 7), today);
    const it = sm.items.find(x => x.id === r.tx.expenseId);
    const left = it && it.target ? (it.spent > it.target + 0.5 ? ` · ${msg.money(s, it.spent - it.target)} over` : ` · ${msg.money(s, it.target - it.spent)} left`) : '';
    lines.push(`✅ ${msg.money(s, r.tx.amount, 2)} ${r.tx.note ? `${r.tx.note} ` : ''}→ **${msg.itemName(s, r.tx.expenseId)}**${left}${r.tx.date !== today ? ` (${r.tx.date})` : ''}${s.household && s.household.couple ? ` · ${msg.nameOf(s, r.tx.by)}` : ''}`);
  }
  const uncategorised = entries.some((e, i) => !s.transactions.find(t => t.id === ids[i]).expenseId);
  return {
    reply: {
      content: lines.join('\n') + (uncategorised ? '\n_Couldn\'t tell the budget item for one; fix it on the Spend page or include a word like "grab", "lunch" or "groceries"._' : ''),
      components: [{ type: 1, components: [{ type: 2, style: 2, label: ids.length > 1 ? 'Undo all' : 'Undo', custom_id: `undomany:${ids.join(',')}` }] }]
    },
    broadcast,
    ids
  };
}

function undoMany(store, ids) {
  let n = 0;
  for (const id of ids) if (FP.removeTransaction(store.state, id)) n++;
  if (n) store.save();
  return n;
}

module.exports = { parseChat, logChat, undoMany, looksLikeEntry, MAX_LINES };
