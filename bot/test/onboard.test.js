const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const onboard = require('../lib/onboard');

const NOW = new Date('2026-11-23T02:00:00Z');   // 10:00 in Manila
const fresh = () => new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-')), 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
const say = (st, text, userId = 'u1') => onboard.answer(st, text, { userId, now: NOW });

test('the bot starts blank', () => {
  const st = fresh();
  assert.equal(st.hasPlan(), false);
  assert.equal(st.state.expenses.length, 0);
  assert.equal(st.state.goals.length, 0);
  assert.equal(st.state.transactions.length, 0);
});

test('a couple sets everything up by chatting', () => {
  const st = fresh();
  let r = onboard.start(st, { userId: 'u1' });
  assert.match(r.content, /just for you, or for the two of you/);
  r = say(st, 'couple');
  assert.match(r.content, /What are your names/);
  r = say(st, 'Rico and Lea');
  assert.deepEqual(st.state.household.names, ['Rico', 'Lea']);
  assert.equal(st.meta.people.u1, 'a');
  r = say(st, '31 and 29');
  assert.equal(st.state.profile.age, 31); assert.equal(st.state.partner.age, 29);
  assert.match(r.content, /Rico's monthly basic salary/);
  r = say(st, '60000');
  assert.equal(st.state.income.salary, 720000); assert.equal(st.state.income.bonus, 60000);
  assert.match(r.content, /take-home pay \*\*₱/);
  assert.match(r.content, /Lea's monthly basic salary/);
  r = say(st, '45k freelance 25000');
  assert.equal(st.state.partner.salary, 540000); assert.equal(st.state.partner.freelanceGross, 300000);
  assert.match(r.content, /set aside ₱2,000\/month for BIR/);
  r = say(st, '15 and 30');
  assert.equal(st.state.settings.paydays, '15,30');
  r = say(st, 'rent 18000\ngroceries 12,000\nelectricity and internet 5000\ndining out 5000\nshopping 3000 @Lea\nnetflix 549');
  const e = Object.fromEntries(st.state.expenses.map(x => [x.name, x]));
  assert.equal(e.Rent.type, 'essential'); assert.equal(e.Groceries.monthly, 12000);
  assert.equal(e['Dining out'].type, 'lifestyle'); assert.equal(e.Shopping.owner, 'b'); assert.equal(e.Netflix.type, 'flexible');
  assert.match(r.content, /Added 6 items/);
  r = say(st, 'BDO savings 50000\nGCash 3000\nPag-IBIG MP2 20000\ncredit card 12000 owed');
  const a = Object.fromEntries(st.state.accounts.map(x => [x.name, x]));
  assert.equal(a['Credit card'].kind, 'debt'); assert.equal(a['Credit card'].rate, 0.36);
  assert.equal(a['Pag-IBIG MP2'].kind, 'mp2');
  assert.match(r.content, /Net worth \*\*₱61,000\*\*/);
  r = say(st, 'Japan trip 150000 by Dec 2027\nlaptop 60000 for Rico in 10 months');
  const g = Object.fromEntries(st.state.goals.map(x => [x.name, x]));
  assert.equal(g['Japan trip'].date, '2027-12'); assert.equal(g['Japan trip'].owner, 'joint');
  assert.equal(g.Laptop.owner, 'a'); assert.equal(g.Laptop.date, '2027-09');
  assert.match(r.content, /All set/);
  assert.match(r.content, /What would you like to do now/);
  assert.match(r.content, /Lea: run `\/iam`/);
  assert.ok(r.files && r.files[0].name === 'setup.png', 'summary chart attached');
  assert.equal(onboard.active(st), false);
  assert.ok(st.hasPlan());
});

test('skips, re-asks, and a single person', () => {
  const st = fresh();
  onboard.start(st, { userId: 'u1' });
  let r = say(st, 'hmm');
  assert.match(r.content, /Reply `just me` or `couple`/);
  say(st, 'just me');
  say(st, 'Rico');
  say(st, 'skip');
  r = say(st, 'ofw 80000');
  assert.equal(st.state.profile.residency, 'ofw');
  assert.match(r.content, /When do you get paid/, 'no partner question when single');
  say(st, 'last');
  assert.equal(st.state.settings.paydays, '31');
  r = say(st, 'rent eighteen');
  assert.match(r.content, /One per line/);
  say(st, 'skip'); say(st, 'skip');
  r = say(st, 'skip');
  assert.match(r.content, /All set/);
});

test('/start again asks before replacing, and keeps the spending log', () => {
  const st = fresh();
  onboard.start(st, { userId: 'u1' });
  for (const t of ['just me', 'Rico', '30', '50000', '30', 'rent 15000', 'skip', 'skip']) say(st, t);
  FP.addTransaction(st.state, { date: '2026-11-22', amount: 13, note: 'jeep' });
  let r = onboard.start(st, { userId: 'u1', restart: true });
  assert.match(r.content, /Type `yes`/);
  r = say(st, 'no');
  assert.equal(st.state.expenses.length, 1);
  onboard.start(st, { userId: 'u1', restart: true });
  r = say(st, 'yes');
  assert.match(r.content, /just for you, or for the two of you/);
  assert.equal(st.state.expenses.length, 0);
  assert.equal(st.state.transactions.length, 1, 'log kept');
});

test('word helpers', () => {
  assert.equal(onboard.classify('Condo rent'), 'essential');
  assert.equal(onboard.classify('Gym membership'), 'lifestyle');
  assert.equal(onboard.classify('Spotify'), 'flexible');
  assert.deepEqual(onboard.nameAmount('₱1,250 puregold'), { name: 'puregold', amount: 1250 });
  assert.equal(onboard.goalDate('car 300000 by 2028', '2026-11-23'), '2028-12');
  assert.equal(onboard.goalDate('trip in 2 years', '2026-11-23'), '2028-11');
});

test('a fresh setup has no allowance from the example: ₱30,000 takes home ₱26,542.50', () => {
  const { Store } = require('../lib/store');
  const ob = require('../lib/onboard');
  const os = require('os'), p = require('path');
  const s = new Store(p.join(os.tmpdir(), `ob-pay-${Date.now()}.json`));
  ob.start(s, {});
  let r;
  for (const a of ['couple', 'Nina and Lea', '31 and 29', '30000']) r = ob.answer(s, a, { userId: '1' });
  assert.match(r.content, /₱26,542\.50\/month/);
  assert.match(r.content, /tax ₱1,007\.50/);
});
