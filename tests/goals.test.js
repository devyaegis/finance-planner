const test = require('node:test');
const assert = require('node:assert/strict');

for (const f of ['rules', 'tax', 'planner', 'projection', 'spend', 'goals']) require(`../js/${f}.js`);
const FP = require('../js/data.js');

const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

test('goal pace: monthly need, on-track, projected month', () => {
  const s = { goals: [], goalTx: [] };
  const g = FP.addGoal(s, { name: 'Japan trip', target: 6000, startSaved: 1200, date: '2027-08' });
  let st = FP.goalStatus(s, g, '2026-11-23', 0);
  assert.equal(st.monthsLeft, 10);           // Nov..Aug inclusive
  assert.equal(st.requiredMonthly, 480);
  assert.equal(st.status, 'critical');
  st = FP.goalStatus(s, g, '2026-11-23', 480);
  assert.ok(st.onTrack);
  st = FP.goalStatus(s, g, '2026-11-23', 300);
  assert.ok(!st.onTrack); assert.equal(st.shortBy, 180); assert.equal(st.projectedMonth, '2028-02');   // 16 payments, Nov 2026 to Feb 2028
});

test('adding money tracks milestones and survives a merge', () => {
  const s = { goals: [], goalTx: [] };
  const g = FP.addGoal(s, { name: 'Wedding', target: 1000 });
  let r = FP.addToGoal(s, g.id, 300);
  assert.deepEqual(r.milestones, [0.25]);
  r = FP.addToGoal(s, g.id, 500);
  assert.deepEqual(r.milestones, [0.75]);   // only the highest crossed
  assert.equal(FP.savedFor(s, g), 800);
  const phone = JSON.parse(JSON.stringify(s));
  FP.addToGoal(phone, g.id, 50, { by: 'b' });
  FP.addToGoal(s, g.id, 25);
  const merged = FP.mergeStates(s, phone);
  assert.equal(FP.savedFor(merged, merged.goals[0]), 875);
  FP.addToGoal(s, g.id, -100);
  assert.equal(FP.savedFor(s, g), 725);
});

test('plan funds goals in priority order, before or after retirement extras', () => {
  const s = FP.coupleFor('SG');
  let plan = FP.buildPlan(s);
  const ids = plan.steps.map(x => x.id);
  assert.ok(ids.indexOf('goal-exgoal0') < ids.indexOf('goal-exgoal1'));
  assert.ok(ids.indexOf('goal-exgoal0') < ids.indexOf('srs'));
  const sum = FP.goalsSummary(s, plan);
  assert.ok(sum.goals[0].onTrack, 'first goal funded fully');
  s.settings.goalsFirst = false;
  plan = FP.buildPlan(s);
  const ids2 = plan.steps.map(x => x.id);
  assert.ok(ids2.indexOf('srs') < ids2.indexOf('goal-exgoal0'));
  // the plan still never spends more than take-home
  const t = plan.taxPlan;
  const left = t.takeHome - t.voluntaryTotal - plan.spend.kept - plan.allocs.reduce((a, x) => a + x.amount, 0);
  assert.ok(left >= -1);
});

test('a goal due within the year is funded over the months it has', () => {
  const s = FP.exampleSG();
  s.goals = []; s.goalTx = [];
  const today = FP.localParts().date;
  FP.addGoal(s, { name: 'Soon', target: 1200, date: FP.addMonths(today, 3) });
  const plan = FP.buildPlan(s);
  const st = FP.goalsSummary(s, plan).goals[0];
  near(st.requiredMonthly, 300, 0.5);
  near(st.fundedMonthly, 300, 3);
  assert.ok(st.onTrack);
});

test('projection pays for goals on both paths and frees the money afterwards', () => {
  const s = FP.coupleFor('US');
  const sched = FP.goalSchedule(s);
  assert.ok(sched[0] > 0);
  assert.equal(sched[10], 0);
  const plan = FP.buildPlan(s);
  const a = FP.project(s, FP.scenarioFromPlan(s, plan));
  const c = FP.project(s, FP.scenarioFromCurrent(s, FP.currentPath(s)));
  assert.ok(a.atRetire.total > c.atRetire.total);
});

test('find a goal by name for chat commands', () => {
  const s = FP.coupleFor('PH');
  assert.equal(FP.findGoal(s, 'japan').name, 'Japan trip');
  assert.equal(FP.findGoal(s, 'Wedding').name, 'Wedding');
  assert.equal(FP.findGoal(s, 'boat'), null);
});
