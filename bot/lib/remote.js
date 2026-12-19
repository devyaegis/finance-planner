// Optional: keep the household file in Supabase (free Postgres) as well as on disk,
// so it survives hosts with no persistent disk (Render's free plan wipes local files
// on every deploy and restart). Uses Supabase's REST API with plain fetch.
//
// Table (run once in Supabase → SQL Editor):
//   create table if not exists surplus_store (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
//   alter table surplus_store enable row level security;   -- no policies: only the secret key can read it
//
// Rows: 'main' is the live data; 'daily-YYYY-MM-DD' are daily backups (last 30).
const fs = require('fs');
const path = require('path');

const DAILY_KEEP = 30;
const state = { on: false, ok: false, loaded: false, lastSaved: null, error: null, table: null };
let cfg = null;
let timer = null;
let pending = null;
let lastDaily = null;

function configure(env = process.env, fetchImpl = globalThis.fetch) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  cfg = url && key ? { url, key, table: String(env.SUPABASE_TABLE || 'surplus_store'), fetch: fetchImpl } : null;
  Object.assign(state, { on: !!cfg, ok: false, loaded: false, error: null, table: cfg ? cfg.table : null });
  return !!cfg;
}

async function req(method, query, body, prefer) {
  const headers = { apikey: cfg.key, 'Content-Type': 'application/json' };
  if (/^eyJ/.test(cfg.key)) headers.Authorization = `Bearer ${cfg.key}`;   // legacy service_role JWT
  if (prefer) headers.Prefer = prefer;
  const res = await cfg.fetch(`${cfg.url}/rest/v1/${cfg.table}${query}`, { method, headers, body: body == null ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) {
    let why = text.slice(0, 300);
    try { const j = JSON.parse(text); why = j.message || j.hint || why; } catch (_) { /* plain text */ }
    if (/relation .* does not exist|Could not find the table/i.test(why)) why = `table "${cfg.table}" doesn't exist yet: run the SQL from docs/SUPABASE.md in Supabase's SQL Editor`;
    if (res.status === 401 || /invalid api key|JWT/i.test(why)) why = 'Supabase rejected the key: use the secret (service_role) key, not the publishable/anon one';
    const e = new Error(`Supabase ${res.status}: ${why}`); e.status = res.status; throw e;
  }
  return text ? JSON.parse(text) : null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

// Before the bot starts: put Supabase's copy in the data file, so the store loads it.
// If Supabase can't be reached and there's no local file, stop: starting blank would
// overwrite your real data on the first save.
async function prefetch(file, { tries = 5, wait = 2000 } = {}) {
  if (!cfg) return state;
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const rows = await req('GET', '?id=eq.main&select=data,updated_at');
      state.ok = true;
      if (rows && rows[0] && rows[0].data) {
        writeAtomic(file, JSON.stringify(rows[0].data));
        state.loaded = true;
        console.log(`Supabase: loaded your data (saved ${rows[0].updated_at})`);
      } else {
        console.log('Supabase: connected; no data there yet, it will be uploaded on the first save');
      }
      return state;
    } catch (e) {
      lastErr = e;
      if (e.status && e.status < 500 && e.status !== 429) break;   // a setup problem: retrying won't help
      await sleep(wait * (i + 1));
    }
  }
  state.error = lastErr.message;
  if (fs.existsSync(file)) {
    console.error(`${lastErr.message}. Using the local copy for now; it uploads once Supabase answers.`);
    return state;
  }
  throw new Error(`${lastErr.message}. Not starting with blank data: fix SUPABASE_URL / the key / the table and redeploy.`);
}

async function upload(data) {
  const now = new Date().toISOString();
  await req('POST', '', [{ id: 'main', data, updated_at: now }], 'resolution=merge-duplicates,return=minimal');
  const day = now.slice(0, 10);
  if (lastDaily !== day && data && data.state && ((data.state.expenses || []).length || (data.state.transactions || []).length)) {
    await req('POST', '', [{ id: `daily-${day}`, data, updated_at: now }], 'resolution=merge-duplicates,return=minimal');
    const cutoff = new Date(Date.now() - DAILY_KEEP * 86400000).toISOString().slice(0, 10);
    await req('DELETE', `?and=(id.gte.daily-,id.lt.daily-${cutoff})`, null, 'return=minimal');
    lastDaily = day;
  }
  Object.assign(state, { ok: true, lastSaved: now, error: null });
}

// Every store.save() also uploads (batched: at most one upload per 1.5 s).
function attach(store, { delay = 1500 } = {}) {
  if (!cfg) return;
  const save = store.save.bind(store);
  store.save = function () {
    save();
    clearTimeout(timer);
    timer = setTimeout(() => { flush(store).catch(() => {}); }, delay);
  };
  // Supabase was empty or unreachable at start: upload what we have.
  if (!state.loaded) store.save();
}

async function flush(store) {
  if (!cfg) return;
  clearTimeout(timer);
  if (pending) await pending.catch(() => {});
  pending = upload(JSON.parse(JSON.stringify(store.data)))
    .catch(e => { Object.assign(state, { ok: false, error: e.message }); console.error('Supabase save failed:', e.message); timer = setTimeout(() => flush(store).catch(() => {}), 30000); throw e; });
  try { await pending; } finally { pending = null; }
}

module.exports = { configure, prefetch, attach, flush, state, req };
