const test = require('node:test');
const assert = require('node:assert/strict');

for (const f of ['rules', 'tax', 'planner', 'projection', 'spend', 'goals', 'strategy', 'invest', 'payslip', 'statement']) require(`../js/${f}.js`);
const FP = require('../js/data.js');

// E-wallet style: date and time, description, reference, debit / credit, running balance
const GCASH = `GCash Transaction History
Mobile Number: 0917 123 4567
Period: 2026-11-01 to 2026-11-30
Date and Time Description Reference No. Debit Credit Balance
Starting Balance 5,000.00
2026-11-02 08:15 AM Payment to JOLLIBEE FOODS 1002934811223 250.00 4,750.00
2026-11-03 12:01 PM Received GCash from Juan D. 1002934811224 1,000.00 5,750.00
2026-11-05 09:40 AM Buy Load 1002934811225 99.00 5,651.00
2026-11-15 06:00 PM Cash In from BPI 1002934811226 14,255.25 19,906.25
2026-11-16 07:30 PM Payment to MERALCO 1002934811227 2,450.75 17,455.50
Ending Balance 17,455.50`;

// Bank style, newest first, money out / money in columns with blanks, day-first dates and no times
const BANK_NEWEST_FIRST = `GoTyme Bank Statement of Account
Account Number: 0123-4567-8901
Statement period: 01/11/2026 - 30/11/2026
Date Description Money out Money in Balance
28/11/2026 GRAB*FOOD MANILA 380.00 9,870.00
20/11/2026 SALARY ACME SOLUTIONS 14,255.25 10,250.00
14/11/2026 SM SUPERMARKET 4,005.25 -4,005.25
Opening balance 0.00`;

const CARD = `BPI Credit Card Statement of Account
Card Number: XXXX-XXXX-XXXX-9876
Statement Date: Nov 25, 2026   Payment Due Date: Dec 15, 2026
Previous Balance 3,000.00
Nov 02 SHOPEE PH 1,299.00
Nov 05 PAYMENT - THANK YOU 3,000.00-
Nov 10 NETFLIX.COM 549.00
Statement Balance 1,848.00`;

const CSV = `Account,Maya Savings
Date,Description,Amount,Balance
"Nov 3, 2026","Transfer to GCash","-2,000.00","8,000.00"
"Nov 4, 2026","Interest earned","12.50","8,012.50"
"Nov 9, 2026","7-ELEVEN","-185.00","7,827.50"`;

test('e-wallet history: in/out from the running balance, opening and closing check out', () => {
  assert.ok(FP.looksLikeStatement(GCASH));
  const r = FP.parseStatementText(GCASH);
  assert.equal(r.bank, 'GCash'); assert.equal(r.last4, '4567');
  assert.equal(r.periodStart, '2026-11-01'); assert.equal(r.periodEnd, '2026-11-30');
  assert.equal(r.opening, 5000); assert.equal(r.closing, 17455.5);
  assert.deepEqual(r.txns.map(t => t.amount), [-250, 1000, -99, 14255.25, -2450.75]);
  assert.equal(r.txns[0].desc, 'Payment to JOLLIBEE FOODS');   // reference number dropped
  assert.equal(r.confidence, 'high');
});

test('bank statement listed newest first, day-first dates, negative balance', () => {
  const r = FP.parseStatementText(BANK_NEWEST_FIRST);
  assert.equal(r.bank, 'GoTyme'); assert.equal(r.last4, '8901');
  assert.deepEqual(r.txns.map(t => [t.date, t.amount]), [['2026-11-14', -4005.25], ['2026-11-20', 14255.25], ['2026-11-28', -380]]);
  assert.equal(r.closing, 9870);
  assert.equal(r.confidence, 'high');
});

test('credit card: purchases are spending, the payment is not income, year from the statement date', () => {
  const r = FP.parseStatementText(CARD);
  assert.equal(r.card, true); assert.equal(r.last4, '9876');
  assert.deepEqual(r.txns.map(t => [t.date, t.amount]), [['2026-11-02', -1299], ['2026-11-05', 3000], ['2026-11-10', -549]]);
  assert.equal(r.opening, 3000); assert.equal(r.closing, 1848);
  assert.equal(r.confidence, 'high');
});

test('CSV export with signed amounts', () => {
  const r = FP.parseStatementCsv(CSV, 'maya-nov.csv');
  assert.equal(r.bank, 'Maya');
  assert.deepEqual(r.txns.map(t => [t.date, t.amount]), [['2026-11-03', -2000], ['2026-11-04', 12.5], ['2026-11-09', -185]]);
  assert.equal(r.closing, 7827.5);
});

test('sorting: already logged, transfers, salary from a payslip, new with a suggested item; approve and link', () => {
  const s = FP.coupleFor('PH');
  s.transactions = [{ id: 'tx1', date: '2026-11-01', amount: 250, expenseId: s.expenses[0].id, by: 'a', note: 'jollibee' }];
  s.payslips = [{ id: 'p1', who: 'a', payDate: '2026-11-15', net: 14255.25 }];
  const st = FP.newStatement(s, FP.parseStatementText(GCASH), { by: 'a' });
  const r = FP.addStatement(s, st);
  assert.ok(r.statement);
  const status = st.txns.map(t => t.status);
  assert.deepEqual(status, ['logged', 'income', 'new', 'salary', 'new']);
  assert.ok(FP.addStatement(s, FP.newStatement(s, FP.parseStatementText(GCASH))).duplicate);
  const meralco = st.txns[4];
  assert.ok(/electric|utilit/i.test((s.expenses.find(e => e.id === meralco.expenseId) || {}).name || ''), 'Meralco goes to utilities');

  const n = s.transactions.length;
  const a = FP.approveStatement(s, st.id);
  assert.equal(a.added.length, 2); assert.equal(s.transactions.length, n + 2);
  assert.ok(st.txns.every(t => t.status !== 'new'));
  FP.matchStatement(s, st);   // re-sorting keeps the decisions
  assert.equal(st.txns.filter(t => t.status === 'added').length, 2);

  const l = FP.linkStatementAccount(s, st.id, null, { newName: 'GCash ••4567', today: '2026-12-08' });
  assert.equal(l.account.balance, 17455.5);
  assert.equal(s.statementLinks['gcash|4567'], l.account.id);
  assert.ok(s.snapshots.some(x => x.date === '2026-11'));
  // the next GCash statement links itself
  assert.equal(FP.newStatement(s, FP.parseStatementText(GCASH.replace('2026-11-30', '2026-12-31'))).accountId, l.account.id);
});

test('statements merge across copies', () => {
  const a = FP.coupleFor('PH'), b = FP.coupleFor('PH');
  const st = FP.newStatement(a, FP.parseStatementText(GCASH));
  FP.addStatement(a, st);
  b.statements = [Object.assign(JSON.parse(JSON.stringify(st)), { accountId: 'x', updatedAt: new Date(Date.now() + 5000).toISOString() })];
  assert.equal(FP.mergeStates(a, b).statements[0].accountId, 'x');
  FP.removeStatement(b, st.id);
  assert.equal(FP.mergeStates(a, b).statements.length, 0);
});
