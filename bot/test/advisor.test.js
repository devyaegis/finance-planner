const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const { Market } = require('../lib/market');
const advisor = require('../lib/advisor');
const entry = require('../lib/entry');

const tmp = n => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-adv-')), n);
function store() {
  const st = new Store(tmp('s.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH'); s.transactions = []; s.goalTx = [];
  st.merge(s);
  return st;
}

// Stand-ins for Yahoo's chart data and Phisix, so tests never touch the network.
function fakeMarket() {
  const days = [];
  for (let i = 0; i < 520; i++) { const d = new Date(Date.parse('2024-11-01') + i * 86400000); if (d.getUTCDay() % 6) days.push(d); }
  const yahoo = (sym, drift) => {
    let p = 100;
    const ts = [], close = [];
    for (const [i, d] of days.entries()) { p *= 1 + drift + 0.01 * Math.sin(i * 1.3); ts.push(Math.floor(d.getTime() / 1000)); close.push(p); }
    return { chart: { result: [{ meta: { currency: 'USD', symbol: sym, longName: `${sym} Inc.`, instrumentType: sym === 'VOO' ? 'ETF' : 'EQUITY', gmtoffset: 0 }, timestamp: ts, indicators: { quote: [{ close }] } }] } };
  };
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const u = new URL(url);
    let body;
    if (u.hostname.includes('yahoo')) {
      const sym = decodeURIComponent(u.pathname.split('/').pop());
      body = sym === 'NOPE' ? { chart: { result: null, error: { description: 'No data found, symbol may be delisted' } } } : yahoo(sym, sym === 'VOO' ? 0.0005 : sym === '^GSPC' ? 0.0004 : 0.001);
    } else if (u.pathname === '/stocks.json') body = { stocks: [{ symbol: 'BDO', name: 'BDO Unibank, Inc.', price: { amount: 120 } }] };
    else {
      const m = u.pathname.match(/\/stocks\/([A-Z]+)(?:\.(\d{4}-\d{2}-\d{2}))?\.json/);
      if (!m || m[1] !== 'BDO') return { ok: false, status: 404, json: async () => ({ error: 'HTTP 404 Not Found' }) };
      const date = m[2] || '2026-11-24';
      const t = (Date.parse(date) - Date.parse('2024-11-01')) / 86400000;
      body = { stocks: [{ symbol: 'BDO', name: 'BDO Unibank, Inc.', price: { currency: 'PHP', amount: Math.round((120 + 10 * Math.sin(t / 30)) * 100) / 100 } }], as_of: `${date}T00:00:00+08:00` };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  return { market: new Market(tmp('market.json'), { fetchImpl, now: () => new Date('2026-11-24T06:00:00Z'), pause: 0 }), calls };
}

test('market: US symbols from Yahoo, PSE stocks from Phisix, cached after the first fetch', async () => {
  const { market, calls } = fakeMarket();
  const voo = await market.quote('voo');
  assert.equal(voo.source, 'yahoo');
  assert.equal(voo.kind, 'ETF');
  assert.ok(voo.analysis.enough && voo.score.total >= 0);
  assert.ok(Math.abs(voo.analysis.beta) > 0, 'compared with the S&P 500');
  const bdo = await market.quote('BDO');
  assert.equal(bdo.source, 'pse');
  assert.equal(bdo.analysis.perYear, 52, 'weekly history with the last month daily');
  assert.ok(bdo.points.length > 100);
  const n = calls.length;
  await market.quote('BDO');
  assert.equal(calls.length, n, 'served from the cache');
  await assert.rejects(market.quote('NOPE'), /No data found/);
  const fast = await market.quotesFast(['BDO', 'AAPL']);
  assert.ok(fast.BDO.analysis, 'cached symbols answer at once');
  assert.ok(fast.AAPL.loading || fast.AAPL.analysis, 'new ones load in the background');
});

test('/stock shows the numbers, a chart and a Watch button; /watch and /invest use the watchlist', async () => {
  const st = store();
  const { market } = fakeMarket();
  const q = await market.quote('AAPL');
  const m = advisor.stock(st.state, q);
  assert.match(m.embeds[0].title, /AAPL/);
  assert.match(m.embeds[0].description, /Score \d+\/100/);
  assert.match(m.embeds[0].footer.text, /not a recommendation/);
  assert.equal(m.files[0].name, 'stock.png');
  assert.equal(m.components[0].components[0].custom_id, 'watch:add:AAPL');
  assert.match(advisor.watchChange(st, 'add', 'aapl'), /Watching \*\*AAPL\*\*/);
  assert.ok(st.state.investments.watchlist.includes('AAPL'));
  assert.equal(advisor.stock(st.state, q).components.length, 0, 'no button once watched');
  st.state.investments.holdings = [{ id: 'h', symbol: 'VOO', shares: 2, cost: 90 }];
  const quotes = await market.quotes([...st.state.investments.watchlist, 'VOO']);
  const inv = advisor.invest(st.state, quotes, { USD: 58 });
  const f = Object.fromEntries(inv.embeds[0].fields.map(x => [x.name, x.value]));
  assert.match(f['🧭 Before you buy'], /credit card/i);
  assert.match(f['👀 Watchlist, by score'], /AAPL/);
  assert.match(f['💼 What you own'], /VOO/);
  assert.match(advisor.watchChange(st, 'remove', 'AAPL'), /Stopped/);
  assert.match(advisor.watchChange(st, 'add', 'drop table;'), /Give a symbol/);
});

test('/goalplan compares rules and can switch; /priority marks a goal as a need', () => {
  const st = store();
  const s = st.state;
  s.settings.goalBudgetMonthly = 15000;
  const m = advisor.goalPlan(s, '2026-11-24');
  const names = m.embeds[0].fields.map(x => x.name);
  assert.deepEqual(names.slice(0, 2), ['📅 By year', '⚖️ Rules compared']);
  assert.ok(names.includes('🛠️ To get everything on time'), 'too little money: fixes are suggested');
  assert.ok(m.components[0].components.every(b => b.custom_id.startsWith('gstrat:')));
  assert.match(advisor.setStrategy(st, 'smallest'), /Smallest first/);
  assert.equal(st.state.settings.goalStrategy, 'smallest');
  const laptop = s.goals.find(g => /laptop/i.test(g.name));
  assert.match(advisor.setImportance(st, laptop.id, 'need').content, /now \*\*Need\*\*/);
  assert.equal(laptop.importance, 'need');
});

test('balances check-in in Discord: grouped by owner, new accounts belong to their heading', () => {
  const st = store();
  const s = st.state;
  const [a, b] = FP.person(s).names;
  const tpl = entry.balancesTemplate(s);
  assert.match(tpl, new RegExp(`^# Shared\\n[\\s\\S]*# ${a}'s own\\n[\\s\\S]*# ${b}'s own`));
  const r = entry.applyModal('balances', { lines: `${tpl}\n${b} GCash: 3500`, month: '2026-11' }, st, { store: st, userId: 'u', channelId: 'c', now: new Date('2026-11-24T04:00:00Z'), who: 'a' });
  assert.match(r.reply.content, /Shared ₱[\d,]+ · .* ₱[\d,]+ · .* ₱[\d,]+/);
  assert.equal(s.accounts.find(x => x.name === `${b} GCash`).owner, 'b', 'typed under their heading');
  const snap = s.snapshots.find(x => x.date === '2026-11');
  assert.ok(snap.byOwner && snap.byOwner.b >= 3500);
});
