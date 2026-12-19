const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const remote = require('../lib/remote');
const { Store } = require('../lib/store');
const FP = require('../lib/engine');

// A tiny stand-in for Supabase's REST API: one table in memory.
function fakeSupabase({ down = false, status = null } = {}) {
  const rows = new Map();
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, ...opts });
    if (down) throw new Error('fetch failed');
    if (status) return { ok: false, status, text: async () => JSON.stringify({ message: status === 401 ? 'Invalid API key' : 'relation "public.surplus_store" does not exist' }) };
    const u = new URL(url);
    if (opts.method === 'GET') {
      const id = (u.searchParams.get('id') || '').replace('eq.', '');
      return { ok: true, status: 200, text: async () => JSON.stringify(rows.has(id) ? [rows.get(id)] : []) };
    }
    if (opts.method === 'POST') { for (const r of JSON.parse(opts.body)) rows.set(r.id, r); return { ok: true, status: 201, text: async () => '' }; }
    if (opts.method === 'DELETE') {
      const m = u.searchParams.get('and').match(/id\.lt\.(daily-[\d-]+)/);
      for (const id of [...rows.keys()]) if (id.startsWith('daily-') && id < m[1]) rows.delete(id);
      return { ok: true, status: 204, text: async () => '' };
    }
  };
  return { rows, calls, fetch };
}
const ENV = { SUPABASE_URL: 'https://abc.supabase.co/', SUPABASE_SECRET_KEY: 'sb_secret_x' };
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-remote-')), 'store.json');

test('data saved to Supabase comes back on a fresh server with no local file', async () => {
  const sb = fakeSupabase();
  // First server: log something.
  remote.configure(ENV, sb.fetch);
  let file = tmp();
  await remote.prefetch(file);
  let st = new Store(file);
  remote.attach(st, { delay: 0 });
  st.state.expenses = [{ id: 'e1', name: 'Rent', monthly: 18000, type: 'essential' }];
  FP.addTransaction(st.state, { amount: 13, note: 'jeep', date: '2026-11-20' });
  await remote.flush(st);
  assert.ok(sb.rows.has('main'));
  assert.ok([...sb.rows.keys()].some(k => k.startsWith('daily-')));
  assert.equal(sb.calls[0].headers.apikey, 'sb_secret_x');
  assert.ok(!sb.calls[0].headers.Authorization, 'new-style keys go only in apikey');
  // A redeploy: brand-new container, empty disk.
  remote.configure(ENV, sb.fetch);
  file = tmp();
  await remote.prefetch(file);
  st = new Store(file);
  assert.equal(st.state.transactions.length, 1);
  assert.equal(st.state.expenses[0].name, 'Rent');
});

test('Supabase unreachable on a fresh server: refuse to start blank', async () => {
  remote.configure(ENV, fakeSupabase({ down: true }).fetch);
  await assert.rejects(remote.prefetch(tmp(), { tries: 2, wait: 1 }), /Not starting with blank data/);
});

test('setup mistakes are explained (wrong key, missing table)', async () => {
  remote.configure(ENV, fakeSupabase({ status: 401 }).fetch);
  await assert.rejects(remote.prefetch(tmp(), { tries: 1, wait: 1 }), /secret \(service_role\) key/);
  remote.configure(ENV, fakeSupabase({ status: 404 }).fetch);
  await assert.rejects(remote.prefetch(tmp(), { tries: 1, wait: 1 }), /SQL Editor/);
});

test('without Supabase settings nothing changes', async () => {
  assert.equal(remote.configure({}), false);
  const file = tmp();
  assert.equal((await remote.prefetch(file)).on, false);
  assert.ok(!fs.existsSync(file));
});
