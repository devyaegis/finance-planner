/*
 * Sync with the Surplus Discord bot's server, when the bot hosts this app.
 *
 * Off unless the page is served by the bot. The server only serves it to devices
 * that opened the private link (https://your-bot/?key=...), which sets an
 * HttpOnly sign-in cookie; the key never reaches page scripts or browser storage.
 * Logs merge both ways, so entries made with /spent in Discord and on this
 * page end up in one list, on every partner's phone.
 */
(function (FP) {
  'use strict';

  const KEY_STORE = 'surplus-sync-key';
  const state = FP.syncState = { on: false, last: null, error: null };
  let key = null;
  let getState = null;
  let apply = null;
  let pushTimer = null;
  let lastSeen = null;

  // Signed in by an HttpOnly cookie the page can't read; a stored key from older versions still works once.
  const headers = () => Object.assign({ 'Content-Type': 'application/json' }, key ? { Authorization: `Bearer ${key}` } : {});

  async function request(method, path, body) {
    const r = await fetch(path, { method, headers: headers(), cache: 'no-store', credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  function adopt(remote) {
    if (!remote || !remote.profile) return;
    const local = getState();
    // Example data on a fresh device never overwrites the household's real data.
    const merged = local && !local.isExample ? FP.mergeStates(local, remote) : remote;
    lastSeen = merged.updatedAt;
    state.last = Date.now();
    apply(merged);
    return merged !== remote;   // true when this device had something the bot didn't
  }

  async function refreshStatus() {
    try { state.bot = await request('GET', 'api/status'); } catch (e) { /* older bot: no status */ }
  }

  async function poll() {
    refreshStatus();
    try {
      const remote = await request('GET', 'api/state');
      state.error = null;
      if (remote && remote.updatedAt && remote.updatedAt !== lastSeen) adopt(remote);
      else state.last = Date.now();
    } catch (e) { state.error = e.message; }
  }

  FP.startSync = async function (get, onRemote) {
    if (typeof fetch !== 'function' || typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return;
    // Only the bot's own server hosts the app top-level; inside claude.ai (a frame) there is nothing to sync with.
    if (window.self !== window.top) return;
    getState = get; apply = onRemote;
    // Older versions kept the key in browser storage; the server now uses a sign-in cookie instead.
    try { key = localStorage.getItem(KEY_STORE); } catch (e) { key = null; }
    try {
      const remote = await request('GET', 'api/state');
      state.on = true;
      try { localStorage.removeItem(KEY_STORE); } catch (e) { /* ignore */ }
      key = null;
      await refreshStatus();
      // Send back anything this device had that the bot didn't (first connection seeds the bot).
      if (!(remote && remote.profile) || adopt(remote)) FP.pushSync(getState(), true);
      setInterval(poll, 20000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    } catch (e) {
      state.error = e.message;
    }
  };

  FP.refreshBotStatus = refreshStatus;

  FP.pushSync = function (st, now) {
    if (!state.on && !now) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(async () => {
      try {
        const merged = await request('PUT', 'api/state', st);
        state.on = true; state.error = null;
        const local = getState();
        lastSeen = merged.updatedAt;
        state.last = Date.now();
        if ((merged.transactions || []).length !== (local.transactions || []).length) apply(merged);
      } catch (e) { state.error = e.message; }
    }, now ? 0 : 1200);
  };

  // Prices and analysis for the Investments tab.
  FP.syncMarket = symbols => request('GET', `api/market?symbols=${encodeURIComponent(symbols.join(','))}`);

  // Ask the bot's server to read a product link (title, price, picture).
  FP.syncProduct = url => request('POST', 'api/product', { url });

  // Send a payslip or statement to the bot's server; it reads it like one posted in Discord.
  FP.syncDocument = async function (file, extra) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    const r = await fetch('api/document', { method: 'POST', headers: headers(), cache: 'no-store', credentials: 'same-origin',
      body: JSON.stringify(Object.assign({ data: btoa(bin), name: file.name, mediaType: file.type || '' }, extra)) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    if (out.state && out.state.updatedAt) { lastSeen = out.state.updatedAt; state.last = Date.now(); }
    return out;
  };

  // Ask the bot's server to read a receipt (uses its Claude API key).
  FP.syncReceipt = async function (file, prompt) {
    const buf = await file.arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return request('POST', 'api/receipt', { image: btoa(bin), mediaType: file.type || 'image/jpeg', prompt });
  };
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));
