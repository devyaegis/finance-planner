const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const { handlers, autocomplete, DEFINITIONS, alertsForNewEntries } = require('../lib/commands');
const { due } = require('../lib/schedule');
const { createServer } = require('../lib/server');
const { parseJsonLoose } = require('../lib/receipt');
const msg = require('../lib/messages');

const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-')), 'store.json');
// 15 Nov 2026, 12:00 in Singapore
const NOON = new Date('2026-11-15T04:00:00Z');

function storeWithPlan() {
  const store = new Store(tmp(), { timezone: 'Asia/Manila', appKey: 'secret-key' });
  const s = FP.coupleFor('PH');
  s.transactions = [];
  store.merge(s);
  return store;
}
const ctx = (store, extra = {}) => Object.assign({ store, userId: 'u1', channelId: 'c1', now: NOON, publicUrl: 'https://surplus.example' }, extra);
const item = (store, re) => store.state.expenses.find(e => re.test(e.name));

test('commands are valid Discord definitions', () => {
  const names = new Set();
  for (const d of DEFINITIONS) {
    assert.match(d.name, /^[a-z0-9_-]{1,32}$/);
    assert.ok(d.description.length >= 1 && d.description.length <= 100, `${d.name} description length`);
    assert.ok(!names.has(d.name)); names.add(d.name);
    for (const o of d.options || []) {
      assert.match(o.name, /^[a-z0-9_-]{1,32}$/);
      assert.ok(o.description.length <= 100, `${d.name}.${o.name} description length`);
    }
    const opts = d.options || [];
    const firstOptional = opts.findIndex(o => !o.required);
    if (firstOptional >= 0) assert.ok(opts.slice(firstOptional).every(o => !o.required), `${d.name}: required options must come first`);
  }
});

test('/spent logs an entry, replies with what is left, offers undo', async () => {
  const store = storeWithPlan();
  const g = item(store, /^Groceries/);
  const r = await handlers.spent({ amount: 84.2, item: g.id }, ctx(store));
  assert.match(r.reply.content, /Logged \*\*₱84\.20\*\* to \*\*Groceries and market\*\*/);
  assert.match(r.reply.content, /left of ₱12,000/);
  assert.equal(r.reply.components[0].components[0].custom_id, `undo:${r.tx.id}`);
  assert.equal(store.state.transactions.length, 1);
  assert.equal(store.state.transactions[0].source, 'discord');
  // persisted
  const again = new Store(store.file);
  assert.equal(again.state.transactions.length, 1);
});

test('/spent alerts the channel at 80% and 100% once each, not for bills paid in full', async () => {
  const store = storeWithPlan();
  const g = item(store, /^Groceries/);   // target 12,000
  let r = await handlers.spent({ amount: 10500, item: g.id }, ctx(store));
  assert.equal(r.broadcast.length, 1);
  assert.match(r.broadcast[0].embeds[0].title, /Groceries and market is at 88%/);
  r = await handlers.spent({ amount: 100, item: g.id }, ctx(store));
  assert.equal(r.broadcast.length, 0);
  r = await handlers.spent({ amount: 2000, item: g.id }, ctx(store));
  assert.match(r.broadcast[0].embeds[0].title, /over target/);
  const rent = item(store, /Condo rent/);
  r = await handlers.spent({ amount: rent.monthly, item: rent.id }, ctx(store));
  assert.equal(r.broadcast.length, 0);
});

test('/log parses plain words, /iam and "who" pick the partner', async () => {
  const store = storeWithPlan();
  await handlers.iam({ person: 'b' }, ctx(store));
  let r = await handlers.log({ text: 'puregold 42.50 yesterday' }, ctx(store));
  const t = store.state.transactions[0];
  assert.equal(t.amount, 42.5); assert.equal(t.by, 'b'); assert.equal(t.date, '2026-11-14');
  assert.match(r.reply.content, /for Sam on 2026-11-14/);
  r = await handlers.spent({ amount: 20, who: 'partner', note: 'grab home' }, ctx(store));
  assert.equal(store.state.transactions[1].by, 'a');
  assert.ok(/transport/i.test(msg.itemName(store.state, store.state.transactions[1].expenseId)));
  r = await handlers.log({ text: 'no amount here' }, ctx(store));
  assert.ok(r.reply.ephemeral);
});

test('/undo and the Undo button remove entries', async () => {
  const store = storeWithPlan();
  const r1 = await handlers.spent({ amount: 5 }, ctx(store));
  await handlers.spent({ amount: 6 }, ctx(store));
  await handlers.undo({}, ctx(store));
  assert.deepEqual(store.state.transactions.map(t => t.amount), [5]);
  await handlers.undoButton(r1.tx.id, ctx(store));
  assert.equal(store.state.transactions.length, 0);
  assert.ok(store.state.deletedTx.includes(r1.tx.id));
});

test('/receipt uses the reader and files the entry', async () => {
  const store = storeWithPlan();
  const g = item(store, /^Groceries/);
  const r = await handlers.receipt({ photo: { url: 'x', contentType: 'image/jpeg', size: 1000 } }, ctx(store, {
    fetchAttachment: async () => Buffer.from('img'),
    readReceipt: async ({ prompt, mediaType }) => {
      assert.match(prompt, /JSON/); assert.equal(mediaType, 'image/jpeg');
      return { merchant: 'Puregold', total: 91.15, date: '2026-11-14', expenseId: g.id };
    }
  }));
  assert.match(r.reply.content, /Puregold/);
  const t = store.state.transactions[0];
  assert.equal(t.amount, 91.15); assert.equal(t.expenseId, g.id); assert.equal(t.source, 'receipt'); assert.equal(t.date, '2026-11-14');
  const bad = await handlers.receipt({ photo: { url: 'x', contentType: 'image/png', size: 10 } }, ctx(store, {
    fetchAttachment: async () => Buffer.from('img'),
    readReceipt: async () => { throw Object.assign(new Error('Receipt reading needs ANTHROPIC_API_KEY on the bot.'), { code: 'no_key' }); }
  }));
  assert.ok(bad.reply.ephemeral); assert.match(bad.reply.content, /ANTHROPIC_API_KEY/);
});

test('/sync loads an app file and /export returns one', async () => {
  const store = new Store(tmp(), { appKey: 'k' });
  assert.equal(store.hasPlan(), false);
  const appState = FP.coupleFor('PH');
  const r = await handlers.sync({ file: { url: 'x' } }, ctx(store, { fetchAttachment: async () => Buffer.from(JSON.stringify(appState)) }));
  assert.match(r.reply.content, /budget items/);
  assert.equal(store.state.profile.jurisdiction, 'PH');
  const bad = await handlers.sync({ file: { url: 'x' } }, ctx(store, { fetchAttachment: async () => Buffer.from('{"nope":1}') }));
  assert.ok(bad.reply.ephemeral);
  const ex = await handlers.export({}, ctx(store));
  const back = JSON.parse(ex.reply.files[0].data.toString());
  assert.equal(back.transactions.length, appState.transactions.length);
});

test('/setup, /link, /budget, /plan', async () => {
  const store = storeWithPlan();
  const r = await handlers.setup({ timezone: 'Asia/Manila', nudge_hour: 22, payday1: 25, payday2: 10 }, ctx(store));
  assert.equal(store.meta.channelId, 'c1'); assert.equal(store.meta.nudgeHour, 22); assert.equal(store.state.settings.paydays, '10,25');
  assert.match(r.reply.content, /Paydays \(10th and 25th\)/);
  assert.match(r.reply.content, /22:00 daily/);
  const bad = await handlers.setup({ timezone: 'Mars/Olympus' }, ctx(store));
  assert.ok(bad.reply.ephemeral);
  const l = await handlers.link({}, ctx(store));
  assert.ok(l.reply.ephemeral); assert.match(l.reply.content, /https:\/\/surplus\.example\/\?key=secret-key#spend/);
  const b = await handlers.budget({}, ctx(store));
  assert.match(b.reply.embeds[0].title, /November spending/);
  const p = await handlers.plan({}, ctx(store));
  assert.match(p.reply.embeds[0].description, /Joint account each month/);
});

test('autocomplete suggests items, names and time zones', () => {
  const store = storeWithPlan();
  assert.ok(autocomplete('spent', 'item', 'groc', store).some(x => /Groceries/.test(x.name)));
  assert.ok(autocomplete('spent', 'item', 'puregold', store).some(x => /Groceries/.test(x.name)));
  assert.deepEqual(autocomplete('iam', 'person', '', store).map(x => x.name), ['Alex', 'Sam']);
  assert.ok(autocomplete('setup', 'timezone', 'manila', store)[0].value === 'Asia/Manila');
  assert.ok(autocomplete('spent', 'item', '', store).length <= 25);
});

test('schedule: nudge only when nothing logged, each notification once', () => {
  const store = storeWithPlan();
  const m = Object.assign({}, store.meta, { channelId: 'c', sent: {} });
  const at = iso => new Date(iso);
  // 21:30 Singapore on Sunday 15 Nov 2026 (13:30Z)
  let d = due(store.state, m, at('2026-11-15T13:30:00Z'));
  assert.ok(d.some(x => x.kind === 'nudge'));
  assert.ok(d.some(x => x.kind === 'weekly'), 'Sunday 19:00+ weekly');
  for (const x of d) m.sent[x.key] = 'now';
  assert.equal(due(store.state, m, at('2026-11-15T13:45:00Z')).length, 0);
  // logged today -> no nudge the next day
  FP.addTransaction(store.state, { date: '2026-11-16', amount: 5 });
  assert.ok(!due(store.state, m, at('2026-11-16T13:30:00Z')).some(x => x.kind === 'nudge'));
  // paydays on the 15th and the 30th (example), month end on the 30th, deadline 30 days before 31 Dec
  assert.ok(due(store.state, m, at('2026-12-15T02:00:00Z')).some(x => x.key === 'payday:2026-12:15'));
  assert.ok(due(store.state, m, at('2027-02-28T02:00:00Z')).some(x => x.key === 'payday:2027-02:30'), '30th means the last day in February');
  store.state.settings.paydays = '1';
  assert.ok(due(store.state, m, at('2026-12-01T02:00:00Z')).some(x => x.kind === 'payday'));
  assert.ok(due(store.state, m, at('2026-11-30T12:30:00Z')).some(x => x.kind === 'monthend'));
  assert.ok(due(store.state, m, at('2026-12-01T03:00:00Z')).some(x => x.key === 'deadline:2026:30'));
  // before the hour: nothing scheduled except possibly nothing
  assert.deepEqual(due(store.state, m, at('2026-11-17T01:00:00Z')).map(x => x.kind), ['daily'], '09:00: only the morning update');
});

test('messages read sensibly', () => {
  const store = storeWithPlan();
  const pay = msg.payday(store.state, '2026-12-01');
  assert.match(pay.embeds[0].description, /Move to the joint account/);
  const half = msg.payday(store.state, '2026-12-15', { index: 0, count: 2, day: 15 });
  assert.match(half.embeds[0].title, /Payday \(15th\)/);
  assert.match(half.embeds[0].description, /Payday 1 of 2/);
  assert.match(half.embeds[0].description, /Freelance tax set-aside[\s\S]*Sam: ₱1,000/);   // ₱2,000/month ÷ 2 paydays
  assert.match(pay.embeds[0].description, /PERA \(Alex\)/);
  assert.match(msg.nudge(store.state, '2026-11-15', '<@1>').content, /^<@1> Nothing logged today/);
  assert.match(msg.monthEnd(store.state, '2026-11-30').embeds[0].description, /under\*\* the plan/);
  const end = msg.monthEnd(store.state, '2026-11-30');
  assert.equal(end.files && end.files[0].name, 'summary.png', 'month-end comes with the summary sheet');
  assert.equal(msg.bar(0.5),'▰▰▰▰▰▱▱▱▱▱');
});

test('entries synced from the app trigger alerts once', () => {
  const store = storeWithPlan();
  const g = item(store, /^Groceries/);
  const incoming = JSON.parse(JSON.stringify(store.state));
  incoming.transactions.push({ id: 'p1', date: '2026-11-15', amount: 10000, expenseId: g.id, by: 'b' });
  store.merge(incoming);
  const a = alertsForNewEntries(store, incoming, NOON);
  assert.equal(a.length, 1);
  assert.equal(alertsForNewEntries(store, incoming, NOON).length, 0);
});

test('/goal adds money, announces milestones, /goals lists progress', async () => {
  const store = storeWithPlan();
  const g = store.state.goals[0];   // Japan trip: 150,000, 60,000 saved
  assert.deepEqual(autocomplete('goal', 'goal', 'jap', store).map(x => x.value), [g.id]);
  let r = await handlers.goal({ goal: g.id, amount: 20000 }, ctx(store));
  assert.match(r.reply.content, /Added \*\*₱20,000\.00\*\* to \*\*Japan trip\*\*/);
  assert.equal(r.broadcast.length, 1);
  assert.match(r.broadcast[0].embeds[0].title, /50% there/);
  assert.equal(r.reply.components[0].components[0].custom_id.slice(0, 9), 'undogoal:');
  r = await handlers.goal({ goal: 'japan', amount: 70000 }, ctx(store));
  assert.match(r.broadcast[0].embeds[0].title, /goal reached/);
  const list = await handlers.goals({}, ctx(store));
  assert.match(list.reply.embeds[0].description, /Japan trip/);
  assert.match(list.reply.embeds[0].description, /reached/);
  const missing = await handlers.goal({ goal: 'yacht', amount: 5 }, ctx(store));
  assert.ok(missing.reply.ephemeral);
  const id = store.state.goalTx[0].id;
  await handlers.undoGoalButton(id, ctx(store));
  assert.ok(!store.state.goalTx.some(t => t.id === id));
});

test('money added to a goal in the app is announced once; old history is not', () => {
  const store = storeWithPlan();
  const g = store.state.goals[1];   // Wedding: 500,000, 200,000 saved
  const incoming = JSON.parse(JSON.stringify(store.state));
  incoming.goalTx.push({ id: 'old', goalId: g.id, amount: 100, date: '2026-01-01' });
  incoming.goalTx.push({ id: 'new', goalId: g.id, amount: 60000, date: '2026-11-15' });
  store.merge(incoming);
  const a = alertsForNewEntries(store, incoming, NOON);
  assert.equal(a.length, 1);
  assert.match(a[0].embeds[0].title, /Wedding is 50% there/);
  assert.equal(alertsForNewEntries(store, incoming, NOON).length, 0);
});

test('payday includes goal transfers', () => {
  const store = storeWithPlan();
  assert.match(msg.payday(store.state, '2026-12-01').embeds[0].description, /Savings goals[\s\S]*Japan trip/);
});

test('only the household can use the bot', () => {
  const store = storeWithPlan();
  const env = { DISCORD_GUILD_ID: 'g1' };
  const ask = (userId, command, guildId = 'g1') => require('../lib/commands').authorize(store, { userId, guildId, command }, env);
  assert.match(ask('u1', 'budget'), /Run `\/iam` first/);
  assert.equal(ask('u1', 'iam'), null);            // first claim
  store.meta.people.u1 = 'a';
  assert.equal(ask('u1', 'export'), null);
  assert.equal(ask('u2', 'iam'), null);            // second partner claims
  store.meta.people.u2 = 'b';
  assert.match(ask('u3', 'iam'), /private/);       // nobody else
  assert.match(ask('u3', 'export'), /private/);
  assert.match(ask('u3', 'link'), /private/);
  assert.match(ask('u1', 'budget', 'other-server'), /own server/);
  assert.match(ask('u1', 'budget', null), /own server|direct messages/);
  // ALLOWED_USERS pins access to named accounts
  const pinned = { ALLOWED_USERS: 'u9, u8' };
  const fresh = new Store(tmp(), { appKey: 'k' });
  const auth = require('../lib/commands').authorize;
  assert.equal(auth(fresh, { userId: 'u9', guildId: 'g', command: 'budget' }, pinned), null);
  assert.match(auth(fresh, { userId: 'u1', guildId: 'g', command: 'iam' }, pinned), /private/);
  assert.ok(DEFINITIONS.every(d => d.dm_permission === false));
});

test('a partner slot cannot be taken over by another account', async () => {
  const store = storeWithPlan();
  await handlers.iam({ person: 'a' }, ctx(store, { userId: 'u1' }));
  const r = await handlers.iam({ person: 'a' }, ctx(store, { userId: 'u2' }));
  assert.ok(r.reply.ephemeral); assert.match(r.reply.content, /already linked/);
  assert.equal(store.meta.people.u1, 'a'); assert.equal(store.meta.people.u2, undefined);
});

test('/paydays: any one or two days, shared with the website', async () => {
  const store = storeWithPlan();
  let r = await handlers.paydays({ first: 7, second: 22 }, ctx(store));
  assert.equal(store.state.settings.paydays, '7,22');
  assert.match(r.reply.content, /\*\*7th and 22nd\*\*/);
  r = await handlers.paydays({ first: 31 }, ctx(store));
  assert.equal(store.state.settings.paydays, '31');
  assert.match(r.reply.content, /last day.*once a month/);
  r = await handlers.paydays({ first: 28, second: 0 }, ctx(store));
  assert.equal(store.state.settings.paydays, '28');
  const m = Object.assign({}, store.meta, { channelId: 'c', sent: {} });
  store.state.settings.paydays = '31';
  assert.ok(due(store.state, m, new Date('2027-02-28T02:00:00Z')).some(x => x.key === 'payday:2027-02:31'), '31 = last day of February');
  assert.ok(DEFINITIONS.find(d => d.name === 'paydays').options[0].required);
});

test('receipt JSON is parsed even when wrapped', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"total": 5}\n```'), { total: 5 });
  assert.deepEqual(parseJsonLoose('Here you go: {"total": 7.5} done'), { total: 7.5 });
});

test('server: serves the app, guards the API, merges logs, never exposes data', async () => {
  const store = storeWithPlan();
  const server = createServer(store);
  await new Promise(r => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // locked until signed in
    let r = await fetch(`${base}/`);
    assert.equal(r.status, 401); assert.match(await r.text(), /This Surplus is private/);
    assert.equal((await fetch(`${base}/js/spend.js`)).status, 401);
    assert.equal((await fetch(`${base}/?key=wrong`, { redirect: 'manual' })).status, 401);
    // the personal link trades the key for an HttpOnly cookie and redirects without it
    r = await fetch(`${base}/?key=secret-key`, { redirect: 'manual' });
    assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/');
    const setCookie = r.headers.get('set-cookie');
    assert.match(setCookie, /surplus_session=secret-key; Path=\/; HttpOnly; SameSite=Strict/);
    const cookie = { Cookie: setCookie.split(';')[0] };
    r = await fetch(`${base}/`, { headers: cookie });
    assert.equal(r.status, 200); assert.match(await r.text(), /<title>Surplus Planner<\/title>/);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal((await fetch(`${base}/js/spend.js`, { headers: cookie })).status, 200);
    const font = await fetch(`${base}/fonts/fraunces-normal-latin.woff2`, { headers: cookie });   // fonts ship with the app
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal((await fetch(`${base}/fonts/fraunces-normal-latin.woff2`)).status, 401, 'locked like the rest of the app');
    assert.equal((await fetch(`${base}/api/state`, { headers: cookie })).status, 200);
    r = await fetch(`${base}/logout`, { redirect: 'manual', headers: cookie });
    assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
    for (const p of ['/bot/data/store.json', '/bot/index.js', '/../package.json', '/bot/.env', '/js/../bot/lib/store.js']) {
      assert.equal((await fetch(`${base}${p}`)).status, 404, p);
    }
    assert.equal((await fetch(`${base}/api/state`)).status, 401);
    assert.equal((await fetch(`${base}/api/state`, { headers: { Authorization: 'Bearer nope' } })).status, 401);
    const auth = { Authorization: 'Bearer secret-key', 'Content-Type': 'application/json' };
    r = await fetch(`${base}/api/state`, { headers: auth });
    const remote = await r.json();
    assert.equal(remote.profile.jurisdiction, 'PH');
    const phone = JSON.parse(JSON.stringify(remote));
    phone.transactions.push({ id: 'phone1', date: '2026-11-15', amount: 9.9, by: 'a' });
    phone.updatedAt = new Date(Date.now() + 1000).toISOString();
    await handlers.spent({ amount: 3 }, ctx(store));   // the bot logs one meanwhile
    r = await fetch(`${base}/api/state`, { method: 'PUT', headers: auth, body: JSON.stringify(phone) });
    const merged = await r.json();
    assert.ok(merged.transactions.some(t => t.id === 'phone1'));
    assert.ok(merged.transactions.some(t => t.amount === 3), 'bot entry survives the phone push');
    assert.equal((await fetch(`${base}/api/receipt`, { method: 'POST', headers: auth, body: '{}' })).status, 501);
  } finally {
    server.close();
  }
});

test('daily update: spending, goal check, saving for, coming up', () => {
  const store = storeWithPlan();
  const s = store.state;
  const g = s.expenses.find(e => /Groceries/.test(e.name));
  FP.addTransaction(s, { date: '2026-11-22', amount: 1621, expenseId: g.id, note: 'Puregold', by: 'b' });
  FP.addTransaction(s, { date: '2026-11-22', amount: 13, expenseId: null, note: 'jeep', by: 'a' });
  FP.addToGoal(s, s.goals[0].id, 5000, { date: '2026-11-10' });
  const d = msg.daily(s, '2026-11-23').embeds[0];
  assert.match(d.title, /Daily update · Mon, 23 Nov|Daily update · Mon 23 Nov/);
  const f = Object.fromEntries(d.fields.map(x => [x.name, x.value]));
  assert.match(f['💸 Spending'], /Yesterday: \*\*₱1,634\*\* across 2 entries: ₱1,621 Puregold \(Sam\), ₱13 jeep \(Alex\)/);
  assert.match(f['💸 Spending'], /This month:/);
  assert.match(f['🎯 Goal check'], /\*\*Shared\*\*[\s\S]*Japan trip[\s\S]*this month ₱5,000 of/);
  assert.match(f['🎯 Goal check'], /\*\*Alex's\*\*[\s\S]*New laptop/);
  assert.match(f['🎯 Goal check'], /\*\*Sam's\*\*[\s\S]*Camera/);
  assert.match(f['🌟 Saving for'], /\*\*Japan trip\*\* \(together\): \d+ months? to go/);
  assert.match(f['🌟 Saving for'], /Camera\*\* \(Sam\)/);
  assert.match(f['⏰ Coming up'], /Payday in \*\*7 days\*\* \(2026-11-30\): joint account Alex/);
  assert.ok(d.fields.every(x => x.value.length <= 1024));
});

test('summary sheet: this month so far, last month, month end', async () => {
  const sheet = require('../lib/sheet');
  const store = storeWithPlan();
  const s = store.state;
  const g = s.expenses.find(e => /Groceries/.test(e.name));
  const subs = s.expenses.find(e => /Subscriptions/.test(e.name));
  FP.addTransaction(s, { date: '2026-11-03', amount: 2000, expenseId: g.id, note: 'Puregold', by: 'b' });
  FP.addTransaction(s, { date: '2026-11-05', amount: 5000, expenseId: subs.id, note: 'apps', by: 'a' });
  FP.addToGoal(s, s.goals[0].id, 5000, { date: '2026-11-10' });

  const now = sheet.facts(s, '2026-11-20');
  assert.equal(now.final, false);
  assert.equal(now.sm.spent, 7000);
  assert.equal(now.goalsIn, 5000);
  assert.equal(now.top[0].name, subs.name, 'biggest item first');
  assert.ok(now.over.some(x => x.id === subs.id));
  assert.ok(sheet.facts(s, '2026-11-30').final, 'the last day is the month end');
  assert.ok(sheet.facts(s, '2026-12-02', { month: '2026-11' }).final, 'a past month is final');

  const out = sheet.svg(s, '2026-11-20').svg;
  assert.match(out, /CURRENT UPDATE · AS OF 20 NOV/);
  assert.match(out, /WHERE IT WENT/);
  assert.match(out, /font-family="Montserrat"/);
  assert.match(sheet.svg(s, '2026-11-30').svg, /MONTH-END REPORT/);

  const r = await handlers.summary({}, ctx(store, { now: new Date('2026-11-20T04:00:00Z') }));
  assert.match(r.reply.embeds[0].title, /November 2026 · so far/);
  assert.equal(r.reply.files[0].name, 'summary.png');
  assert.ok(r.reply.files[0].data.length > 1000, 'a real PNG');
  const last = await handlers.summary({ month: 'last' }, ctx(store, { now: new Date('2026-12-02T04:00:00Z') }));
  assert.match(last.reply.embeds[0].title, /November 2026 · summary/);
  assert.match(last.reply.embeds[0].description, /under|over/);
  assert.ok(DEFINITIONS.some(d => d.name === 'summary'));
});

test('daily update is scheduled each morning, once, and can be turned off', async () => {
  const store = storeWithPlan();
  const m = Object.assign({}, store.meta, { channelId: 'c', sent: {} });
  const at = iso => new Date(iso);
  assert.ok(!due(store.state, m, at('2026-11-23T23:30:00Z')).some(x => x.kind === 'daily' && x.key === 'daily:2026-11-24'), '07:30 Manila: not yet');
  const d = due(store.state, m, at('2026-11-24T00:05:00Z'));   // 08:05 Manila
  assert.ok(d.some(x => x.key === 'daily:2026-11-24'));
  m.sent['daily:2026-11-24'] = 'x';
  assert.ok(!due(store.state, m, at('2026-11-24T02:00:00Z')).some(x => x.kind === 'daily'));
  await handlers.setup({ daily: false, daily_hour: 7 }, ctx(store));
  assert.equal(store.meta.dailyOn, false); assert.equal(store.meta.dailyHour, 7);
  assert.ok(!due(store.state, Object.assign({}, store.meta, { sent: {} }), at('2026-11-25T03:00:00Z')).some(x => x.kind === 'daily'));
  const t = await handlers.today({}, ctx(store));
  assert.match(t.reply.embeds[0].title, /Daily update/);
});

test('personal goals are funded from their owner, shown grouped in /goals', async () => {
  const store = storeWithPlan();
  const w = FP.whoPays(store.state, FP.buildPlan(store.state));
  assert.ok(w.members[0].ownGoals > 0 && w.members[1].ownGoals > 0, 'Alex laptop, Sam camera');
  near(w.members[0].left + w.members[1].left, FP.buildPlan(store.state).buffer, 2);
  const list = await handlers.goals({}, ctx(store));
  assert.match(list.reply.embeds[0].description, /\*\*Shared\*\*[\s\S]*\*\*Alex's\*\*[\s\S]*New laptop[\s\S]*\*\*Sam's\*\*[\s\S]*Camera/);
});
