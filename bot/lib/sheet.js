// The summary sheet: one image with the month at a glance, sent with the month-end
// wrap-up and on request with /summary. Big numbers over small spaced-out labels,
// a ranked "where it went" list, a split donut, goal progress and gradient sparklines.
// Pale-blue palette to match the website; Fraunces for the title, Montserrat for text and numbers.
const FP = require('./engine');
const charts = require('./charts');

const W = 1200;
const PAD = 56;
const C = {
  bg: '#f6f9fc', sky: '#dbeaf7', card: '#ffffff', line: '#d8e4ef', track: '#e6eef6',
  ink: '#1c2127', heading: '#1d3156', ink2: '#3d5166', muted: '#53687d',
  accent: '#2d69a5', aqua: '#21859c', mint: '#7fd6cf', sky2: '#4f9fd8',
  good: '#2e8b6e', warning: '#c98a1e', critical: '#c73a55', blush: '#fed6ce', blushSoft: '#fff3ef'
};
const TYPES = [['essential', 'Essential', C.accent], ['lifestyle', 'Lifestyle', C.sky2], ['flexible', 'Flexible', C.mint]];
const FONT = 'Montserrat';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clip = (t, n) => (String(t).length > n ? String(t).slice(0, n - 1) + '…' : String(t));
const text = (x, y, t, { size = 16, fill = C.ink, weight = 400, anchor = 'start', ls = 0, family = FONT } = {}) =>
  `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${ls ? ` letter-spacing="${ls}"` : ''}>${esc(t)}</text>`;
// Small spaced-out capitals, the sheet's label style.
const label = (x, y, t, o = {}) => text(x, y, String(t).toUpperCase(), Object.assign({ size: 13, weight: 600, fill: C.muted, ls: 2.6 }, o));
const rect = (x, y, w, h, fill, r = 4) => `<rect x="${x}" y="${y}" width="${Math.max(0, w)}" height="${Math.max(0, h)}" rx="${Math.min(r, h / 2)}" fill="${fill}"/>`;
const hline = (x1, x2, y) => `<line x1="${x1}" x2="${x2}" y1="${y}" y2="${y}" stroke="${C.line}" stroke-width="1"/>`;

// Blue to aqua, as in the reference: the ranked list's bars step through it.
function mix(a, b, t) {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

const prevMonth = month => FP.shiftDate(`${month}-01`, -1).slice(0, 7);
function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
const dayLabel = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// Everything the sheet shows, worked out once (also handy for the message text and tests).
function facts(s, today, { month } = {}) {
  month = month || today.slice(0, 7);
  const final = month < today.slice(0, 7) || (month === today.slice(0, 7) && today.slice(8, 10) === String(FP.daysInMonth(month)).padStart(2, '0'));
  const sm = FP.monthSummary(s, month, today);
  const ds = FP.dailySpending(s, month, today);
  const plan = FP.buildPlan(s);
  const gs = FP.goalsSummary(s, plan, today);
  const inMonth = t => String(t.date).startsWith(month);
  const goalIn = id => (s.goalTx || []).filter(t => t.goalId === id && inMonth(t)).reduce((a, t) => a + (+t.amount || 0), 0);
  const goals = gs.goals.map(g => Object.assign({}, g, { added: goalIn(g.id) }));
  const past = ds.days.filter(d => !d.future);
  return {
    month, final, today, sm, ds, goals,
    jur: FP.jur(s.profile),
    names: FP.person(s).names,
    couple: !!(s.household && s.household.couple),
    diff: sm.target - sm.spent,
    goalsIn: goals.reduce((a, g) => a + g.added, 0),
    goalsSaved: gs.saved, goalsTarget: gs.target,
    top: sm.items.filter(x => x.spent > 0).sort((a, b) => b.spent - a.spent),
    over: sm.items.filter(x => x.target > 0 && x.spent > x.target + 0.5).sort((a, b) => (b.spent - b.target) - (a.spent - a.target)),
    daysLogged: past.length
  };
}

/* ---------- pieces ---------- */

// Running total through the month as a gradient area, with the even pace dashed.
function spark(f, x, y, w, h) {
  const days = f.ds.days, n = days.length;
  const max = Math.max(f.sm.target, f.sm.spent, 1);
  const X = i => x + (i / Math.max(1, n - 1)) * w;
  const Y = v => y + h - (v / max) * h;
  const pts = days.filter(d => !d.future).map((d, i) => `${X(i).toFixed(1)},${Y(d.cumulative).toFixed(1)}`);
  if (!pts.length) return rect(x, y + h - 2, w, 2, C.track, 1);
  const lastX = X(pts.length - 1).toFixed(1);
  return `<polygon points="${x},${y + h} ${pts.join(' ')} ${lastX},${y + h}" fill="url(#area)"/>` +
    `<polyline points="${pts.join(' ')}" fill="none" stroke="${C.accent}" stroke-width="2"/>` +
    `<line x1="${x}" y1="${y + h}" x2="${x + w}" y2="${Y(f.sm.target)}" stroke="${C.muted}" stroke-width="1.2" stroke-dasharray="4 4" opacity="0.7"/>`;
}

// Each day of the month as a small block: no-spend days mint, over-budget days blush.
function strip(f, x, y, w, h) {
  const days = f.ds.days, n = days.length, gap = 3, bw = (w - gap * (n - 1)) / n;
  return days.map((d, i) => {
    const fill = d.future ? C.track : d.total === 0 ? C.mint : d.total > f.ds.perDay * 1.05 ? C.blush : '#b9cde6';
    return rect(x + i * (bw + gap), y, bw, h, fill, 2);
  }).join('');
}

// Daily totals as thin bars with the daily budget dashed.
function bars(f, x, y, w, h) {
  const days = f.ds.days, n = days.length, bw = w / n;
  const sorted = days.map(d => d.total).sort((a, b) => b - a);
  const max = Math.max(f.ds.perDay * 1.6, Math.min(sorted[0] || 0, Math.max(f.ds.perDay * 3, (sorted[1] || 0) * 1.2)), 1);
  let out = days.map((d, i) => {
    if (d.future || !d.total) return '';
    const bh = Math.max(2, Math.min(1, d.total / max) * h);
    return rect(x + i * bw + bw * 0.18, y + h - bh, bw * 0.64, bh, d.total > f.ds.perDay * 1.05 ? '#e9a3a0' : '#9fbbe3', 1.5);
  }).join('');
  const ly = y + h - (f.ds.perDay / max) * h;
  out += `<line x1="${x}" x2="${x + w}" y1="${ly}" y2="${ly}" stroke="${C.muted}" stroke-width="1.2" stroke-dasharray="4 4" opacity="0.7"/>`;
  return out;
}

function progress(x, y, w, pct, h = 10) {
  return rect(x, y, w, h, C.track, h / 2) + rect(x, y, Math.max(pct > 0 ? h : 0, Math.min(1, pct) * w), h, 'url(#bar)', h / 2);
}

// A ring split by type, as a donut of arcs.
function donut(cx, cy, r, sw, parts) {
  const total = parts.reduce((a, p) => a + p.v, 0);
  const circ = 2 * Math.PI * r;
  if (!total) return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.track}" stroke-width="${sw}"/>`;
  let at = 0;
  return parts.filter(p => p.v > 0).map(p => {
    const len = (p.v / total) * circ;
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${p.color}" stroke-width="${sw}" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`;
    at += len;
    return seg;
  }).join('');
}

/* ---------- the sheet ---------- */

function svg(s, today, opts = {}) {
  const f = facts(s, today, opts);
  const m = (x, d = 0) => FP.money(x, f.jur, d);
  const pct = x => `${(x * 100).toFixed(1)}%`;
  let out = '';
  let y = 0;

  // Header
  out += `<line x1="${PAD}" x2="${PAD + 28}" y1="${66}" y2="${66}" stroke="${C.accent}" stroke-width="1.5"/>`;
  out += label(PAD + 40, 71, f.final ? 'Month-end report' : `Current update · as of ${dayLabel(today)}`, { fill: C.accent });
  out += text(PAD, 132, monthLabel(f.month), { size: 54, weight: 500, fill: C.heading, ls: -0.5, family: 'Fraunces' });
  out += label(W - PAD, 71, f.couple ? `${f.names[0]} & ${f.names[1]}` : f.names[0], { anchor: 'end' });
  const under = f.diff >= 0;
  out += text(W - PAD, 128, m(Math.abs(f.diff)), { size: 38, weight: 600, fill: under ? C.good : C.critical, anchor: 'end' });
  out += label(W - PAD, 154, f.final ? (under ? 'Under the plan' : 'Over the plan') : (under ? 'Left to spend' : 'Over the plan so far'), { anchor: 'end' });
  y = 200;

  // Four headline numbers, each with a small picture underneath
  const colW = (W - PAD * 2) / 4, sw = colW - 44;
  const stats = [
    { k: 'Spent', v: m(f.sm.spent), sub: `of ${m(f.sm.target)} planned`, pic: (x, yy) => spark(f, x, yy, sw, 54) },
    f.final
      ? { k: 'Daily average', v: m(f.ds.average), sub: `budget ${m(f.ds.perDay)} a day`, pic: (x, yy) => bars(f, x, yy, sw, 54) }
      : { k: 'Allowance', v: `${m(f.sm.perDayLeft)}`, sub: `a day for ${f.sm.daysLeft} day${f.sm.daysLeft === 1 ? '' : 's'}`, pic: (x, yy) => bars(f, x, yy, sw, 54) },
    { k: 'Into goals', v: m(f.goalsIn), sub: `${m(f.goalsSaved)} saved in total`, pic: (x, yy) => progress(x, yy + 30, sw, f.goalsTarget ? f.goalsSaved / f.goalsTarget : 0, 12) },
    f.final
      ? { k: 'No-spend days', v: String(f.ds.noSpendDays), sub: `${f.ds.overDays} over the daily budget`, pic: (x, yy) => strip(f, x, yy + 22, sw, 22) }
      : { k: 'On this pace', v: m(f.sm.projected), sub: f.sm.projected > f.sm.target ? `${m(f.sm.projected - f.sm.target)} over by month end` : `${m(f.sm.target - f.sm.projected)} under by month end`, pic: (x, yy) => strip(f, x, yy + 22, sw, 22) }
  ];
  stats.forEach((st, i) => {
    const x = PAD + i * colW;
    out += label(x, y, st.k);
    out += text(x, y + 48, st.v, { size: 38, weight: 500, fill: C.ink, ls: -0.5 });
    out += text(x, y + 76, st.sub, { size: 15, fill: C.muted });
    out += st.pic(x, y + 96);
  });
  y += 180;
  out += hline(PAD, W - PAD, y);
  y += 48;

  // Where it went (ranked) | By type (donut)
  const leftW = 640, top = f.top.slice(0, 6), maxShare = top.length ? top[0].spent / (f.sm.spent || 1) : 1;
  out += label(PAD, y, 'Where it went') + label(PAD + leftW, y, '% of spending', { anchor: 'end' });
  top.forEach((it, i) => {
    const ry = y + 46 + i * 46, share = it.spent / (f.sm.spent || 1);
    out += text(PAD, ry, `${i + 1}.`, { size: 18, weight: 600, fill: C.muted });
    out += text(PAD + 36, ry, clip(it.name, 27), { size: 18, weight: 600, fill: C.ink, ls: 0.3 });
    out += rect(PAD + 330, ry - 16, Math.max(6, (share / maxShare) * 120), 20, mix(C.accent, C.mint, i / Math.max(1, top.length - 1)), 2);
    out += text(PAD + 470, ry, pct(share), { size: 18, weight: 500, fill: C.ink2 });
    out += text(PAD + leftW, ry, m(it.spent), { size: 18, weight: 500, fill: C.ink, anchor: 'end' });
  });
  if (!top.length) out += text(PAD, y + 46, 'Nothing logged this month yet.', { size: 17, fill: C.muted });

  const rx = PAD + leftW + 60, cx = rx + 84, cy = y + 140;
  out += label(rx, y, 'By type');
  const parts = TYPES.map(([k, l, color]) => ({ k, l, color, v: f.sm.byType[k] || 0 }));
  out += donut(cx, cy, 78, 30, parts);
  const tot = parts.reduce((a, p) => a + p.v, 0) || 1;
  parts.forEach((p, i) => {
    const ly = y + 58 + i * 64, lx = cx + 112;
    out += rect(lx, ly - 15, 13, 13, p.color, 2);
    out += text(lx + 24, ly, pct(p.v / tot), { size: 24, weight: 600, fill: C.ink });
    out += label(lx + 24, ly + 22, `${p.l} · ${m(p.v)}`, { size: 11, ls: 1.6 });
  });
  y += Math.max(46 + Math.max(1, top.length) * 46, 260) + 14;

  if (f.couple) {
    out += hline(PAD, W - PAD, y);
    y += 44;
    const a = f.sm.byPerson.a, b = f.sm.byPerson.b, t = a + b || 1;
    out += label(PAD, y, 'Who logged');
    out += text(PAD + 220, y + 2, `${f.names[0]}  ${m(a)}`, { size: 20, weight: 600 });
    out += text(W - PAD, y + 2, `${m(b)}  ${f.names[1]}`, { size: 20, weight: 600, anchor: 'end' });
    const bx = PAD + 220, bw = W - PAD - bx;
    out += rect(bx, y + 18, bw, 10, C.track, 5) + rect(bx, y + 18, (a / t) * bw, 10, C.accent, 5) + rect(bx + (a / t) * bw, y + 18, (b / t) * bw, 10, C.mint, 5);
    y += 56;
  }

  // Goals
  const goals = f.goals.slice(0, 6);
  if (goals.length) {
    out += hline(PAD, W - PAD, y);
    y += 48;
    out += label(PAD, y, 'Goals') + label(W - PAD, y, f.final ? 'Added this month' : 'Added so far this month', { anchor: 'end' });
    goals.forEach((g, i) => {
      const gy = y + 46 + i * 50;
      out += text(PAD, gy, clip(g.name, 24), { size: 18, weight: 600 });
      out += progress(PAD + 330, gy - 11, 380, g.pct, 10);
      out += text(PAD + 730, gy, `${Math.round(g.pct * 100)}%`, { size: 18, weight: 600, fill: g.done ? C.good : g.onTrack ? C.accent : C.critical });
      out += text(PAD + 800, gy, `${m(g.saved)} of ${m(g.target)}`, { size: 15, fill: C.muted });
      out += text(W - PAD, gy, g.added ? `${g.added > 0 ? '+' : '−'}${m(Math.abs(g.added))}` : '–', { size: 18, weight: 500, fill: g.added > 0 ? C.good : C.muted, anchor: 'end' });
    });
    y += 46 + goals.length * 50 - 10;
  }

  // Watch: items over their monthly target
  if (f.over.length) {
    y += 22;
    const line = f.over.slice(0, 3).map(x => `${clip(x.name, 24)} +${m(x.spent - x.target)}`).join('   ·   ');
    out += `<rect x="${PAD}" y="${y}" width="${W - PAD * 2}" height="60" rx="12" fill="${C.blushSoft}" stroke="${C.blush}"/>`;
    out += label(PAD + 24, y + 36, 'Over target', { fill: C.critical });
    out += text(PAD + 200, y + 36, line, { size: 16, weight: 500, fill: C.ink });
    y += 60;
  }

  // Footer
  y += 40;
  out += hline(PAD, W - PAD, y);
  y += 34;
  out += label(PAD, y, 'Surplus', { fill: C.accent, size: 12 });
  out += text(W - PAD, y, `Made ${dayLabel(today)} · estimates for planning`, { size: 13, fill: C.muted, anchor: 'end' });
  const h = y + 40;

  const defs = `<defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.sky}"/><stop offset="1" stop-color="${C.bg}"/></linearGradient>
    <linearGradient id="area" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a7bcec"/><stop offset="1" stop-color="#a9e4e0"/></linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${C.accent}"/><stop offset="1" stop-color="${C.mint}"/></linearGradient>
  </defs>`;
  return {
    facts: f,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}">${defs}` +
      `${rect(0, 0, W, h, C.bg, 0)}<rect x="0" y="0" width="${W}" height="320" fill="url(#sky)"/>${out}</svg>`
  };
}

// { name, data } for a Discord attachment, or null (charts off or rendering failed).
function image(s, today, opts = {}) {
  if (String(process.env.CHARTS || 'on').toLowerCase() === 'off') return null;
  try { return { name: 'summary.png', data: charts.render(svg(s, today, opts).svg, W) }; } catch (e) { console.error('summary sheet:', e.message); return null; }
}

module.exports = { svg, image, facts, prevMonth, monthLabel };
