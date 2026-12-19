const test = require('node:test');
const assert = require('node:assert/strict');

for (const f of ['rules', 'tax', 'planner', 'projection', 'spend', 'goals', 'strategy', 'invest']) require(`../js/${f}.js`);
const FP = require('../js/data.js');

const TODAY = '2026-11-24';
// Three goals due within a year, more than ₱20k/month can cover on time.
function tight(strategy) {
  const s = FP.normalize(FP.coupleFor('PH'));
  s.goals = []; s.goalTx = [];
  s.settings.goalBudgetMonthly = 20000;
  if (strategy) s.settings.goalStrategy = strategy;
  FP.addGoal(s, { name: 'Laptop', target: 60000, date: '2027-03', importance: 'want', priority: 1 });
  FP.addGoal(s, { name: 'Tuition', target: 120000, date: '2027-06', importance: 'need', priority: 2 });
  FP.addGoal(s, { name: 'Concert', target: 15000, date: '2027-02', importance: 'nice', priority: 3 });
  return s;
}

test('needs first: the tuition (a need) lands on time even when money is short', () => {
  const s = tight();
  const sim = FP.simulateGoals(s, { monthly: 20000, today: TODAY });
  const by = Object.fromEntries(sim.rows.map(r => [r.name, r]));
  assert.equal(by.Tuition.late, 0, 'the need is on time');
  assert.ok(by.Laptop.late > 0 || by.Concert.late > 0, 'something has to give');
  assert.deepEqual(sim.order.map(id => s.goals.find(g => g.id === id).name), ['Tuition', 'Laptop', 'Concert']);
});

test('soonest first can make a need late; the comparison prefers the rule that keeps needs on time', () => {
  const s = tight();
  const dl = FP.simulateGoals(s, { strategy: 'deadline', monthly: 20000, today: TODAY });
  assert.ok(dl.rows.find(r => r.name === 'Tuition').late > 0, 'deadline order runs out of money for the later need');
  const cmp = FP.compareStrategies(s, null, TODAY);
  assert.equal(cmp.capacity.monthly, 20000);
  assert.equal(cmp.best, 'needs');
  assert.ok(cmp.results.find(r => r.strategy === 'deadline').cost > cmp.results.find(r => r.strategy === 'needs').cost);
});

test('fixes: a realistic date, a target that fits, and the extra per month that gets everything on time', () => {
  const s = tight();
  const fx = FP.goalFixes(s, null, TODAY);
  assert.ok(fx.perGoal.length >= 1);
  for (const f of fx.perGoal) {
    assert.ok(f.newDate > f.date, `${f.name}: new date is later`);
    assert.ok(f.targetThatFits >= 0 && f.targetThatFits < s.goals.find(g => g.id === f.id).target);
  }
  assert.ok(fx.extraMonthly > 0);
  const fixed = FP.simulateGoals(s, { monthly: 20000 + fx.extraMonthly, today: TODAY });
  assert.equal(fixed.late.length, 0, 'the suggested extra really is enough');
  const just = FP.simulateGoals(s, { monthly: 20000 + fx.extraMonthly - 500, today: TODAY });
  assert.ok(just.late.length > 0, 'and not wildly more than needed');
});

test('goals grouped by the year they are due, and the plan funds in the chosen order', () => {
  const s = tight();
  const years = FP.goalsByYear(s, null, TODAY);
  assert.deepEqual(years.map(y => y.year), ['2027']);
  assert.equal(years[0].need, 195000);
  assert.deepEqual(FP.sortedGoals(s).map(g => g.name), ['Tuition', 'Laptop', 'Concert']);
  s.settings.goalStrategy = 'manual';
  assert.deepEqual(FP.sortedGoals(s).map(g => g.name), ['Laptop', 'Tuition', 'Concert']);
  s.settings.goalStrategy = 'smallest';
  assert.equal(FP.sortedGoals(s)[0].name, 'Concert');
});

test('each partner\'s own view: their pay, their accounts, a share of the joint ones', () => {
  const s = FP.normalize(FP.coupleFor('PH'));
  const a = FP.personalState(s, 'a'), b = FP.personalState(s, 'b');
  assert.equal(a.household.couple, false);
  assert.ok(a.share > 0 && a.share < 1 && Math.abs(a.share + b.share - 1) < 1e-9, 'shares of the joint money add up');
  assert.equal(b.income.salary, s.partner.salary);
  assert.equal(b.profile.age, s.partner.age);
  const joint = s.accounts.filter(x => x.owner === 'joint').reduce((t, x) => t + x.balance, 0);
  const ownB = s.accounts.filter(x => x.owner === 'b').reduce((t, x) => t + x.balance, 0);
  const bTotal = b.accounts.reduce((t, x) => t + x.balance, 0);
  assert.ok(Math.abs(bTotal - (ownB + joint * b.share)) < 1, 'own accounts plus a share of the joint ones');
  const nwA = FP.balances(a).netWorth, nwB = FP.balances(b).netWorth;
  assert.ok(Math.abs(nwA + nwB - FP.balances(s).netWorth) < 1, 'together they make up the household');
  const pr = FP.project(b, FP.scenarioFromPlan(b, FP.buildPlan(b)));
  assert.equal(pr.retireAge, s.profile.retireAge + (s.partner.age - s.profile.age), 'retires in the same year as the household');
});

test('check-ins record shared and personal money separately', () => {
  const s = FP.normalize(FP.coupleFor('PH'));
  const snap = FP.snapshotFor(s, '2026-11', { essential: 1, lifestyle: 2, flexible: 3 });
  const by = FP.ownerBalances(s);
  assert.equal(snap.byOwner.joint, by.joint.net);
  assert.ok(Math.abs(snap.byOwner.joint + snap.byOwner.a + snap.byOwner.b - snap.netWorth) < 1e-6);
  assert.ok(by.a.debt > 0, 'a personal credit card counts against that person');
});

test('spending per day: totals, running total, days to come left empty', () => {
  const s = FP.normalize(FP.coupleFor('PH'));
  s.transactions = [
    { id: 't1', date: '2026-11-02', amount: 500, expenseId: s.expenses[0].id },
    { id: 't2', date: '2026-11-02', amount: 100, expenseId: null },
    { id: 't3', date: '2026-11-10', amount: 250, expenseId: null }
  ];
  const ds = FP.dailySpending(s, '2026-11', '2026-11-24');
  assert.equal(ds.days.length, 30);
  assert.equal(ds.days[1].total, 600);
  assert.equal(ds.days[1].byType.flexible, 100);
  assert.equal(ds.days[9].cumulative, 850);
  assert.equal(ds.days[25].cumulative, null, 'the 26th has not happened yet');
  assert.equal(ds.biggest.date, '2026-11-02');
  assert.equal(ds.noSpendDays, 22);
});

/* ---------- investments ---------- */

// A steady uptrend with gentle wiggles, daily, 2 years
function series(daily = 0.0006, wiggle = 0.01, days = 520, start = '2024-11-01') {
  const out = [];
  let p = 100;
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.parse(start) + i * 86400000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    p *= 1 + daily + wiggle * Math.sin(i * 1.7);
    out.push({ date: d.toISOString().slice(0, 10), close: Math.round(p * 100) / 100 });
  }
  return out;
}

test('analysis: returns, volatility, Sharpe, drawdown, trend, RSI on a daily history', () => {
  const s = series();
  const a = FP.invest.analyze(s, { riskFree: 0.05 });
  assert.equal(a.perYear, 252);
  assert.ok(a.ret1y > 0.1, 'an uptrend gains over the year');
  assert.ok(a.vol > 0.05 && a.vol < 0.4);
  assert.ok(a.sharpe > 0);
  assert.equal(a.trend, 'up');
  assert.ok(a.maxDrawdown <= 0 && a.maxDrawdown > -0.2);
  assert.ok(a.rsi >= 0 && a.rsi <= 100);
  const sc = FP.invest.score(a);
  assert.ok(sc.total >= 50, `a steady riser scores well (${sc.total})`);
  const down = FP.invest.analyze(series(-0.0012), { riskFree: 0.05 });
  assert.equal(down.trend, 'down');
  assert.ok(FP.invest.score(down).total < sc.total);
  assert.ok(down.flags.some(f => /Downtrend/.test(f.text)));
});

test('a weekly history (PSE) is annualised as weekly; beta against itself is 1', () => {
  const daily = series();
  const weekly = daily.filter((_, i) => i % 5 === 0);
  const a = FP.invest.analyze(weekly);
  assert.equal(a.perYear, 52);
  const d = FP.invest.analyze(daily);
  assert.ok(Math.abs(a.vol - d.vol) < d.vol, 'weekly and daily volatility are on the same yearly scale');
  const b = FP.invest.analyze(daily, { benchmark: daily });
  assert.ok(Math.abs(b.beta - 1) < 1e-9 && Math.abs(b.correlation - 1) < 1e-9);
  assert.equal(FP.invest.analyze([{ date: '2026-11-24', close: 5000 }]).enough, false);
});

test('portfolio: value, gains in pesos, and concentration warnings for single stocks only', () => {
  const pf = FP.invest.portfolio(
    [{ id: 1, symbol: 'BDO', shares: 500, cost: 120 }, { id: 2, symbol: 'VOO', shares: 2, cost: 500 }],
    { BDO: { price: 130, currency: 'PHP' }, VOO: { price: 600, currency: 'USD', kind: 'ETF' } }, { USD: 58 });
  const bdo = pf.rows.find(r => r.symbol === 'BDO'), voo = pf.rows.find(r => r.symbol === 'VOO');
  assert.equal(bdo.value, 65000);
  assert.equal(voo.value, 600 * 2 * 58);
  assert.equal(voo.gain, (600 - 500) * 2 * 58);
  assert.ok(pf.warnings.some(w => /BDO is over 25%/.test(w)), 'a single stock over a quarter is flagged');
  assert.ok(!pf.warnings.some(w => /VOO/.test(w)), 'an index fund is not');
  assert.ok(!pf.warnings.some(w => /no index fund/.test(w)));
});

test('readiness: high-interest debt and a thin emergency fund come before investing', () => {
  const s = FP.normalize(FP.coupleFor('PH'));
  const r = FP.invest.readiness(s, FP.buildPlan(s));
  assert.ok(r.notes.some(n => n.tone === 'critical' && /credit card/i.test(n.text)));
  assert.equal(r.ready, false);
  assert.ok(r.investMonthly > 0);
});
