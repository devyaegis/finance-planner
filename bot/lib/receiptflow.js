// A receipt photo posted in the channel: read it (OCR first), show what was read with
// Save / Edit / Discard buttons and an item picker, and log it once confirmed.
// Pure functions over the store, so the flow is testable without Discord.
const FP = require('./engine');
const msg = require('./messages');

const TTL = 48 * 3600 * 1000;

function newPending(store, read, { by, userId }) {
  const id = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  store.meta.pending = store.meta.pending || {};
  // forget receipts nobody confirmed
  for (const [k, v] of Object.entries(store.meta.pending)) if (Date.now() - (v.created || 0) > TTL) delete store.meta.pending[k];
  store.meta.pending[id] = {
    merchant: read.merchant || '', total: read.total || null, date: read.date || null, expenseId: read.expenseId || null,
    confidence: read.confidence || 'none', via: read.via || 'ocr', by, userId, created: Date.now()
  };
  store.save();
  return id;
}

const conf = { high: 'read clearly', medium: 'read; date not found', low: 'not sure about the total', none: 'could not read it' };

// The reply under the photo.
function pendingMessage(store, id, today) {
  const s = store.state;
  const p = (store.meta.pending || {})[id];
  if (!p) return { content: 'This receipt was already saved or discarded.', components: [] };
  const item = s.expenses.find(e => e.id === p.expenseId);
  const date = p.date && p.date <= today ? p.date : today;
  const lines = [
    `🧾 **${p.merchant || 'Receipt'}**: ${p.total ? `**${msg.money(s, p.total, 2)}**` : '**amount not found**'} · ${date} · ${item ? item.name : 'no budget item yet'}`,
    `_${p.via === 'claude' ? 'Read with Claude (OCR could not find the total)' : `Read on the bot, no AI: ${conf[p.confidence]}`}. Check it, then save._`
  ];
  const options = s.expenses.slice(0, 25).map(e => ({ label: e.name.slice(0, 100), value: e.id, default: e.id === p.expenseId }));
  const components = [{
    type: 1, components: [
      { type: 2, style: 3, label: 'Save', custom_id: `rcpt:save:${id}`, disabled: !p.total },
      { type: 2, style: 2, label: 'Edit', custom_id: `rcpt:edit:${id}` },
      { type: 2, style: 4, label: 'Discard', custom_id: `rcpt:discard:${id}` }
    ]
  }];
  if (options.length) components.push({ type: 1, components: [{ type: 3, custom_id: `rcpt:item:${id}`, placeholder: 'Budget item', options, min_values: 1, max_values: 1 }] });
  return { content: lines.join('\n'), components };
}

function setItem(store, id, expenseId) {
  const p = (store.meta.pending || {})[id];
  if (!p || !store.state.expenses.some(e => e.id === expenseId)) return false;
  p.expenseId = expenseId;
  store.save();
  return true;
}

// The Edit form, pre-filled with what was read.
function editModal(store, id, today) {
  const p = (store.meta.pending || {})[id] || {};
  const item = store.state.expenses.find(e => e.id === p.expenseId);
  const row = (cid, label, value, placeholder, max = 80) => ({ type: 1, components: [Object.assign({ type: 4, custom_id: cid, label, style: 1, required: cid === 'total', max_length: max }, value ? { value: String(value).slice(0, max) } : {}, placeholder ? { placeholder } : {})] });
  return {
    custom_id: `rcptmodal:${id}`, title: 'Check the receipt',
    components: [
      row('merchant', 'Merchant', p.merchant, 'Puregold'),
      row('total', 'Total (₱)', p.total, '1621.00', 20),
      row('date', 'Date (YYYY-MM-DD)', p.date && p.date <= today ? p.date : today, null, 10),
      row('item', 'Budget item', item ? item.name : '', store.state.expenses.slice(0, 5).map(e => e.name).join(', ').slice(0, 100))
    ]
  };
}

// Save the receipt as a spending entry (optionally with edits from the form).
function save(store, id, ctx, edits = null) {
  const s = store.state;
  const p = (store.meta.pending || {})[id];
  if (!p) return { reply: { content: 'This receipt was already saved or discarded.', ephemeral: true } };
  const today = FP.localParts(ctx.now, store.meta.timezone).date;
  let { merchant, total, date, expenseId } = p;
  if (edits) {
    const amount = parseFloat(String(edits.total || '').replace(/[₱,\s]/g, ''));
    if (!(amount > 0)) return { reply: { content: 'The total should be a number above zero, like 1621.00.', ephemeral: true } };
    total = amount;
    merchant = (edits.merchant || '').trim() || merchant;
    if (/^\d{4}-\d{2}-\d{2}$/.test((edits.date || '').trim())) date = edits.date.trim();
    if (edits.item && edits.item.trim()) {
      const q = edits.item.trim().toLowerCase();
      const e = s.expenses.find(x => x.name.toLowerCase() === q) || s.expenses.find(x => x.name.toLowerCase().includes(q));
      expenseId = e ? e.id : ((FP.categorize(edits.item, s.expenses) || {}).id || expenseId);
    }
  }
  if (!(total > 0)) return { reply: { content: 'Add the total first (Edit).', ephemeral: true } };
  if (!date || date > today) date = today;
  delete store.meta.pending[id];
  const { logEntry } = require('./commands');
  const r = logEntry(store, { amount: Math.round(total * 100) / 100, expenseId, note: merchant || 'Receipt', by: p.by || 'a', date, source: 'receipt' }, ctx);
  r.reply.content = `🧾 ${merchant || 'Receipt'}: ${r.reply.content}`;
  return r;
}

function discard(store, id) {
  const had = !!(store.meta.pending || {})[id];
  if (had) { delete store.meta.pending[id]; store.save(); }
  return had;
}

module.exports = { newPending, pendingMessage, setItem, editModal, save, discard };
