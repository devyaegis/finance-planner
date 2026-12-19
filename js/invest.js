/* Investments: analytics on a price history, in the spirit of gs-quant's timeseries
   toolkit (returns, volatility, Sharpe, drawdown, beta, correlation, moving-average
   trend, RSI), plus a transparent screening score and portfolio maths. Pure
   functions over arrays of { date, close }; the bot fetches the prices.
   Screening, not advice: it ranks what you're watching on past behaviour. */
(function (FP) {
  'use strict';

  const DAY = 86400000;
  const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const clean = series => (series || []).filter(p => p && p.close > 0 && p.date).sort((a, b) => a.date.localeCompare(b.date));

  // Typical spacing between points, so daily and weekly histories both annualise right.
  function periodsPerYear(s) {
    if (s.length < 3) return 252;
    const gaps = [];
    for (let i = 1; i < s.length; i++) gaps.push((Date.parse(s[i].date) - Date.parse(s[i - 1].date)) / DAY);
    gaps.sort((a, b) => a - b);
    const g = gaps[Math.floor(gaps.length / 2)];
    return g >= 25 ? 12 : g >= 5 ? 52 : 252;
  }

  // Last close of each week: puts mixed weekly + daily histories on one footing.
  function weekly(s) {
    const out = new Map();
    for (const p of s) {
      const d = new Date(p.date + 'T00:00:00Z');
      const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
      out.set(monday, p);
    }
    return [...out.values()];
  }

  function returns(s) { const r = []; for (let i = 1; i < s.length; i++) r.push(s[i].close / s[i - 1].close - 1); return r; }

  // Price on or before a date
  function priceAt(s, date) { let p = null; for (const x of s) { if (x.date <= date) p = x; else break; } return p; }
  const shift = (date, days) => new Date(Date.parse(date) - days * DAY).toISOString().slice(0, 10);
  function changeOver(s, days) {
    if (!s.length) return null;
    const last = s[s.length - 1];
    const then = priceAt(s, shift(last.date, days));
    return then && then.date < last.date && Date.parse(last.date) - Date.parse(then.date) >= days * DAY * 0.8 ? last.close / then.close - 1 : null;
  }

  function maxDrawdown(s) {
    let peak = -Infinity, mdd = 0, cur = 0;
    for (const p of s) { peak = Math.max(peak, p.close); const dd = p.close / peak - 1; mdd = Math.min(mdd, dd); cur = dd; }
    return { max: mdd, current: cur };
  }

  function sma(s, n) { if (s.length < n) return null; return mean(s.slice(-n).map(p => p.close)); }

  function rsi(s, n = 14) {
    if (s.length <= n) return null;
    let gain = 0, loss = 0;
    const r = s.slice(-(n + 1));
    for (let i = 1; i < r.length; i++) { const d = r[i].close - r[i - 1].close; if (d > 0) gain += d; else loss -= d; }
    if (loss === 0) return 100;
    const rs = (gain / n) / (loss / n);
    return 100 - 100 / (1 + rs);
  }

  // Returns of two series on their shared dates
  function aligned(a, b) {
    const mb = new Map(b.map(p => [p.date, p.close]));
    const both = a.filter(p => mb.has(p.date)).map(p => ({ date: p.date, x: p.close, y: mb.get(p.date) }));
    const ra = [], rb = [];
    for (let i = 1; i < both.length; i++) { ra.push(both[i].x / both[i - 1].x - 1); rb.push(both[i].y / both[i - 1].y - 1); }
    return { ra, rb };
  }
  function correlation(a, b) {
    const { ra, rb } = aligned(clean(a), clean(b));
    if (ra.length < 8) return null;
    const ma = mean(ra), mb = mean(rb);
    let c = 0, va = 0, vb = 0;
    for (let i = 0; i < ra.length; i++) { c += (ra[i] - ma) * (rb[i] - mb); va += (ra[i] - ma) ** 2; vb += (rb[i] - mb) ** 2; }
    return va && vb ? c / Math.sqrt(va * vb) : null;
  }
  function beta(a, bench) {
    const { ra, rb } = aligned(clean(a), clean(bench));
    if (ra.length < 8) return null;
    const ma = mean(ra), mb = mean(rb);
    let c = 0, v = 0;
    for (let i = 0; i < ra.length; i++) { c += (ra[i] - ma) * (rb[i] - mb); v += (rb[i] - mb) ** 2; }
    return v ? c / v : null;
  }

  /* All the numbers for one instrument.
     riskFree: yearly rate of a safe alternative in the same currency (PH T-bills / US T-bills). */
  function analyze(series, { benchmark = null, riskFree = 0.055 } = {}) {
    const raw = clean(series);
    if (raw.length < 2) return { points: raw.length, enough: false, price: raw.length ? raw[raw.length - 1].close : null, to: raw.length ? raw[0].date : null };
    // risk maths on one consistent spacing: weekly if the history is (mostly) weekly
    const s = periodsPerYear(raw) === 52 ? weekly(raw) : raw;
    const ppy = periodsPerYear(s);
    const last = raw[raw.length - 1];
    s[s.length - 1] = last;
    const yearAgo = s.filter(p => p.date >= shift(last.date, 365));
    const r1y = returns(yearAgo.length > 10 ? yearAgo : s);
    const vol = sd(r1y) * Math.sqrt(ppy);
    const ret1y = changeOver(raw, 365);
    const years = (Date.parse(last.date) - Date.parse(s[0].date)) / (365.25 * DAY);
    const cagr = years >= 1.5 ? (last.close / s[0].close) ** (1 / years) - 1 : null;
    const annRet = ret1y != null ? ret1y : mean(r1y) * ppy;
    const sharpe = vol > 0 ? (annRet - riskFree) / vol : null;
    // trend: price vs ~50 and ~200 trading-day averages (10 / 40 weeks on weekly data)
    const nShort = ppy === 52 ? 10 : ppy === 12 ? 3 : 50;
    const nLong = ppy === 52 ? 40 : ppy === 12 ? 10 : 200;
    const maS = sma(s, nShort), maL = sma(s, nLong);
    const dd = maxDrawdown(yearAgo.length > 10 ? yearAgo : s);
    // momentum: 12-month return skipping the last month (a common factor definition)
    const m12 = (() => { const a = priceAt(s, shift(last.date, 365)), b = priceAt(s, shift(last.date, 30)); return a && b && a.date < b.date ? b.close / a.close - 1 : null; })();
    const out = {
      enough: s.length >= 30, points: raw.length, perYear: ppy, from: raw[0].date, to: last.date,
      price: last.close, change1d: raw.length > 1 && Date.parse(last.date) - Date.parse(raw[raw.length - 2].date) <= 4 * DAY ? last.close / raw[raw.length - 2].close - 1 : null,
      ret1w: changeOver(raw, 7), ret1m: changeOver(raw, 30), ret3m: changeOver(raw, 91), ret6m: changeOver(raw, 182), ret1y, ret3yAnn: cagr,
      ytd: (() => { const p = priceAt(s, `${Number(last.date.slice(0, 4)) - 1}-12-31`); return p ? last.close / p.close - 1 : null; })(),
      vol, sharpe, maxDrawdown: dd.max, drawdown: dd.current, maShort: maS, maLong: maL, maShortN: nShort, maLongN: nLong,
      trend: maS && maL ? (last.close > maL && maS > maL ? 'up' : last.close < maL && maS < maL ? 'down' : 'mixed') : null,
      rsi: rsi(s, ppy === 252 ? 14 : 14), momentum: m12,
      high52: Math.max(...(yearAgo.length ? yearAgo : s).map(p => p.close)), low52: Math.min(...(yearAgo.length ? yearAgo : s).map(p => p.close))
    };
    if (benchmark) {
      const b = clean(benchmark);
      const bw = ppy === 52 ? weekly(b) : b;
      out.beta = beta(s, bw); out.correlation = correlation(s, bw);
    }
    out.flags = flags(out);
    return out;
  }

  // Plain-language notes on what the numbers say.
  function flags(a) {
    const f = [];
    if (a.trend === 'up') f.push({ tone: 'good', text: 'Uptrend: above its long-term average' });
    if (a.trend === 'down') f.push({ tone: 'warning', text: 'Downtrend: below its long-term average' });
    if (a.rsi != null && a.rsi >= 70) f.push({ tone: 'warning', text: `Stretched: RSI ${Math.round(a.rsi)} (rose fast lately)` });
    if (a.rsi != null && a.rsi <= 30) f.push({ tone: 'neutral', text: `Oversold: RSI ${Math.round(a.rsi)} (fell fast lately)` });
    if (a.drawdown != null && a.drawdown <= -0.25) f.push({ tone: 'warning', text: `${Math.round(-a.drawdown * 100)}% below its 1-year high` });
    if (a.vol != null && a.vol >= 0.45) f.push({ tone: 'warning', text: `Very volatile: swings about ${Math.round(a.vol * 100)}% a year` });
    if (a.beta != null && a.beta >= 1.3) f.push({ tone: 'neutral', text: `Moves more than the market (beta ${a.beta.toFixed(1)})` });
    return f;
  }

  /* Screening score 0-100 from four transparent parts (each 0-25):
     momentum (12-1 month return), risk-adjusted return (Sharpe), trend (vs averages),
     and pain (smaller drawdown and volatility score higher). Not a forecast. */
  function score(a) {
    if (!a || !a.enough) return null;
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    const parts = {
      momentum: a.momentum == null ? 12.5 : clamp(12.5 + a.momentum * 50, 0, 25),
      sharpe: a.sharpe == null ? 12.5 : clamp(12.5 + a.sharpe * 10, 0, 25),
      trend: a.trend === 'up' ? 25 : a.trend === 'mixed' ? 12.5 : a.trend === 'down' ? 0 : 12.5,
      pain: clamp(25 - (Math.abs(a.maxDrawdown || 0) * 40 + (a.vol || 0) * 20), 0, 25)
    };
    // stretched (RSI > 75) loses a few points: better entries usually come after a cool-off
    let total = parts.momentum + parts.sharpe + parts.trend + parts.pain - (a.rsi != null && a.rsi > 75 ? 5 : 0);
    total = Math.round(clamp(total, 0, 100));
    return { total, parts, label: total >= 70 ? 'Strong' : total >= 50 ? 'Fair' : total >= 30 ? 'Weak' : 'Poor' };
  }

  // Your holdings: value, gain, weight, and concentration warnings.
  function portfolio(holdings, prices, fx = {}) {
    const rows = (holdings || []).map(h => {
      const q = prices[h.symbol] || {};
      const rate = q.currency && q.currency !== 'PHP' ? (fx[q.currency] || null) : 1;
      const price = q.price || null;
      const value = price && rate ? price * (+h.shares || 0) * rate : null;
      const cost = (+h.cost || 0) * (+h.shares || 0) * (rate || 1);
      return Object.assign({}, h, { kind: h.kind || q.kind || null, price, currency: q.currency || 'PHP', value, costValue: cost, gain: value != null && cost ? value - cost : null, gainPct: value != null && cost ? value / cost - 1 : null });
    });
    const total = rows.reduce((a, r) => a + (r.value || 0), 0);
    rows.forEach(r => { r.weight = total ? (r.value || 0) / total : 0; });
    const warn = [];
    // Funds already hold many companies, so only single stocks count as concentrated.
    const isFund = r => /ETF|MUTUALFUND|FUND|INDEX/i.test(r.kind || '') || /^(FMETF|VOO|VT|VTI|SPY|IVV|QQQ|VWRA|VUAA)$/i.test(r.symbol);
    const big = rows.filter(r => r.weight > 0.25 && !isFund(r));
    if (big.length) warn.push(`${big.map(r => r.symbol).join(', ')} ${big.length > 1 ? 'are' : 'is'} over 25% of what you hold. One company's bad year would hurt a lot.`);
    if (rows.length && rows.length < 5 && !rows.some(isFund)) warn.push('Fewer than 5 holdings and no index fund: a PSEi or world index fund spreads the risk.');
    return { rows, total, cost: rows.reduce((a, r) => a + r.costValue, 0), warnings: warn };
  }

  // Context from your plan: how much goes to investing, and whether the basics come first.
  function readiness(state, plan) {
    const bal = FP.balances(state);
    const efTarget = plan ? plan.efTarget : 0;
    const highDebt = bal.debts.filter(d => d.rate >= 0.07);
    const notes = [];
    if (highDebt.length) notes.push({ tone: 'critical', text: `Pay off ${highDebt.map(d => d.name).join(', ')} first: ${Math.round(highDebt[0].rate * 100)}% interest beats any likely stock return.` });
    if (efTarget && bal.cash < efTarget * 0.99) notes.push({ tone: 'warning', text: `Emergency fund is ${Math.round(bal.cash / efTarget * 100)}% full. Money you may need within a few years shouldn't be in stocks.` });
    const invest = plan ? (plan.allocs || []).filter(a => a.bucket === 'taxable' || a.bucket === 'invest').reduce((a, x) => a + x.amount, 0) / 12 : 0;
    return { notes, investMonthly: Math.round(invest), ready: !notes.some(n => n.tone === 'critical') };
  }

  const DISCLAIMER = 'Screening based on past prices, not a recommendation or a forecast. Past returns don\'t predict future ones. Check a company\'s reports and consider a licensed adviser before buying.';

  Object.assign(FP, { invest: { analyze, weekly, score, portfolio, readiness, correlation, beta, rsi, maxDrawdown, periodsPerYear, flags, DISCLAIMER } });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));
