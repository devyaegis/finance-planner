const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const flow = require('../lib/receiptflow');
const { readReceiptSmart, shutdown } = require('../lib/ocr');
test.after(() => shutdown());

const NOON = new Date('2026-11-21T04:00:00Z');
function store() {
  const st = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-')), 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH'); s.transactions = [];
  st.merge(s);
  return st;
}
const ctx = st => ({ store: st, userId: 'u1', channelId: 'c', now: NOON });
const RECEIPT = `PUREGOLD PRICE CLUB INC.\nDate: 11/20/2026 19:41\nRICE 25KG 1,150.00\nVATable Sales 1,447.32\nVAT Amount 173.68\nTOTAL DUE 1,621.00\nCASH 2,000.00\nCHANGE 379.00`;

test('OCR first: a clear receipt never calls Claude', async () => {
  const st = store();
  let asked = false;
  const r = await readReceiptSmart(Buffer.from('img'), { mediaType: 'image/png', expenses: st.state.expenses, ocr: async () => RECEIPT, readWithClaude: async () => { asked = true; return {}; } });
  assert.equal(asked, false);
  assert.equal(r.total, 1621); assert.equal(r.via, 'ocr'); assert.equal(r.confidence, 'high');
  assert.match(st.state.expenses.find(e => e.id === r.expenseId).name, /Groceries/);
});

test('Claude only when OCR finds no total, and never with RECEIPT_AI=off', async () => {
  const st = store();
  const claude = async () => ({ merchant: 'Mercury Drug', total: 845.5, date: '2026-11-19' });
  let r = await readReceiptSmart(Buffer.from('img'), { mediaType: 'image/png', expenses: st.state.expenses, ocr: async () => 'blurry nothing', readWithClaude: claude });
  assert.equal(r.via, 'claude'); assert.equal(r.total, 845.5);
  process.env.RECEIPT_AI = 'off';
  r = await readReceiptSmart(Buffer.from('img'), { mediaType: 'image/png', expenses: st.state.expenses, ocr: async () => 'blurry nothing', readWithClaude: claude });
  delete process.env.RECEIPT_AI;
  assert.equal(r.via, 'ocr'); assert.equal(r.total, null);
  r = await readReceiptSmart(Buffer.from('img'), { mediaType: 'image/png', expenses: [], ocr: async () => { throw new Error('ocr crashed'); } });
  assert.equal(r.total, null);
});

test('photo -> confirm card -> change item -> save', () => {
  const st = store();
  const read = { merchant: 'PUREGOLD', total: 1621, date: '2026-11-20', expenseId: null, confidence: 'high', via: 'ocr' };
  const id = flow.newPending(st, read, { by: 'b', userId: 'u2' });
  let m = flow.pendingMessage(st, id, '2026-11-21');
  assert.match(m.content, /PUREGOLD\*\*: \*\*₱1,621\.00\*\* · 2026-11-20 · no budget item yet/);
  assert.match(m.content, /no AI/);
  const [buttons, select] = m.components;
  assert.deepEqual(buttons.components.map(b => b.label), ['Save', 'Edit', 'Discard']);
  assert.ok(select.components[0].options.length <= 25);
  const g = st.state.expenses.find(e => /Groceries/.test(e.name));
  assert.ok(flow.setItem(st, id, g.id));
  m = flow.pendingMessage(st, id, '2026-11-21');
  assert.ok(m.components[1].components[0].options.find(o => o.value === g.id).default);
  const r = flow.save(st, id, ctx(st));
  const t = st.state.transactions[0];
  assert.equal(t.amount, 1621); assert.equal(t.expenseId, g.id); assert.equal(t.by, 'b'); assert.equal(t.source, 'receipt'); assert.equal(t.date, '2026-11-20');
  assert.match(r.reply.content, /^🧾 PUREGOLD: Logged/);
  assert.ok(flow.save(st, id, ctx(st)).reply.ephemeral, 'cannot save twice');
});

test('edit form fixes a misread, discard drops it', () => {
  const st = store();
  const id = flow.newPending(st, { merchant: 'PUREG0LD', total: 16.21, date: null, confidence: 'low' }, { by: 'a' });
  const modal = flow.editModal(st, id, '2026-11-21');
  assert.equal(modal.custom_id, `rcptmodal:${id}`);
  assert.ok(modal.components.every(r => r.components[0].label.length <= 45));
  assert.equal(modal.components[1].components[0].value, '16.21');
  flow.save(st, id, ctx(st), { merchant: 'Puregold', total: '1,621.00', date: '2026-11-20', item: 'groceries' });
  const t = st.state.transactions[0];
  assert.equal(t.amount, 1621); assert.equal(t.note, 'Puregold'); assert.match(st.state.expenses.find(e => e.id === t.expenseId).name, /Groceries/);
  const id2 = flow.newPending(st, { merchant: 'x', total: 5 }, { by: 'a' });
  assert.ok(flow.discard(st, id2));
  assert.equal(st.meta.pending[id2], undefined);
  const id3 = flow.newPending(st, { total: null, confidence: 'none' }, { by: 'a' });
  assert.equal(flow.pendingMessage(st, id3, '2026-11-21').components[0].components[0].disabled, true, 'Save waits for a total');
});

test('real OCR reads a rendered Philippine receipt (no AI)', { skip: !fs.existsSync(path.join(__dirname, 'fixtures', 'receipt.png')) }, async () => {
  const st = store();
  const r = await readReceiptSmart(fs.readFileSync(path.join(__dirname, 'fixtures', 'receipt.png')), { mediaType: 'image/png', expenses: st.state.expenses });
  assert.equal(r.via, 'ocr');
  assert.equal(r.total, 1621);
  assert.equal(r.date, '2026-11-20');
  assert.match(r.merchant, /PUREGOLD/);
  assert.match(st.state.expenses.find(e => e.id === r.expenseId).name, /Groceries/);
});
