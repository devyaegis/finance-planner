const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const entry = require('../lib/entry');

const NOON = new Date('2026-11-15T04:00:00Z');   // 15 Nov 2026, noon in Manila
function store() {
  const st = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-')), 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH'); s.transactions = []; s.goalTx = [];
  st.merge(s);
  return st;
}
const ctx = (st, who = 'a') => ({ store: st, userId: 'u1', channelId: 'c', now: NOON, who });

test('every form fits Discord limits and is pre-filled', () => {
  const st = store();
  for (const mode of Object.keys(entry.MODES)) {
    for (const who of ['a', 'b']) {
      const m = entry.buildModal(mode, st, { who, today: '2026-11-15' });
      assert.ok(m, mode);
      assert.ok(m.title.length <= 45, `${mode} title`);
      assert.ok(m.custom_id.length <= 100);
      assert.ok(m.components.length >= 1 && m.components.length <= 5, `${mode} rows`);
      for (const row of m.components) {
        const c = row.components[0];
        assert.equal(row.type, 1); assert.equal(c.type, 4);
        assert.ok(c.label.length <= 45, `${mode}.${c.custom_id} label "${c.label}"`);
        assert.ok(!c.placeholder || c.placeholder.length <= 100, `${mode}.${c.custom_id} placeholder`);
        assert.ok(!c.value || c.value.length <= c.max_length, `${mode}.${c.custom_id} value too long`);
      }
    }
  }
  const income = entry.buildModal('income', st, { who: 'a' });
  assert.equal(income.components[0].components[0].value, '90000');   // monthly basic, pre-filled
  assert.match(entry.buildModal('budget', st, {}).components[0].components[0].value, /^Condo rent \| 25000 \| essential \| shared/);
  assert.match(entry.buildModal('balances', st, {}).components[0].components[0].value, /Joint digital bank savings: 420000/);
  const p = entry.panel();
  assert.equal(p.components.flatMap(r => r.components).length, Object.keys(entry.MODES).length);
  assert.ok(p.components.every(r => r.components.length <= 5));
});

test('spending form logs an entry and guesses the item', () => {
  const st = store();
  const r = entry.applyModal('spend', { amount: '₱1,250', note: 'Puregold groceries', item: '', date: '2026-11-15', by: 'Sam' }, st, ctx(st));
  const t = st.state.transactions[0];
  assert.equal(t.amount, 1250); assert.equal(t.by, 'b'); assert.match(FP.findGoal ? st.state.expenses.find(e => e.id === t.expenseId).name : '', /Groceries/);
  assert.match(r.reply.content, /website updates/);
  assert.ok(entry.applyModal('spend', { amount: 'abc', date: '2026-11-15' }, st, ctx(st)).reply.ephemeral);
  assert.ok(entry.applyModal('spend', { amount: '5', date: '2027-01-01' }, st, ctx(st)).reply.ephemeral, 'future date refused');
});

test('goal forms add money and create goals', () => {
  const st = store();
  let r = entry.applyModal('goal', { goal: 'japan', amount: '20k', date: '2026-11-15' }, st, ctx(st));
  assert.match(r.reply.content, /Added \*\*₱20,000\.00\*\* to \*\*Japan trip\*\*/);
  assert.equal(FP.savedFor(st.state, st.state.goals[0]), 80000);
  r = entry.applyModal('newgoal', { name: 'Gaming chair', target: '60000', date: '2027-06', saved: '5000', owner: 'Sam' }, st, ctx(st));
  const g = st.state.goals.find(x => x.name === 'Gaming chair');
  assert.equal(g.target, 60000); assert.equal(g.owner, 'b'); assert.equal(g.startSaved, 5000);
  assert.match(r.reply.content, /needs about/);
  assert.ok(entry.applyModal('goal', { goal: 'yacht', amount: '5' }, st, ctx(st)).reply.ephemeral);
});

test('income form updates the right partner and shows the payslip', () => {
  const st = store();
  const r = entry.applyModal('income', { salary: '65000', allow: '2000', bonus: '65000', other: '0', work: 'employed' }, st, ctx(st, 'b'));
  assert.equal(st.state.partner.salary, 780000);
  assert.equal(st.state.partner.nonTaxableMonthly, 2000);
  assert.equal(st.state.income.salary, 1080000, 'Alex unchanged');
  assert.match(r.reply.content, /Income updated for \*\*Sam\*\*/);
  assert.match(r.reply.content, /net ₱/);
  assert.ok(r.reply.ephemeral, 'pay stays private');
  entry.applyModal('income', { salary: '15000', work: 'kasambahay, minimum wage' }, st, ctx(st, 'a'));
  assert.equal(st.state.profile.residency, 'kasambahay'); assert.equal(st.state.profile.minimumWage, true);
});

test('budget template: edit, add, remove, and report mistakes', () => {
  const st = store();
  const text = entry.budgetTemplate(st.state)
    .replace('Condo rent | 25000', 'Condo rent | 27,000')
    .replace(/Subscriptions \| 1200 \| flexible \| shared/, 'Subscriptions | 0 | flexible | shared')
    + '\nPet food | 2500 | essential | shared\nBroken line | lots';
  const r = entry.applyModal('budget', { lines: text }, st, ctx(st));
  const s = st.state;
  assert.equal(s.expenses.find(e => e.name === 'Condo rent').monthly, 27000);
  assert.ok(!s.expenses.some(e => e.name === 'Subscriptions'));
  assert.equal(s.expenses.find(e => e.name === 'Pet food').type, 'essential');
  assert.match(r.reply.content, /added Pet food; updated Condo rent; removed Subscriptions/);
  assert.match(r.reply.content, /Skipped/);
  const parsed = entry.parseBudget('Gym | 1500 | l | Alex', s);
  assert.equal(parsed.add[0].type, 'lifestyle'); assert.equal(parsed.add[0].owner, 'a');
});

test('balances template updates accounts and records the check-in', () => {
  const st = store();
  const text = entry.balancesTemplate(st.state).replace('Joint digital bank savings: 420000', 'Joint digital bank savings: 450,000') + '\nGCash: 3500';
  const r = entry.applyModal('balances', { lines: text, month: '2026-11' }, st, ctx(st));
  const s = st.state;
  assert.equal(s.accounts.find(a => a.name === 'Joint digital bank savings').balance, 450000);
  assert.equal(s.accounts.find(a => a.name === 'GCash').kind, 'cash');
  const snap = s.snapshots.find(x => x.date === '2026-11');
  assert.equal(snap.netWorth, FP.balances(s).netWorth);
  assert.match(r.reply.content, /\+₱33,500/);
  assert.ok(entry.applyModal('balances', { lines: 'x', month: 'Nov' }, st, ctx(st)).reply.ephemeral);
});

test('plan and about forms', () => {
  const st = store();
  entry.applyModal('plan', { trim: '20', buffer: '15', ef: '4', raise: '60', goals: 'no' }, st, ctx(st));
  const set = st.state.settings;
  assert.equal(set.flexTrimPct, 0.2); assert.equal(set.bufferPct, 0.15); assert.equal(set.emergencyMonths, 4);
  assert.equal(set.raiseSavePct, 0.6); assert.equal(set.goalsFirst, false);
  entry.applyModal('about', { name1: 'Rico', age1: '31', name2: 'Lea', age2: '29', retire: '58' }, st, ctx(st));
  assert.deepEqual(st.state.household.names, ['Rico', 'Lea']);
  assert.equal(st.state.profile.age, 31); assert.equal(st.state.partner.age, 29); assert.equal(st.state.profile.retireAge, 58);
  entry.applyModal('about', { name1: 'Rico', name2: '' }, st, ctx(st));
  assert.equal(st.state.household.couple, false);
});

test('changes made in Discord win over an older copy from a phone', () => {
  const st = store();
  const phone = JSON.parse(JSON.stringify(st.state));
  phone.updatedAt = new Date(Date.now() - 60000).toISOString();
  entry.applyModal('income', { salary: '95000' }, st, ctx(st));
  st.merge(phone);
  assert.equal(st.state.income.salary, 95000 * 12);
});

test('amount parsing', () => {
  assert.equal(entry.num('₱25,000'), 25000);
  assert.equal(entry.num('25k'), 25000);
  assert.equal(entry.num('1,250.50'), 1250.5);
  assert.equal(entry.num('P500'), 500);
  assert.equal(entry.num(''), null);
  assert.equal(entry.num('lots'), null);
});

test('edit a goal from Discord: pick it, change it, or delete it', () => {
  const st = store();
  const s = st.state;
  const picker = entry.goalPicker(st);
  const opts = picker.components[0].components[0].options;
  assert.ok(opts.length === s.goals.length && opts.length <= 25);
  const g = s.goals.find(x => x.name === 'Camera') || s.goals[0];
  const m = entry.editGoalModal(st, g.id);
  assert.equal(m.custom_id, `entry:editgoal:${g.id}`);
  assert.ok(m.title.length <= 45);
  const val = id => m.components.find(r => r.components[0].custom_id === id).components[0].value;
  assert.equal(val('name'), g.name);
  const [, b] = FP.person(s).names;
  const r = entry.applyModal('editgoal', { name: 'Mirrorless camera', target: '65,050', date: '2027-06', saved: '1000', owner: b }, st, ctx(st, g.id));
  assert.match(r.reply.content, /Mirrorless camera\*\* updated: renamed from/);
  const after = st.state.goals.find(x => x.id === g.id);
  assert.deepEqual([after.name, after.target, after.date, after.startSaved, after.owner], ['Mirrorless camera', 65050, '2027-06', 1000, 'b']);
  assert.match(entry.applyModal('editgoal', { name: 'x', target: '100', owner: 'nobody' }, st, ctx(st, g.id)).reply.content, /"For" should be/);
  const del = entry.applyModal('editgoal', { name: 'x', target: '1', owner: 'DELETE' }, st, ctx(st, g.id));
  assert.match(del.reply.content, /Deleted the goal/);
  assert.ok(!st.state.goals.some(x => x.id === g.id));
});
