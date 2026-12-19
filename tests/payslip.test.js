const test = require('node:test');
const assert = require('node:assert/strict');

for (const f of ['rules', 'tax', 'planner', 'projection', 'spend', 'goals', 'strategy', 'invest', 'payslip']) require(`../js/${f}.js`);
const FP = require('../js/data.js');

// A typical PH semi-monthly payslip, as a PDF's text comes out (two columns per line, YTD column)
const SEMI = `ACME SOLUTIONS INC.
PAYSLIP
Employee Name: Juan Dela Cruz            Employee ID: 00123
Pay Period: Nov 16 - 30, 2026           Pay Date: 11/30/2026
EARNINGS                     Current        YTD
Basic Pay                    15,000.00      330,000.00
Overtime (hrs)    6.00       1,250.50
Rice Allowance               1,000.00
Tardiness                    (120.00)
DEDUCTIONS
SSS Contribution             750.00
PhilHealth                   375.00
Pag-IBIG / HDMF              200.00
Withholding Tax              1,050.25
SSS Loan                     500.00
Gross Pay                    17,130.50
Total Deductions             2,875.25
Net Pay                      14,255.25`;

// A monthly one, OCR-style: single spaces, words for dates, no totals for deductions
const MONTHLY = `Bright Foods Corp.
Name: Maria Santos
Period Covered: November 1, 2026 to November 30, 2026
Date Paid: December 1, 2026
Basic Salary 32,000.00
Gross Income 32,000.00
SSS 1,000.00
PHIC 800.00
HDMF 200.00
W/Tax 3,021.83
Net Pay 26,978.17`;

test('a semi-monthly payslip: every figure, period and pay date', () => {
  assert.ok(FP.looksLikePayslip(SEMI));
  const r = FP.parsePayslipText(SEMI);
  assert.equal(r.employee, 'Juan Dela Cruz');
  assert.equal(r.employer, 'ACME SOLUTIONS INC.');
  assert.equal(r.periodStart, '2026-11-16'); assert.equal(r.periodEnd, '2026-11-30');
  assert.equal(r.payDate, '2026-11-30');
  assert.equal(r.basic, 15000);                       // not the YTD column
  assert.deepEqual(r.earnings.map(e => [e.label, e.amount]), [['Overtime (hrs)', 1250.5], ['Rice Allowance', 1000], ['Tardiness', -120]]);
  assert.equal(r.sss, 750); assert.equal(r.philhealth, 375); assert.equal(r.pagibig, 200); assert.equal(r.tax, 1050.25);
  assert.deepEqual(r.deductions, [{ label: 'SSS Loan', amount: 500, kind: 'loan' }]);
  assert.equal(r.gross, 17130.5); assert.equal(r.net, 14255.25);
  assert.equal(r.confidence, 'high');
  assert.deepEqual(r.notes, []);
});

test('a monthly payslip with word dates and short labels', () => {
  const r = FP.parsePayslipText(MONTHLY);
  assert.equal(r.employee, 'Maria Santos');
  assert.equal(r.periodStart, '2026-11-01'); assert.equal(r.periodEnd, '2026-11-30');
  assert.equal(r.payDate, '2026-12-01');
  assert.equal(r.basic, 32000); assert.equal(r.philhealth, 800); assert.equal(r.pagibig, 200); assert.equal(r.tax, 3021.83);
  assert.equal(r.net, 26978.17);
  assert.equal(r.confidence, 'high');
});

test('numbers that don\'t add up are flagged, not trusted', () => {
  const r = FP.parsePayslipText(SEMI.replace('Net Pay                      14,255.25', 'Net Pay 14,955.25').replace('Total Deductions             2,875.25', 'Total Deductions 2,975.25'));
  assert.notEqual(r.confidence, 'high');
  assert.ok(r.notes.some(n => /don't add up/.test(n)));
});

test('a receipt is not a payslip', () => {
  assert.equal(FP.looksLikePayslip('PUREGOLD\nTOTAL DUE 1,621.00\nCASH 2,000.00\nVAT 173.68'), false);
});

function household() {
  const s = FP.coupleFor('PH');
  s.household.names = ['Juan', 'Maria'];
  s.income.salary = 30000 * 12;
  s.partner.salary = 32000 * 12;
  s.payslips = [];
  return s;
}

test('whose payslip: household names, then earlier confirmed ones, then the sender', () => {
  const s = household();
  assert.equal(FP.guessPerson(s, 'Juan Dela Cruz', 'b'), 'a');
  assert.equal(FP.guessPerson(s, 'Maria Santos', 'a'), 'b');
  assert.equal(FP.guessPerson(s, 'J. D. Cruz', 'b'), 'b');
  s.payslips.push({ id: 'x', who: 'a', employee: 'J. D. Cruz', confirmed: true });
  assert.equal(FP.guessPerson(s, 'J. D. Cruz', 'b'), 'a');
});

test('the month against Surplus: cycle, reasons, salary check, duplicates and gaps', () => {
  const s = household();
  const first = FP.newPayslip(s, FP.parsePayslipText(SEMI.replace('Nov 16 - 30', 'Nov 1 - 15').replace('11/30/2026', '11/15/2026').replace('Overtime (hrs)    6.00       1,250.50\n', '')), { today: '2026-12-08' });
  const second = FP.newPayslip(s, FP.parsePayslipText(SEMI), { today: '2026-12-08' });
  assert.equal(first.who, 'a');
  assert.ok(FP.addPayslip(s, first).slip);
  assert.ok(FP.addPayslip(s, second).slip);
  assert.ok(FP.addPayslip(s, Object.assign({}, second, { id: 'again' })).duplicate);

  assert.equal(FP.payCycle(s, 'a'), 'semi');
  const m = FP.payslipMonth(s, 'a', '2026-11');
  assert.equal(m.count, 2); assert.ok(m.complete);
  assert.equal(m.actual.basic, 30000);
  assert.equal(m.actual.loans, 1000);
  assert.ok(m.reasons.some(r => /Overtime/.test(r)));
  assert.ok(m.reasons.some(r => /^−1000\.00 SSS Loan$/.test(r)));
  assert.equal(m.parts.reduce((t, x) => t + x.amount, 0).toFixed(2), m.diff.toFixed(2));   // reasons add up to the difference
  assert.equal(typeof m.diff, 'number');

  const c = FP.salaryCheck(s, 'a');
  assert.equal(c.fromSlip, 30000); assert.equal(c.inSurplus, 30000); assert.equal(c.off, false);
  s.income.salary = 28000 * 12;
  assert.equal(FP.salaryCheck(s, 'a').off, true);

  assert.deepEqual(FP.missingPayslips(s, 'a', '2026-12-08'), []);
  assert.deepEqual(FP.missingPayslips(s, 'a', '2026-12-20'), [{ month: '2026-12', have: 0, want: 1 }]);
  assert.equal(FP.payslipYear(s, 'a', 2026).count, 2);
});

test('payslips merge across copies; edits and deletes win', () => {
  const a = household(), b = household();
  const slip = FP.newPayslip(a, FP.parsePayslipText(MONTHLY), { today: '2026-12-08' });
  FP.addPayslip(a, slip);
  b.payslips = [Object.assign({}, slip, { confirmed: true, updatedAt: new Date(Date.now() + 1000).toISOString() })];
  let m = FP.mergeStates(a, b);
  assert.equal(m.payslips.length, 1); assert.equal(m.payslips[0].confirmed, true);
  FP.removePayslip(b, slip.id);
  m = FP.mergeStates(a, b);
  assert.equal(m.payslips.length, 0);
});

test('an OCR misread of net pay is corrected when two totals agree', () => {
  const t = SEMI.replace('Net Pay                      14,255.25', 'Net Pay 19,255.25');
  const r = FP.parsePayslipText(t);
  assert.equal(r.net, 14255.25);
  assert.equal(r.confidence, 'medium');
  assert.ok(r.notes.some(n => /misread/.test(n)));
});

test('names stop at the next field when OCR leaves single spaces', () => {
  assert.equal(FP.parsePayslipText('Employee Name: Juan Dela Cruz Employee ID: 00123\nNet Pay 1,000.00').employee, 'Juan Dela Cruz');
});

// ---------- Roadmap ----------
require('../js/roadmap.js');

test('roadmap: purchases placed at their earliest comfortable age, stages in order, reasons when too early', () => {
  const s = FP.coupleFor('PH');
  s.lifeEvents = [FP.newLifeEvent('car'), FP.newLifeEvent('home', { rent: 15000 })];
  const r = FP.roadmap(s, { today: '2026-12-08' });
  const car = r.events.find(e => e.e.kind === 'car'), home = r.events.find(e => e.e.kind === 'home');
  assert.ok(car.earliest && home.earliest && car.at.ok && home.at.ok);
  const ages = r.stages.map(x => x.from);
  assert.deepEqual(ages, [...ages].sort((a, b) => a - b));
  assert.equal(r.stages[r.stages.length - 1].key, 'retire');
  // the home shows up in net worth: value less loan, from the year it's bought
  const at = r.rows.find(x => x.age === home.age);
  assert.ok(at.property > 0 && at.loans > 0);
  // asking for it far too early says why
  s.lifeEvents[1].age = s.profile.age;
  const early = FP.roadmap(s, { today: '2026-12-08' }).events.find(e => e.e.kind === 'home');
  assert.equal(early.at.ok, false);
  assert.ok(early.at.reasons.some(x => x.code === 'cash'));
});

test('roadmap leaves the Future tab alone: no events, same projection', () => {
  const s = FP.coupleFor('PH');
  const sc = FP.scenarioFromPlan(s, FP.buildPlan(s));
  const a = FP.project(s, sc), b = FP.project(s, sc, { events: [] });
  assert.equal(Math.round(a.atRetire.total), Math.round(b.atRetire.total));
});

test('Jarvis plans: the latest publish wins a merge', () => {
  const a = FP.coupleFor('PH'), b = FP.coupleFor('PH');
  a.jarvisPlans = { publishedAt: '2026-12-08T10:00:00Z', plans: [{ name: 'new' }] };
  b.jarvisPlans = { publishedAt: '2026-12-01T10:00:00Z', plans: [{ name: 'old' }] };
  b.updatedAt = '2026-12-09T00:00:00Z';   // a phone edited later, with an old copy of the plans
  assert.equal(FP.mergeStates(a, b).jarvisPlans.plans[0].name, 'new');
});
