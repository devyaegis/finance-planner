const test = require('node:test');
const assert = require('node:assert/strict');

require('../js/rules.js');
require('../js/tax.js');
require('../js/planner.js');
require('../js/projection.js');
require('../js/spend.js');
require('../js/goals.js');
const FP = require('../js/data.js');

const EXP = [
  { id: 'g', name: 'Groceries', monthly: 800, type: 'essential' },
  { id: 't', name: 'Transport and Grab', monthly: 300, type: 'essential' },
  { id: 'd', name: 'Dining out together', monthly: 600, type: 'lifestyle' },
  { id: 'f', name: 'Food delivery', monthly: 300, type: 'flexible' },
  { id: 's', name: 'Subscriptions', monthly: 80, type: 'flexible' }
];

test('quick entry: amount, category, person and date', () => {
  const o = { expenses: EXP, names: ['Alex', 'Sam'], today: '2026-11-22' };
  let q = FP.parseQuick('12.50 grab home', o);
  assert.equal(q.amount, 12.5); assert.equal(q.expenseId, 't'); assert.equal(q.note, 'grab home'); assert.equal(q.by, 'a');
  q = FP.parseQuick('fairprice 84.20 @sam yesterday', o);
  assert.equal(q.amount, 84.2); assert.equal(q.expenseId, 'g'); assert.equal(q.by, 'b'); assert.equal(q.date, '2026-11-21');
  q = FP.parseQuick('₱1,250 groceries', o);
  assert.equal(q.amount, 1250); assert.equal(q.expenseId, 'g');
  q = FP.parseQuick('S$45 dinner', o);
  assert.equal(q.amount, 45); assert.equal(q.expenseId, 'd');
  q = FP.parseQuick('netflix 15.98', o);
  assert.equal(q.expenseId, 's');
  q = FP.parseQuick('foodpanda 23', o);
  assert.equal(q.expenseId, 'f');
  q = FP.parseQuick('jeep 13 kahapon', o);
  assert.equal(q.amount, 13); assert.equal(q.date, '2026-11-21');
  q = FP.parseQuick('2k rent', o);
  assert.equal(q.amount, 2000);
  q = FP.parseQuick('mystery thing 9', o);
  assert.equal(q.expenseId, null);
});

test('receipt text: total, date and merchant', () => {
  const r = FP.parseReceiptText(`FAIRPRICE FINEST
Tax Invoice
GST Reg No: M2-0001234
Date: 21/11/2026 18:42
MILK 2L          5.95
BREAD            3.20
SUBTOTAL        84.20
GST 9%           6.95
TOTAL           91.15
CASH           100.00
CHANGE           8.85`);
  assert.equal(r.total, 91.15);
  assert.equal(r.date, '2026-11-21');
  assert.equal(r.merchant, 'FAIRPRICE FINEST');
  const us = FP.parseReceiptText('Trader Joe\'s\n11/05/2026\nBananas 0.99\nAmount Due $1,204.50', { dayFirst: false });
  assert.equal(us.total, 1204.5);
  assert.equal(us.date, '2026-11-05');
  const named = FP.parseReceiptText('Jollibee\n5 Nov 2026\nChickenjoy 199.00\nTotal Amount Due\n249.00');
  assert.equal(named.total, 249);
  assert.equal(named.date, '2026-11-05');
});

test('receipt text: Philippine receipts and OCR slips', () => {
  const r = FP.parseReceiptText(`PUREGOLD PRICE CLUB INC.
VAT REG TIN: 000-123-456-000
11/20/2026 07:41PM
RICE 25KG        1,150.00
EGGS 30PCS         255.00
VATable Sales    1,250.89
VAT Amount         150.11
VAT-Exempt Sales     0.00
T0TAL DUE        1,401.00
CASH             1,500.00
CHANGE              99.00`);
  assert.equal(r.total, 1401);
  assert.equal(r.merchant, 'PUREGOLD PRICE CLUB INC.');
  assert.equal(r.confidence, 'high');
  assert.equal(r.date, '2026-11-20');   // 11/20: month can't be 20, so read as US order
  const weak = FP.parseReceiptText('Some shop\nitem 45.00\nitem 120.50');
  assert.equal(weak.total, 120.5); assert.equal(weak.confidence, 'low');
  assert.equal(FP.parseReceiptText('Total 1 245.50').total, 1245.5);
});

test('month summary uses plan targets and pace', () => {
  const s = { expenses: EXP, settings: { flexTrimPct: 0.5 }, transactions: [] };
  FP.addTransaction(s, { date: '2026-11-03', amount: 500, expenseId: 'g' });
  FP.addTransaction(s, { date: '2026-11-10', amount: 160, expenseId: 'f', by: 'b' });
  FP.addTransaction(s, { date: '2026-11-11', amount: 12, expenseId: null });
  FP.addTransaction(s, { date: '2026-10-30', amount: 999, expenseId: 'g' });
  const m = FP.monthSummary(s, '2026-11', '2026-11-15');
  assert.equal(m.spent, 672);
  const f = m.items.find(x => x.id === 'f');
  assert.equal(f.target, 150);
  assert.equal(f.status, 'critical');
  assert.equal(m.items.find(x => x.id === 'g').status, 'good');
  assert.equal(m.items.find(x => x.id === null).spent, 12);
  assert.equal(m.byPerson.b, 160);
  assert.equal(m.daysLeft, 16);
  assert.equal(m.target, 800 + 300 + 600 + 150 + 40);
  assert.deepEqual(FP.crossedThresholds(100, 130, 150), [0.8]);
  assert.deepEqual(FP.crossedThresholds(100, 160, 150), [1]);
  assert.deepEqual(FP.crossedThresholds(130, 140, 150), []);
  assert.deepEqual(FP.crossedThresholds(0, 1400, 1400), []); // rent paid in full: no alert
});

test('merging logs from two devices keeps both and honours deletes', () => {
  const a = { updatedAt: '2026-11-20T00:00:00Z', settings: { x: 1 }, transactions: [{ id: '1', date: '2026-11-01', amount: 5 }, { id: '2', date: '2026-11-02', amount: 6 }] };
  const b = { updatedAt: '2026-11-21T00:00:00Z', settings: { x: 2 }, transactions: [{ id: '3', date: '2026-11-03', amount: 7 }], deletedTx: ['2'] };
  const m = FP.mergeStates(a, b);
  assert.deepEqual(m.transactions.map(t => t.id), ['1', '3']);
  assert.equal(m.settings.x, 2);
  const s = { transactions: [{ id: '9', date: '2026-11-01', amount: 1 }] };
  assert.ok(FP.removeTransaction(s, '9'));
  assert.deepEqual(s.deletedTx, ['9']);
});

test('streak counts consecutive logging days', () => {
  const s = { transactions: ['2026-11-19', '2026-11-20', '2026-11-21'].map((date, i) => ({ id: String(i), date, amount: 1 })) };
  assert.equal(FP.streak(s, '2026-11-22'), 3);
  assert.equal(FP.streak(s, '2026-11-21'), 3);
  assert.equal(FP.streak(s, '2026-11-24'), 0);
});

test('paydays: parse, label, set', () => {
  assert.deepEqual(FP.paydayList('15,30'), [15, 30]);
  assert.deepEqual(FP.paydayList('25, 10'), [10, 25]);
  assert.deepEqual(FP.paydayList(''), [31]);
  assert.equal(FP.paydaysText('1,21'), '1st and 21st');
  assert.equal(FP.paydaysText('22,31'), '22nd and last day');
  const s = {};
  assert.equal(FP.setPaydays(s, 5, 20), '5,20');
  assert.equal(FP.setPaydays(s, 12, 0), '12');
  assert.equal(FP.setPaydays(s, 40), null);
  assert.equal(s.settings.paydays, '12');
});

test('next payday and freelance due dates', () => {
  assert.deepEqual(FP.nextPayday('15,30', '2026-11-23'), { date: '2026-11-30', day: 30, days: 7 });
  assert.equal(FP.nextPayday('15,30', '2027-02-16').date, '2027-02-28');
  assert.equal(FP.nextPayday('10', '2026-12-11').date, '2027-01-10');
  const d = FP.freelanceDeadlines('2026-11-23', 'eight');
  assert.equal(d[0].date, '2027-04-15'); assert.equal(d[0].form, '1701');
  assert.equal(FP.freelanceDeadlines('2026-11-10', 'eight')[0].date, '2026-11-15');
  assert.equal(FP.freelanceDeadlines('2026-11-23', 'graduated')[0].date, '2027-01-25');
});

test('dates: timezone parts, week keys, month lengths', () => {
  const p = FP.localParts(new Date('2026-11-22T20:30:00Z'), 'Asia/Singapore');
  assert.equal(p.date, '2026-11-23'); assert.equal(p.h, 4);
  assert.equal(FP.weekKey('2026-11-22'), '2026-W47');
  assert.equal(FP.daysInMonth('2028-02'), 29);
});

test('examples come with a sample spending log this month', () => {
  const s = FP.coupleFor('SG');
  assert.ok(s.transactions.length > 10);
  const today = FP.localParts().date;
  assert.ok(s.transactions.every(t => t.date <= today));
});
