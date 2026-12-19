// Chart images for Discord, drawn on the bot itself: SVG -> PNG with resvg and a
// bundled Montserrat font (Fraunces for titles). No chart service, so your numbers never leave your server.
const path = require('path');
const FP = require('./engine');

// Dark card to sit well in Discord's dark theme; colour-blind-safe series steps.
const C = {
  bg: '#232428', card: '#2b2d31', ink: '#f0efec', ink2: '#c3c2b7', muted: '#949ba4', grid: '#3a3c42', track: '#3a3c42',
  good: '#22a559', warning: '#e8a70b', critical: '#e5484d', blue: '#3987e5', aqua: '#199e70', violet: '#9085e9', orange: '#d95926'
};
const STATUS = { good: C.good, warning: C.warning, critical: C.critical };
const W = 960;
const PAD = 32;

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function peso(x) {
  const a = Math.abs(x);
  const s = a >= 1e6 ? `${(x / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e4 ? `${Math.round(x / 1e3)}k` : a >= 1e3 ? `${(x / 1e3).toFixed(1)}k` : `${Math.round(x)}`;
  return `₱${s.replace('.0k', 'k').replace('.0M', 'M')}`;
}
const text = (x, y, t, { size = 15, fill = C.ink, weight = 400, anchor = 'start', family = 'Montserrat' } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" font-family="${family}">${esc(t)}</text>`;
const rect = (x, y, w, h, fill, r = 4) => `<rect x="${x}" y="${y}" width="${Math.max(0, w)}" height="${h}" rx="${Math.min(r, h / 2)}" fill="${fill}"/>`;
const clipText = (t, n) => (String(t).length > n ? String(t).slice(0, n - 1) + '…' : String(t));

/* ---------- sections: each returns { svg, height } drawn from y = 0 ---------- */

// Columns for the last 7 days, with the daily allowance as a dashed line.
function lastWeek(s, today) {
  const days = Array.from({ length: 7 }, (_, i) => FP.shiftDate(today, i - 7));   // the 7 days before today
  const totals = days.map(d => (s.transactions || []).filter(t => t.date === d).reduce((a, t) => a + (+t.amount || 0), 0));
  const sm = FP.monthSummary(s, null, today);
  const perDay = sm.target / FP.daysInMonth(today.slice(0, 7));
  const max = Math.max(perDay * 1.25, ...totals, 1);
  const top = 52, h = 150, colW = (W - PAD * 2) / 7;
  let svg = text(PAD, 28, 'Last 7 days', { size: 20, weight: 600, family: 'Fraunces' }) +
    text(W - PAD, 28, `daily budget ${peso(perDay)}`, { size: 14, fill: C.muted, anchor: 'end' });
  totals.forEach((v, i) => {
    const bh = Math.max(v > 0 ? 3 : 0, (v / max) * h);
    const x = PAD + i * colW + colW * 0.2;
    const over = v > perDay * 1.05;
    svg += rect(x, top + h - bh, colW * 0.6, bh, over ? C.warning : C.blue, 4);
    if (v > 0) svg += text(x + colW * 0.3, top + h - bh - 8, peso(v), { size: 13, fill: C.ink2, anchor: 'middle' });
    const label = new Date(days[i] + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
    svg += text(x + colW * 0.3, top + h + 22, label, { size: 13, fill: C.muted, anchor: 'middle' });
  });
  const ly = top + h - (perDay / max) * h;
  svg += `<line x1="${PAD}" x2="${W - PAD}" y1="${ly}" y2="${ly}" stroke="${C.ink2}" stroke-width="1.5" stroke-dasharray="6 5" opacity="0.7"/>`;
  return { svg, height: top + h + 40 };
}

// Budget items: spent against the plan's monthly target, with a "how far into the month" tick.
function monthVsPlan(s, today, { limit = 8 } = {}) {
  const sm = FP.monthSummary(s, null, today);
  // Worth watching first: over, then close to target, then the rest; bills paid exactly go last.
  const paid = x => x.target > 0 && Math.abs(x.spent - x.target) <= Math.max(0.5, x.target * 0.005);
  const rank = x => (paid(x) ? 3 : x.status === 'critical' ? 0 : x.status === 'warning' ? 1 : 2);
  const items = sm.items.filter(x => x.target > 0 || x.spent > 0)
    .sort((a, b) => rank(a) - rank(b) || (b.pct || 0) - (a.pct || 0)).slice(0, limit);
  const rowH = 38, top = 56, labelW = 260, barX = PAD + labelW, barW = W - PAD - barX - 150;
  let svg = text(PAD, 28, 'This month vs plan', { size: 20, weight: 600, family: 'Fraunces' }) +
    text(W - PAD, 28, `${peso(sm.spent)} of ${peso(sm.target)} · ${Math.round(sm.pace * 100)}% of the month`, { size: 14, fill: C.muted, anchor: 'end' });
  items.forEach((x, i) => {
    const y = top + i * rowH;
    const pct = x.target ? x.spent / x.target : 1;
    svg += text(PAD, y + 15, clipText(x.name, 30), { size: 15, fill: C.ink2 });
    svg += rect(barX, y + 3, barW, 14, C.track, 7);
    svg += rect(barX, y + 3, Math.min(1, pct) * barW, 14, STATUS[x.status], 7);
    if (pct > 1) svg += rect(barX + barW - 4, y, 4, 20, C.critical, 2);
    svg += text(W - PAD, y + 15, `${peso(x.spent)} / ${peso(x.target)}`, { size: 14, fill: C.ink, anchor: 'end' });
  });
  const tx = barX + Math.min(1, sm.pace) * barW;
  svg += `<line x1="${tx}" x2="${tx}" y1="${top - 6}" y2="${top + items.length * rowH - 14}" stroke="${C.ink}" stroke-width="1.5" stroke-dasharray="3 4" opacity="0.55"/>`;
  svg += text(tx, top - 12, 'today', { size: 12, fill: C.muted, anchor: 'middle' });
  return { svg, height: top + Math.max(1, items.length) * rowH + 4 };
}

// Goals: progress, grouped Shared / each partner.
function goalBars(s, today) {
  const plan = FP.buildPlan(s);
  const sum = FP.goalsSummary(s, plan, today);
  if (!sum.goals.length) return { svg: '', height: 0 };
  const groups = FP.goalGroups(s, sum.goals);
  const couple = !!(s.household && s.household.couple);
  const rowH = 40, labelW = 230, barX = PAD + labelW, barW = W - PAD - barX - 250;
  let y = 56;
  let svg = text(PAD, 28, 'Goals', { size: 20, weight: 600, family: 'Fraunces' }) +
    text(W - PAD, 28, `${peso(sum.saved)} saved of ${peso(sum.target)}`, { size: 14, fill: C.muted, anchor: 'end' });
  for (const grp of groups) {
    if (couple) { svg += text(PAD, y + 4, grp.label.toUpperCase(), { size: 12, fill: C.muted, weight: 600 }); y += 22; }
    for (const g of grp.goals) {
      const color = g.done ? C.good : g.onTrack ? C.aqua : g.fundedMonthly > 0 ? C.warning : C.critical;
      svg += text(PAD, y + 15, clipText(g.name, 26), { size: 15, fill: C.ink2 });
      svg += rect(barX, y + 3, barW, 14, C.track, 7);
      svg += rect(barX, y + 3, g.pct * barW, 14, color, 7);
      const tag = g.done ? 'reached' : g.onTrack ? 'on track' : 'behind';
      svg += text(W - PAD, y + 15, `${Math.round(g.pct * 100)}% · ${peso(g.saved)} of ${peso(g.target)} · ${tag}`, { size: 14, fill: C.ink, anchor: 'end' });
      y += rowH;
    }
    y += 6;
  }
  return { svg, height: y };
}

// Where the budget goes: essential / lifestyle / flexible as one split bar.
function budgetSplit(s) {
  const sp = FP.spending(s.expenses, (s.settings || {}).flexTrimPct || 0);
  const total = sp.total || 1;
  const parts = [['Essential', sp.essential, C.blue], ['Lifestyle', sp.lifestyle, C.aqua], ['Flexible', sp.flexible, C.violet]].filter(p => p[1] > 0);
  let svg = text(PAD, 28, 'Monthly budget', { size: 20, weight: 600, family: 'Fraunces' }) + text(W - PAD, 28, `${peso(sp.total / 12)} a month`, { size: 14, fill: C.muted, anchor: 'end' });
  let x = PAD;
  const bw = W - PAD * 2;
  parts.forEach(([label, v, color], i) => {
    const w = (v / total) * bw - (i < parts.length - 1 ? 3 : 0);
    svg += rect(x, 48, w, 26, color, 6);
    x += w + 3;
  });
  // legend in even columns, so narrow segments never collide
  parts.forEach(([label, v, color], i) => {
    const lx = PAD + i * ((W - PAD * 2) / 3);
    svg += rect(lx, 88, 12, 12, color, 3);
    svg += text(lx + 20, 99, `${label} ${peso(v / 12)} (${Math.round((v / total) * 100)}%)`, { size: 14, fill: C.ink2 });
  });
  return { svg, height: 116 };
}

// Spending per day this month, stacked by type, with the daily budget as a dashed line.
function dayByDay(s, today) {
  const ds = FP.dailySpending(s, today.slice(0, 7), today);
  const top = 52, h = 170, n = ds.days.length, colW = (W - PAD * 2) / n;
  // One big day (rent, tuition) shouldn't flatten the rest: cap the scale and label it.
  const sorted = ds.days.map(d => d.total).sort((x, y) => y - x);
  const max = Math.max(ds.perDay * 1.4, Math.min(sorted[0], Math.max(ds.perDay * 3, (sorted[1] || 0) * 1.25)), 1);
  const cols = { essential: C.blue, lifestyle: C.aqua, flexible: C.violet };
  let svg = text(PAD, 28, 'Day by day', { size: 20, weight: 600, family: 'Fraunces' }) +
    text(W - PAD, 28, `avg ${peso(ds.average)}/day · budget ${peso(ds.perDay)}/day · ${ds.noSpendDays} no-spend days`, { size: 14, fill: C.muted, anchor: 'end' });
  ds.days.forEach((d, i) => {
    const x = PAD + i * colW + colW * 0.15;
    let y = top + h;
    const fit = d.total > max ? max / d.total : 1;   // an off-scale day stops at the top
    for (const k of ['essential', 'lifestyle', 'flexible']) {
      const v = (d.byType[k] || 0) * fit;
      if (!v) continue;
      const bh = Math.max(2, (v / max) * h);
      y -= bh;
      svg += rect(x, y, colW * 0.7, bh, cols[k], 2);
    }
    if (d.total > max) svg += text(x + colW * 0.35 + 14, top + 12, `${peso(d.total)} ↑`, { size: 12, fill: C.ink, anchor: 'start', weight: 600 });
    if (d.day === 1 || d.day % 5 === 0) svg += text(x + colW * 0.35, top + h + 20, String(d.day), { size: 12, fill: C.muted, anchor: 'middle' });
    if (d.date === today) svg += rect(x, top + h + 4, colW * 0.7, 3, C.ink, 1);
  });
  const ly = top + h - (ds.perDay / max) * h;
  svg += `<line x1="${PAD}" x2="${W - PAD}" y1="${ly}" y2="${ly}" stroke="${C.ink2}" stroke-width="1.5" stroke-dasharray="6 5" opacity="0.7"/>`;
  let lx = PAD;
  for (const [k, l] of [['essential', 'Essential'], ['lifestyle', 'Lifestyle'], ['flexible', 'Flexible']]) {
    svg += rect(lx, top + h + 34, 12, 12, cols[k], 3) + text(lx + 18, top + h + 45, l, { size: 13, fill: C.ink2 });
    lx += 130;
  }
  return { svg, height: top + h + 56 };
}

// Price history with ~50 and ~200 trading-day averages (10/40 weeks on weekly data).
function priceLine(q) {
  const pts = (q.points || []).filter(p => p.date >= new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10));
  if (pts.length < 2) return { svg: '', height: 0 };
  const a = q.analysis || {};
  const weekly = a.perYear === 52;
  const all = q.points;
  const avg = n => pts.map(p => { const k = all.indexOf(p); if (k < n - 1) return null; let t = 0; for (let j = k - n + 1; j <= k; j++) t += all[j].close; return t / n; });
  const sS = avg(weekly ? 10 : 50), sL = avg(weekly ? 40 : 200);
  const vals = pts.map(p => p.close).concat(sS, sL).filter(v => v != null);
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.08 || 1;
  const top = 52, h = 200, x0 = PAD, x1 = W - PAD - 60;
  const X = i => x0 + (i / (pts.length - 1)) * (x1 - x0);
  const Y = v => top + h - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * h;
  const path = arr => arr.map((v, i) => (v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).filter(Boolean).join(' ');
  const cur = q.currency === 'PHP' ? '₱' : q.currency === 'USD' ? '$' : '';
  const fmt = v => `${cur}${v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(2)}`;
  let svg = text(PAD, 28, `${q.symbol} · last 12 months`, { size: 20, weight: 600, family: 'Fraunces' }) +
    text(W - PAD, 28, `${fmt(a.price)}  ${a.ret1y != null ? `${a.ret1y >= 0 ? '+' : ''}${(a.ret1y * 100).toFixed(1)}% in a year` : ''}`, { size: 14, fill: C.muted, anchor: 'end' });
  for (const v of [lo, (lo + hi) / 2, hi]) {
    svg += `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="${C.grid}" stroke-width="1"/>`;
    svg += text(x1 + 8, Y(v) + 4, fmt(v), { size: 12, fill: C.muted });
  }
  svg += `<polyline points="${path(sL)}" fill="none" stroke="${C.aqua}" stroke-width="1.5" stroke-dasharray="3 4"/>`;
  svg += `<polyline points="${path(sS)}" fill="none" stroke="${C.orange}" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  svg += `<polyline points="${path(pts.map(p => p.close))}" fill="none" stroke="${C.blue}" stroke-width="2.2"/>`;
  [0, Math.floor(pts.length / 2), pts.length - 1].forEach(i => { svg += text(X(i), top + h + 20, new Date(pts[i].date + 'T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }), { size: 12, fill: C.muted, anchor: i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle' }); });
  let lx = PAD;
  for (const [c, l] of [[C.blue, 'Price'], [C.orange, weekly ? '10-week avg' : '50-day avg'], [C.aqua, weekly ? '40-week avg' : '200-day avg']]) {
    svg += rect(lx, top + h + 34, 12, 12, c, 3) + text(lx + 18, top + h + 45, l, { size: 13, fill: C.ink2 });
    lx += 150;
  }
  return { svg, height: top + h + 56 };
}

/* ---------- compose and render ---------- */

function compose(sections, title) {
  const gap = 28;
  let y = title ? 64 : PAD;
  let body = title ? text(PAD, 42, title, { size: 24, weight: 600, family: 'Fraunces' }) : '';
  for (const sec of sections.filter(x => x && x.height)) {
    body += `<g transform="translate(0 ${y})">${sec.svg}</g>`;
    y += sec.height + gap;
  }
  const h = y - gap + PAD;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}">${rect(0, 0, W, h, C.card, 14)}${body}</svg>`;
}

let Resvg = null;
let fonts = null;
function render(svg, width = W) {
  if (!Resvg) Resvg = require('@resvg/resvg-js').Resvg;
  if (!fonts) {
    const dir = path.dirname(require.resolve('@expo-google-fonts/montserrat/package.json'));
    const serif = path.dirname(require.resolve('@expo-google-fonts/fraunces/package.json'));
    fonts = ['400Regular', '500Medium', '600SemiBold'].map(w => path.join(dir, w, `Montserrat_${w}.ttf`))
      .concat(['500Medium', '600SemiBold'].map(w => path.join(serif, w, `Fraunces_${w}.ttf`)));   // titles
  }
  const r = new Resvg(svg, { font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: 'Montserrat' }, fitTo: { mode: 'width', value: width * 1.5 } });
  return r.render().asPng();
}

const enabled = () => String(process.env.CHARTS || 'on').toLowerCase() !== 'off';

// Each returns { name, data } for a Discord attachment, or null.
function chart(name, sections, title) {
  if (!enabled()) return null;
  try { return { name, data: render(compose(sections, title)) }; } catch (e) { console.error('chart:', e.message); return null; }
}

module.exports = {
  daily: (s, today) => chart('daily.png', [lastWeek(s, today), monthVsPlan(s, today), goalBars(s, today)]),
  budget: (s, today) => chart('budget.png', [dayByDay(s, today), monthVsPlan(s, today, { limit: 16 }), budgetSplit(s)]),
  stock: q => chart('stock.png', [priceLine(q)]),
  goals: (s, today) => chart('goals.png', [goalBars(s, today)]),
  setup: (s, today) => chart('setup.png', [budgetSplit(s), goalBars(s, today)]),
  svg: { compose, lastWeek, monthVsPlan, goalBars, budgetSplit, dayByDay, priceLine },
  render, peso
};
