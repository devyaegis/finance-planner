const test = require('node:test');
const assert = require('node:assert/strict');
const FP = require('../bot/lib/engine');
const C = FP.calc;
const s = FP.normalize(FP.coupleFor('PH'));

test('take-home for ₱42,000: contributions ₱3,000, tax by the BIR method', () => {
  const r = C.tax(s, { salary: 42000 });
  assert.equal(r.F.k.totalEe, 3000);
  assert.equal(Math.round(r.F.withholding * 100), 300833);   // (468,000 − 400,000) × 20% + 22,500, ÷ 12
  assert.equal(Math.round(r.F.net * 100), 3599167);
  assert.equal(r.thirteenth, 42000);
});

test('what-if column sits next to its person; the others stay as they are', () => {
  const cols = C.taxCompare(s, C.tax(s, { who: 0, salary: 60000 }));
  assert.deepEqual(cols.map(c => c.head), ['Alex now', 'Alex what-if', 'Sam now']);
  assert.equal(cols[1].F.basic, 60000);
  assert.equal(cols[2].F.basic, C.people(s)[1].person.salary / 12);
});

test('13th month prorates a mid-year raise and unpaid days', () => {
  const t = C.thirteenth({ salary: 30000, year: 2027, raises: [{ amount: 42000, from: '2027-07-01' }], today: '2026-12-09' });
  assert.equal(t.thirteenth, 36000);
  const u = C.thirteenth({ salary: 26100, year: 2027, unpaid: 2, today: '2026-12-09' });
  assert.equal(Math.round(u.thirteenth * 100), Math.round((26100 * 12 - 2 * 1200) / 12 * 100));
  const j = C.thirteenth({ salary: 30000, year: 2027, start: '2027-07-01', today: '2026-12-09' });
  assert.equal(Math.round(j.thirteenth * 100), 1500000);
});

test('house, MP2 and loans', () => {
  const h = C.house(s, { price: 20000000, year: +FP.localParts().date.slice(0, 4) + 15 });
  assert.equal(Math.round(h.cash), 5200000);
  assert.equal(Math.round(h.pay), Math.round(C.amort(16000000, 7, 240)));
  assert.ok(h.need >= h.grossBank);
  assert.throws(() => C.house(s, { price: 1e6, year: 2000 }));
  assert.equal(C.mp2({ monthly: 1000, years: 1, rate: 6 }).rows[0].div, 390);   // 6% of the average balance (6,500)
  const l = C.loan(s, { kind: 'sss', amount: 40000 });
  assert.equal(l.months, 24); assert.equal(l.fee, 400);
  assert.throws(() => C.loan(s, { kind: 'mpl', amount: 10000, months: 18 }));
});

test('website upload results', () => {
  const st = require('../bot/lib/statements');
  assert.equal(st.webResult({ locked: true }).kind, 'locked');
  assert.match(st.webResult({ locked: true }, { password: 'x' }).message, /didn't open/);
  const r = st.webResult({ kind: 'payslip', r: { slip: { id: 'p1', payDate: '2026-11-30', net: 14255.25 } } });
  assert.equal(r.goTo, 'income'); assert.match(r.message, /₱14,255\.25/);
  const x = st.webResult({ kind: 'statement', r: { duplicate: { id: 's1', bank: 'Maya', txns: [{ status: 'new' }] } } });
  assert.equal(x.duplicate, true); assert.equal(x.goTo, 'accounts');
});
