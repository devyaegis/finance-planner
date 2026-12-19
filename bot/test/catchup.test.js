const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const { missedMessages } = require('../lib/catchup');
const chatlog = require('../lib/chatlog');

// A stand-in for a Discord channel's message history (newest first, like Discord).
function channel(msgs) {
  return {
    messages: {
      async fetch({ after, limit }) {
        const list = msgs.filter(m => BigInt(m.id) > BigInt(after)).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)).slice(0, limit).reverse();
        return { size: list.length, values: () => list.values() };
      }
    }
  };
}
const NOW = Date.parse('2026-11-24T04:00:00Z');
const msg = (id, { bot = false, daysAgo = 1, content = 'jeep 13' } = {}) => ({ id: String(id), author: { bot }, createdTimestamp: NOW - daysAgo * 86400000, content });

test('messages sent while the bot was off come back oldest first, across pages', async () => {
  const msgs = [];
  for (let i = 1; i <= 230; i++) msgs.push(msg(1000 + i, { daysAgo: (230 - i) / 10 }));
  msgs.push(msg(2000, { bot: true }));
  const r = await missedMessages(channel(msgs), '1000', { now: NOW });
  assert.equal(r.todo.length, 230, 'all three pages read');
  assert.equal(r.todo[0].id, '1001');
  assert.equal(r.todo[229].id, '1230');
  assert.ok(!r.todo.some(m => m.author.bot), 'the bot\'s own messages are skipped');
  assert.equal(r.newest, '2000');
});

test('only after the last message handled, and not older than 30 days', async () => {
  const msgs = [msg(10, { daysAgo: 40 }), msg(11, { daysAgo: 31 }), msg(12, { daysAgo: 2 }), msg(13, { daysAgo: 1 })];
  const r = await missedMessages(channel(msgs), '10', { now: NOW });
  assert.deepEqual(r.todo.map(m => m.id), ['12', '13']);
  assert.deepEqual((await missedMessages(channel(msgs), '13', { now: NOW })).todo, []);
});

test('an entry typed while the bot was off is dated the day it was sent', () => {
  const st = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-cu-')), 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH'); s.transactions = []; st.merge(s);
  const sent = new Date('2026-11-21T03:00:00Z');   // Saturday 11:00 in Manila
  const day = FP.localParts(sent, 'Asia/Manila').date;
  const { entries } = chatlog.parseChat('jeep 13\ngrab 250 yesterday', st, { by: 'a', today: day });
  chatlog.logChat(st, entries, { store: st, userId: 'u', channelId: 'c', now: sent });
  const dates = st.state.transactions.map(t => t.date).sort();
  assert.deepEqual(dates, ['2026-11-20', '2026-11-21']);
});
