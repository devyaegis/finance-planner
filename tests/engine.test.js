const test = require('node:test');
const assert = require('node:assert/strict');

require('../js/rules.js');
require('../js/tax.js');
require('../js/planner.js');
require('../js/projection.js');
require('../js/spend.js');
require('../js/goals.js');
const FP = require('../js/data.js');

const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

test('bracketTax matches published Singapore figures', () => {
  const B = FP.RULES.SG.brackets;
  near(FP.bracketTax(20000, B), 0);
  near(FP.bracketTax(40000, B), 550);
  near(FP.bracketTax(80000, B), 3350);
  near(FP.bracketTax(120000, B), 7950);
  near(FP.bracketTax(160000, B), 13950);
});

test('Singapore: CPF, reliefs and tax for a local employee', () => {
  const t = FP.computeSG({ age: 31, residency: 'local', salary: 84000, bonus: 14000 }, {});
  near(t.cpfWage, 98000);
  near(t.cpfEmployee, 19600);
  near(t.cpfEmployer, 16660);
  near(t.chargeable, 98000 - 1000 - 19600);
  near(t.incomeTax, 550 + 0.07 * (77400 - 40000));
  assert.equal(t.statutoryMarginal, 0.07);
  near(t.cpfAlloc.oa + t.cpfAlloc.sa + t.cpfAlloc.ma, t.cpfEmployee + t.cpfEmployer, 0.01);
});

test('Singapore: CPF ceilings cap contributions on high pay', () => {
  const t = FP.computeSG({ age: 40, residency: 'local', salary: 180000, bonus: 60000 }, {});
  near(t.cpfWage, 102000); // 96k OW + 6k AW
  near(t.cpfEmployee, 20400);
});

test('Singapore: SRS relief, caps and foreigner rules', () => {
  const p = { age: 31, residency: 'local', salary: 84000, bonus: 14000 };
  const a = FP.computeSG(p, {});
  const b = FP.computeSG(p, { srs: 20000 });
  assert.equal(b.contribs.srs, 15300);
  near(a.incomeTax - b.incomeTax, 15300 * 0.07);
  const f = FP.computeSG(Object.assign({}, p, { residency: 'foreigner' }), { srs: 50000, cpfTopUp: 8000 });
  assert.equal(f.cpfEmployee, 0);
  assert.equal(f.contribs.srs, 35700);
  assert.equal(f.contribs.cpfTopUp, 0);
});

test('Singapore: S$80k relief cap removes marginal benefit', () => {
  const t = FP.computeSG({ age: 40, residency: 'local', salary: 300000, bonus: 0, otherReliefs: 60000 }, { srs: 15300 });
  assert.ok(t.reliefCapHit);
  assert.equal(t.reliefs, 80000);
  assert.equal(t.marginal, 0);
});

test('US: federal, state and FICA for a single filer', () => {
  const p = { jurisdiction: 'US', age: 31, filingStatus: 'single', stateTaxRate: 0.05, salary: 95000, bonus: 5000, matchRate: 1, matchLimitPct: 0.04 };
  const t = FP.computeUS(p, { k401: 3800 });
  near(t.agi, 96200);
  near(t.taxable, 96200 - 16100);
  const fed = 12400 * 0.1 + (50400 - 12400) * 0.12 + (80100 - 50400) * 0.22;
  near(t.fed, fed);
  near(t.state, 96200 * 0.05);
  near(t.fica, 100000 * 0.0765);
  near(t.employerMatch, 3800);
  assert.equal(t.fedMarginal, 0.22);
});

test('US: contribution limits, catch-ups and Roth phase-out', () => {
  const caps = FP.usCaps({ age: 61, hsaEligible: true, hsaFamily: true });
  assert.equal(caps.k401, 24500 + 11250);
  assert.equal(caps.ira, 8600);
  assert.equal(caps.hsa, 9750);
  const rich = FP.computeUS({ jurisdiction: 'US', age: 40, filingStatus: 'single', salary: 250000 }, { rothIra: 7500 });
  assert.equal(rich.rothEligibleFrac, 0);
  assert.equal(rich.contribs.rothIra, 0);
});

test('Philippines: TRAIN brackets, mandatory contributions and 13th-month exemption', () => {
  const B = FP.RULES.PH.brackets;
  near(FP.bracketTax(250000, B), 0);
  near(FP.bracketTax(400000, B), 22500);
  near(FP.bracketTax(800000, B), 102500);
  near(FP.bracketTax(2000000, B), 402500);
  near(FP.bracketTax(8000000, B), 2202500);
  const t = FP.computePH({ jurisdiction: 'PH', residency: 'local', salary: 1080000, bonus: 150000 }, {});
  near(t.sssEmployee, 1750 * 12);
  near(t.sssEmployer, 3530 * 12);   // 10% of MSC + ₱30 EC
  near(t.philhealth, 2250 * 12);
  near(t.pagibigEmployee, 200 * 12);
  near(t.taxable, 1080000 - 50400 + 60000);
  near(t.incomeTax, 102500 + 0.25 * (1089600 - 800000));
  near(t.takeHome, 1230000 - 50400 - t.incomeTax);
});

test('Philippines: PERA credit is 5%, capped, and limited to tax due', () => {
  const p = { jurisdiction: 'PH', residency: 'local', salary: 1080000, bonus: 0 };
  const a = FP.computePH(p, {});
  const b = FP.computePH(p, { pera: 150000 });
  assert.equal(b.contribs.pera, 100000);
  near(a.incomeTax - b.incomeTax, 5000);
  const low = FP.computePH({ jurisdiction: 'PH', salary: 240000 }, { pera: 100000 });
  assert.equal(low.incomeTax, 0);
  assert.equal(low.peraCredit, 0);
  const ofw = FP.computePH({ jurisdiction: 'PH', residency: 'ofw', salary: 2000000 }, { pera: 200000 });
  assert.equal(ofw.incomeTax, 0);
  assert.equal(ofw.contribs.pera, 200000);
});

test('Philippines plan: debt, PERA, then MP2 and index funds', () => {
  const s = FP.examplePH();
  const plan = FP.buildPlan(s);
  const ids = plan.steps.map(x => x.id);
  assert.ok(ids.indexOf('debt-high') < ids.indexOf('pera'));
  assert.ok(ids.indexOf('pera') < ids.indexOf('mp2'));
  assert.equal(plan.contribs.pera, 100000);
  near(plan.taxSaved, 5000);
  const r = FP.project(s, FP.scenarioFromPlan(s, plan));
  assert.ok(r.pension.annual > 0, 'SSS pension estimated');
  assert.equal(r.rows.find(x => x.age === 60).cpf, 0, 'Pag-IBIG paid out at 60');
});

test('SSS pension formula', () => {
  near(FP.estimateSssPension(60000, 38), (300 + 4000 + 0.02 * 20000 * 28) * 13 / 12);
  assert.equal(FP.estimateSssPension(60000, 5), 0);
});

test('plan never spends more than take-home and keeps the buffer', () => {
  for (const make of [FP.exampleSG, FP.exampleUS, FP.examplePH]) {
    const s = make();
    const plan = FP.buildPlan(s);
    const t = plan.taxPlan;
    const allocs = plan.allocs.reduce((a, b) => a + b.amount, 0);
    const left = t.takeHome - t.voluntaryTotal - plan.spend.kept - allocs;
    assert.ok(left >= -1, `overspent by ${-left}`);
    near(left, plan.buffer, 1);
    assert.ok(plan.buffer >= plan.surplus * s.settings.bufferPct - 20);
    assert.ok(plan.taxSaved >= 0);
  }
});

test('Singapore plan funds high-interest debt before SRS and uses SRS at 7%', () => {
  const plan = FP.buildPlan(FP.exampleSG());
  const ids = plan.steps.map(s => s.id);
  assert.ok(ids.indexOf('debt-high') < ids.indexOf('srs'));
  assert.ok(plan.contribs.srs > 0);
  assert.ok(plan.taxSaved > 0);
});

test('US plan captures the full employer match first', () => {
  const s = FP.exampleUS();
  const plan = FP.buildPlan(s);
  const match = plan.steps.find(x => x.id === 'match');
  near(match.amount, 100000 * 0.04, 10);
  const ids = plan.steps.map(x => x.id);
  assert.ok(ids.indexOf('match') < ids.indexOf('debt-high'));
});

test('deficit budgets produce no savings steps', () => {
  const s = FP.exampleSG();
  s.expenses.push({ id: 'x', name: 'Huge', monthly: 10000, type: 'essential' });
  const plan = FP.buildPlan(s);
  assert.ok(plan.deficit > 0);
  assert.equal(plan.allocs.length, 0);
  assert.equal(plan.contribs.srs, 0);
});

test('projection: plan beats current path for the examples', () => {
  for (const make of [FP.exampleSG, FP.exampleUS, FP.examplePH]) {
    const s = make();
    const plan = FP.buildPlan(s);
    const cur = FP.currentPath(s);
    const a = FP.project(s, FP.scenarioFromPlan(s, plan));
    const b = FP.project(s, FP.scenarioFromCurrent(s, cur));
    assert.ok(a.atRetire.total > b.atRetire.total, `${a.atRetire.total} <= ${b.atRetire.total}`);
    assert.equal(a.rows[0].age, s.profile.age);
    assert.equal(a.rows.at(-1).age, s.profile.lifeExpectancy);
  }
});

test('projection flags a shortfall when there are no savings', () => {
  const s = FP.blank('SG');
  s.profile.age = 60; s.profile.retireAge = 60;
  s.expenses = [{ id: 'a', name: 'Living', monthly: 3000, type: 'essential' }];
  const plan = FP.buildPlan(s);
  const r = FP.project(s, FP.scenarioFromPlan(s, plan));
  assert.equal(r.shortfallAge, 60);
});

test('CPF LIFE annuitises at most the Enhanced Retirement Sum', () => {
  const s = FP.exampleSG();
  s.profile.age = 64; s.profile.retireAge = 64;
  s.accounts = [{ id: 'c', name: 'CPF', kind: 'cpf_sa', balance: 1000000, rate: 0.04 }];
  const r = FP.project(s, FP.scenarioFromPlan(s, FP.buildPlan(s)));
  assert.ok(r.cpfAnnuity <= FP.RULES.SG.cpf.enhancedRetirementSum * FP.RULES.SG.cpf.lifePayoutRate + 1);
  const at65 = r.rows.find(x => x.age === 65);
  assert.ok(at65.cash > 400000, 'excess CPF becomes withdrawable');
});

test('earliest retirement is no later than a passing retire age', () => {
  const s = FP.exampleSG();
  const sc = FP.scenarioFromPlan(s, FP.buildPlan(s));
  const e = FP.earliestRetirement(s, sc);
  assert.ok(e !== null && e <= s.profile.retireAge);
});

test('Monte Carlo is deterministic for a seed and bounded', () => {
  const s = FP.exampleSG();
  const sc = FP.scenarioFromPlan(s, FP.buildPlan(s));
  const a = FP.monteCarlo(s, sc, 100, 3);
  const b = FP.monteCarlo(s, sc, 100, 3);
  assert.equal(a.successRate, b.successRate);
  assert.ok(a.successRate >= 0 && a.successRate <= 1);
  a.ages.forEach((_, i) => assert.ok(a.p10[i] <= a.p50[i] && a.p50[i] <= a.p90[i]));
});

test('SRS withdrawals after 63 within ~S$40k are effectively tax-free', () => {
  const p = { jurisdiction: 'SG' };
  assert.equal(FP.deferredWithdrawalTax(p, 40000, 0, 65), 0);
  assert.ok(FP.deferredWithdrawalTax(p, 40000, 0, 50) > 2000);
});

test('couples (SG): each partner taxed separately, results add up', () => {
  const s = FP.coupleFor('SG');
  const p = FP.person(s);
  const t = FP.computeTaxes(p, { srs: 1000, srs_b: 2000 });
  const a = FP.computeSG(Object.assign({}, p, { couple: false }), { srs: 1000 });
  const b = FP.computeSG(FP.partnerPerson(p), { srs: 2000 });
  near(t.incomeTax, a.incomeTax + b.incomeTax);
  near(t.takeHome, a.takeHome + b.takeHome);
  assert.equal(t.contribs.srs_b, 2000);
  assert.equal(t.members.length, 2);
});

test('couples (US): joint return uses MFJ brackets with per-person FICA and limits', () => {
  const s = FP.coupleFor('US');
  const p = FP.person(s);
  const t = FP.computeTaxes(p, { k401: 5000, k401_b: 6000 });
  assert.ok(t.jointReturn);
  near(t.agi, 100000 + 75000 - 11000 - 0);
  near(t.fed, FP.bracketTax(t.agi - 32200, FP.RULES.US.brackets.mfj));
  near(t.members[0].fica, 100000 * 0.0765);
  near(t.members[1].fica, 75000 * 0.0765);
  near(t.employerMatch, 4000 + 0.5 * Math.min(6000, 4500));
  near(t.takeHome, t.members[0].takeHome + t.members[1].takeHome);
  // unmarried partners each file single
  s.profile.filingStatus = 'single';
  const u = FP.computeTaxes(FP.person(s), {});
  assert.ok(!u.jointReturn);
  assert.equal(u.members.length, 2);
});

test('couple plan uses both partners\' room, higher tax rate first', () => {
  const s = FP.coupleFor('SG');
  s.goals = [];
  const plan = FP.buildPlan(s);
  const ids = plan.steps.map(x => x.id);
  assert.ok(ids.includes('srs') && ids.includes('srs_b'));
  assert.ok(plan.contribs.srs > 0 && plan.contribs.srs_b > 0);
  const us = FP.buildPlan(FP.coupleFor('US'));
  assert.ok(us.steps.some(x => x.id === 'match') && us.steps.some(x => x.id === 'match_b'));
});

test('who pays what adds up to the guilt-free buffer in every split mode', () => {
  for (const j of ['SG', 'US', 'PH']) {
    for (const split of ['leftover', 'income', 'equal']) {
      const s = FP.coupleFor(j);
      s.household.split = split;
      const plan = FP.buildPlan(s);
      const w = FP.whoPays(s, plan);
      near(w.members[0].left + w.members[1].left, plan.buffer, 2);
      near(w.members[0].jointShare + w.members[1].jointShare, w.jointCosts, 2);
      if (split === 'leftover') {
        near(w.members[0].left / w.members[0].takeHome, w.members[1].left / w.members[1].takeHome, 0.0001);
      }
    }
  }
});

test('couple projection counts both pensions and plan beats current path', () => {
  for (const j of ['SG', 'US', 'PH']) {
    const s = FP.coupleFor(j);
    const plan = FP.buildPlan(s);
    const r = FP.project(s, FP.scenarioFromPlan(s, plan));
    const c = FP.project(s, FP.scenarioFromCurrent(s, FP.currentPath(s)));
    assert.equal(r.pension.streams.length, 2);
    assert.ok(r.atRetire.total > c.atRetire.total);
  }
  const us = FP.coupleFor('US');
  const pe = FP.pensionFor(FP.person(us));
  assert.equal(pe.streams[1].age, 67 - (33 - 31)); // Sam claims at 67, when Alex is 65
});

test('turning couple mode off ignores the partner', () => {
  const s = FP.coupleFor('SG');
  s.household.couple = false;
  const t = FP.computeTaxes(FP.person(s), {});
  assert.ok(!t.members);
  near(t.gross, 98000);
});

test('normalize repairs partial saves', () => {
  const s = FP.normalize({ profile: { jurisdiction: 'US', age: 45 } });
  assert.equal(s.profile.jurisdiction, 'PH');   // Philippines-only app
  assert.equal(s.profile.age, 45);
  assert.ok(Array.isArray(s.expenses));
  assert.ok(s.settings.emergencyMonths > 0);
  assert.equal(s.household.couple, false);
  assert.ok(s.partner && s.partner.pensionAge === 60);
});
