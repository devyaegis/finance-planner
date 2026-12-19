const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const { parseChat, logChat, undoMany, looksLikeEntry } = require('../lib/chatlog');

const NOON = new Date('2026-11-21T04:00:00Z');
function store() {
  const st = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-')), 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH'); s.transactions = [];
  st.merge(s);
  return st;
}
const opts = { by: 'a', today: '2026-11-21', botId: '999' };
const item = (st, id) => (st.state.expenses.find(e => e.id === id) || {}).name;

test('"jeep 13" and friends become entries', () => {
  const st = store();
  let r = parseChat('jeep 13', st, opts);
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].amount, 13); assert.equal(r.entries[0].note, 'jeep');
  assert.match(item(st, r.entries[0].expenseId), /transport/i);
  r = parseChat('13 jeep', st, opts);
  assert.equal(r.entries[0].amount, 13);
  r = parseChat('₱1,250 puregold', st, opts);
  assert.equal(r.entries[0].amount, 1250); assert.match(item(st, r.entries[0].expenseId), /Groceries/);
  r = parseChat('jollibee 189 @Sam yesterday', st, opts);
  assert.equal(r.entries[0].by, 'b'); assert.equal(r.entries[0].date, '2026-11-20');
  r = parseChat('jeep 13\nlunch 120\nload 50', st, opts);
  assert.equal(r.entries.length, 3);
  assert.match(item(st, r.entries[1].expenseId), /dining/i);
  assert.match(item(st, r.entries[2].expenseId), /electricity|internet|utilit/i);
  r = parseChat('<@999> grab 180', st, opts);
  assert.equal(r.entries[0].amount, 180);
});

test('normal chat is left alone', () => {
  const st = store();
  for (const t of ['hi love', 'meet at 3pm', 'see you at 7:30', 'how much was the jeep?', 'I paid it already', 'we have 2 kids',
    'https://example.com/item 500', '/budget', 'the meeting moved to room 12 on the second floor of the building']) {
    assert.equal(parseChat(t, st, opts).entries.length, 0, t);
  }
  assert.equal(parseChat('ok\nthanks\njeep 13\nsee you', st, opts).entries.length, 0, 'mostly chat');
  assert.ok(looksLikeEntry('tricycle 40'));
  assert.ok(!looksLikeEntry('13'));
});

test('logging replies compactly with what is left and an Undo for all', () => {
  const st = store();
  const { entries } = parseChat('jeep 13\npuregold 1250', st, opts);
  const r = logChat(st, entries, { store: st, userId: 'u1', channelId: 'c', now: NOON });
  assert.equal(st.state.transactions.length, 2);
  assert.match(r.reply.content, /✅ ₱13\.00 jeep → \*\*Alex: transport\*\* · ₱3,987 left/);
  assert.match(r.reply.content, /✅ ₱1,250\.00 puregold → \*\*Groceries and market\*\*/);
  const btn = r.reply.components[0].components[0];
  assert.equal(btn.label, 'Undo all');
  assert.ok(btn.custom_id.length <= 100);
  assert.equal(undoMany(st, btn.custom_id.slice(9).split(',')), 2);
  assert.equal(st.state.transactions.length, 0);
});
