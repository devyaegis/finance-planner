// Market prices for the Investments tab and /stock: PSE stocks from Phisix (a free
// community API of PSE closing prices), everything else (US stocks and ETFs, indices
// like PSEI.PS and ^GSPC, crypto, exchange rates) from Yahoo Finance's public chart
// data. Histories are cached next to your data file and topped up, so each symbol's
// history is downloaded once.
const fs = require('fs');
const path = require('path');
const FP = require('./engine');

const PHISIX = 'https://phisix-api3.appspot.com';
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart';
const UA = 'Mozilla/5.0 (compatible; SurplusPlanner/1.0; personal watchlist)';
// The PSEi index: Yahoo gives only today's level, so the bot records it daily and its
// history (and PSE stocks' beta against it) builds up over time.
const ALIASES = { PSEI: 'PSEI.PS', '^PSEI': 'PSEI.PS', 'PSE INDEX': 'PSEI.PS', SPX: '^GSPC', 'S&P500': '^GSPC', SP500: '^GSPC', USDPHP: 'USDPHP=X', BTC: 'BTC-USD', ETH: 'ETH-USD' };
const BENCH = { pse: 'PSEI.PS', yahoo: '^GSPC' };
const RISK_FREE = { PHP: 0.055, USD: 0.04 };   // roughly 1-year T-bill yields; a safe alternative to compare against
const STALE_MS = 4 * 3600000;

const sleep = ms => new Promise(r => setTimeout(r, ms));

class Market {
  constructor(file, { fetchImpl = globalThis.fetch, now = () => new Date(), pause = 250 } = {}) {
    this.file = file;
    this.fetch = fetchImpl;
    this.now = now;
    this.pause = pause;
    this.busy = new Map();
    this.data = { series: {}, pse: null };
    try { if (file && fs.existsSync(file)) this.data = Object.assign(this.data, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) { console.error('market cache unreadable, starting fresh:', e.message); }
  }

  save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data), { mode: 0o600 });
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (e) { console.error('market cache:', e.message); }
  }

  // Phisix runs on a service that sometimes needs a few seconds to wake up: retry.
  async json(url, tries = 3) {
    for (let i = 1; ; i++) {
      try { return await this.json1(url); } catch (e) {
        if (i >= tries || / 404$/.test(e.message)) throw e;
        await sleep(1500 * i);
      }
    }
  }

  async json1(url) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await this.fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  // All PSE symbols (refreshed daily) so "BDO" is known to be a PSE stock.
  async pseList() {
    const p = this.data.pse;
    if (p && this.now() - Date.parse(p.at) < 24 * 3600000) return p.list;
    try {
      const j = await this.json(`${PHISIX}/stocks.json`);
      const list = {};
      for (const x of j.stocks || []) list[x.symbol] = x.name;
      this.data.pse = { at: this.now().toISOString(), list };
      this.save();
      return list;
    } catch (e) { return (p && p.list) || {}; }
  }

  // "bdo" -> { symbol: 'BDO', source: 'pse' };  "voo" -> { symbol: 'VOO', source: 'yahoo' }
  async resolve(raw) {
    let s = String(raw || '').trim().toUpperCase().replace(/^PSE:/, '');
    if (!s || s.length > 20 || !/^[\^A-Z0-9.=\-&: ]+$/.test(s)) return null;
    if (ALIASES[s]) s = ALIASES[s];
    const pse = await this.pseList();
    if (pse[s]) return { symbol: s, source: 'pse', name: pse[s] };
    return { symbol: s, source: 'yahoo' };
  }

  /* ---------- Yahoo ---------- */
  async yahoo(symbol, range = '2y') {
    const j = await this.json(`${YAHOO}/${encodeURIComponent(symbol)}?range=${range}&interval=1d&includePrePost=false`);
    const r = j && j.chart && j.chart.result && j.chart.result[0];
    if (!r) throw new Error((j && j.chart && j.chart.error && j.chart.error.description) || 'no data for that symbol');
    const close = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || [];
    const tz = (r.meta && r.meta.gmtoffset) || 0;
    const points = (r.timestamp || []).map((t, i) => ({ date: new Date((t + tz) * 1000).toISOString().slice(0, 10), close: close[i] })).filter(p => p.close > 0);
    return { points, currency: r.meta.currency || 'USD', name: r.meta.longName || r.meta.shortName || symbol, price: r.meta.regularMarketPrice || null, kind: r.meta.instrumentType || null };
  }

  /* ---------- Phisix (PSE) ---------- */
  async phisixDay(symbol, date) {
    try {
      const j = await this.json(`${PHISIX}/stocks/${encodeURIComponent(symbol)}${date ? `.${date}` : ''}.json`);
      const x = (j.stocks || [])[0];
      if (!x || !x.price) return null;
      return { date: String(j.as_of || date).slice(0, 10), close: +x.price.amount, name: x.name };
    } catch (_) { return null; }
  }

  // First time: about two years of weekly closes plus the last month daily (~130 small
  // requests, spaced out). Later: only what's new.
  async pseHistory(symbol, have = []) {
    const today = FP.localParts(this.now(), 'Asia/Manila').date;
    const known = new Set(have.map(p => p.date));
    const want = [];
    const shift = d => new Date(Date.parse(today) - d * 86400000).toISOString().slice(0, 10);
    for (let d = 35; d <= 730; d += 7) want.push(shift(d));
    for (let d = 1; d < 35; d++) want.push(shift(d));
    const missing = want.filter(d => !known.has(d) && !(have.length && d < have[0].date && have.length > 60));
    const out = have.slice();
    for (const d of missing) {
      const dow = new Date(d + 'T00:00:00Z').getUTCDay();
      if (dow === 0 || dow === 6) continue;   // weekends: no trading
      const p = await this.phisixDay(symbol, d);
      if (p && !out.some(x => x.date === p.date)) out.push({ date: p.date, close: p.close });
      await sleep(this.pause);
    }
    const now = await this.phisixDay(symbol, null);
    if (now) { const i = out.findIndex(x => x.date === now.date); if (i >= 0) out[i].close = now.close; else out.push({ date: now.date, close: now.close }); }
    return { points: out.sort((a, b) => a.date.localeCompare(b.date)), currency: 'PHP', name: now && now.name, price: now ? now.close : null };
  }

  // History for a symbol, from cache when fresh.
  async series(raw, { force = false } = {}) {
    const r = await this.resolve(raw);
    if (!r) throw new Error(`"${raw}" isn't a symbol I can look up`);
    const key = r.symbol;
    const cached = this.data.series[key];
    if (cached && !force && this.now() - Date.parse(cached.updatedAt) < STALE_MS) return cached;
    if (this.busy.has(key)) return this.busy.get(key);
    const job = (async () => {
      try {
        let got;
        if (r.source === 'pse') got = await this.pseHistory(key, cached ? cached.points : []);
        else {
          try { got = await this.yahoo(key, cached && cached.points.length > 200 ? '1mo' : '2y'); }
          catch (e) {
            // Not on Yahoo: maybe a PSE stock the list didn't have (or the list was unreachable).
            if (!/^[A-Z0-9]{1,6}$/.test(key) || !(await this.phisixDay(key, null))) throw e;
            r.source = 'pse';
            got = await this.pseHistory(key, cached ? cached.points : []);
          }
        }
        const merged = new Map((cached ? cached.points : []).map(p => [p.date, p.close]));
        for (const p of got.points) merged.set(p.date, p.close);
        const points = [...merged].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date)).slice(-800);
        const entry = { symbol: key, source: r.source, name: got.name || r.name || (cached && cached.name) || key, currency: got.currency, kind: got.kind || (cached && cached.kind) || null, points, updatedAt: this.now().toISOString() };
        this.data.series[key] = entry;
        this.save();
        return entry;
      } catch (e) {
        if (cached) return Object.assign({}, cached, { error: e.message });
        throw e;
      } finally { this.busy.delete(key); }
    })();
    this.busy.set(key, job);
    return job;
  }

  // Everything the website and Discord show for one symbol.
  async quote(raw, opts = {}) {
    const s = await this.series(raw, opts);
    const bench = BENCH[s.source] && BENCH[s.source] !== s.symbol ? await this.series(BENCH[s.source]).catch(() => null) : null;
    const a = FP.invest.analyze(s.points, { benchmark: bench ? bench.points : null, riskFree: RISK_FREE[s.currency] ?? 0.04 });
    return { symbol: s.symbol, name: s.name, source: s.source, currency: s.currency, kind: s.kind, price: a.price || null, analysis: a, score: FP.invest.score(a), benchmark: bench ? bench.symbol : null, updatedAt: s.updatedAt, error: s.error || null, points: s.points };
  }

  async quotes(symbols, opts) {
    const out = {};
    for (const sym of symbols) {
      try { const q = await this.quote(sym, opts); out[q.symbol] = q; if (q.symbol !== String(sym).toUpperCase()) out[String(sym).toUpperCase()] = q; }
      catch (e) { out[String(sym).toUpperCase()] = { symbol: String(sym).toUpperCase(), error: e.message }; }
    }
    return out;
  }

  // For the website: answer right away from the cache; fetch anything missing or stale
  // in the background (the page asks again while something is loading).
  async quotesFast(symbols) {
    const out = {};
    for (const raw of symbols) {
      const key = String(raw).toUpperCase();
      let r = null;
      try { r = await this.resolve(raw); } catch (_) { /* resolved below */ }
      const sym = r ? r.symbol : key;
      const cached = this.data.series[sym];
      const fresh = cached && this.now() - Date.parse(cached.updatedAt) < STALE_MS;
      if (!fresh) this.series(raw).catch(e => { this.errors = Object.assign(this.errors || {}, { [sym]: e.message }); });
      if (cached) {
        try { out[key] = Object.assign(await this.quoteFromCache(sym), { refreshing: !fresh }); } catch (e) { out[key] = { symbol: sym, error: e.message }; }
      } else out[key] = (this.errors || {})[sym] && !this.busy.has(sym) ? { symbol: sym, error: this.errors[sym] } : { symbol: sym, loading: true };
    }
    return out;
  }

  async quoteFromCache(sym) {
    const s = this.data.series[sym];
    const bsym = BENCH[s.source];
    const bench = bsym && bsym !== sym ? this.data.series[bsym] : null;
    if (bsym && bsym !== sym && !bench) this.series(bsym).catch(() => {});
    const a = FP.invest.analyze(s.points, { benchmark: bench ? bench.points : null, riskFree: RISK_FREE[s.currency] ?? 0.04 });
    return { symbol: s.symbol, name: s.name, source: s.source, currency: s.currency, kind: s.kind, price: a.price || null, analysis: a, score: FP.invest.score(a), benchmark: bench ? bench.symbol : null, updatedAt: s.updatedAt, error: s.error || null, points: s.points.slice(-420) };
  }

  async fx() {
    try { const s = await this.series('USDPHP=X'); return { USD: s.points.length ? s.points[s.points.length - 1].close : null }; } catch (_) { return {}; }
  }
}

module.exports = { Market, ALIASES, RISK_FREE };
