// Decides which scheduled notifications are due. Pure: the caller sends them and records the keys.
const FP = require('./engine');
const msg = require('./messages');

const DEADLINE_DAYS = [30, 14, 7, 1];

function paydayList(state, meta = {}) {
  return FP.paydayList((state.settings || {}).paydays || meta.paydayDay || 31);
}

function mentionsFor(meta) {
  return Object.keys(meta.people || {}).map(id => `<@${id}>`).join(' ');
}

/**
 * @returns {{key: string, kind: string, payload: object}[]}
 */
function due(state, meta, now = new Date()) {
  const p = FP.localParts(now, meta.timezone);
  const out = [];
  const sent = meta.sent || {};
  const add = (key, kind, build) => { if (!sent[key]) out.push({ key, kind, payload: build() }); };
  const hasPlan = (state.expenses || []).length > 0;

  // Evening nudge, only if nothing was logged today.
  if (p.h >= meta.nudgeHour && !(state.transactions || []).some(t => t.date === p.date)) {
    add(`nudge:${p.date}`, 'nudge', () => msg.nudge(state, p.date, mentionsFor(meta)));
  }
  if (!hasPlan) return out;

  // Morning update (default 08:00; /setup daily:false turns it off)
  if (meta.dailyOn !== false && p.h >= (meta.dailyHour == null ? 8 : meta.dailyHour)) {
    add(`daily:${p.date}`, 'daily', () => msg.daily(state, p.date));
  }
  if (p.dow === meta.weeklyDay && p.h >= meta.weeklyHour) {
    add(`weekly:${FP.weekKey(p.date)}`, 'weekly', () => msg.weekly(state, p.date));
    // Your household data only: no bot settings or keys.
    if (meta.weeklyBackup) add(`backup:${FP.weekKey(p.date)}`, 'backup', () => ({
      content: `🛟 Weekly backup: ${(state.transactions || []).length} entries, ${(state.goals || []).length} goals. Keep this message; to restore, run \`/sync\` with this file.`,
      files: [{ name: `surplus-backup-${p.date}.json`, data: Buffer.from(JSON.stringify(state, null, 1)) }]
    }));
  }
  // Paydays: once or twice a month (e.g. "15,30"); 30 or 31 means the month's last day.
  const days = paydayList(state, meta);
  days.forEach((d, i) => {
    if (p.d === Math.min(d, FP.daysInMonth(p.month)) && p.h >= meta.paydayHour) {
      add(`payday:${p.month}:${d}`, 'payday', () => msg.payday(state, p.date, { index: i, count: days.length, day: d }));
    }
  });
  if (p.d === FP.daysInMonth(p.month) && p.h >= 20) {
    add(`monthend:${p.month}`, 'monthend', () => msg.monthEnd(state, p.date));
  }
  const plan = FP.buildPlan(state);
  if (plan.taxPlan.voluntaryTotal > 0 && p.h >= 10) {
    const dl = FP.RULES[FP.jur(state.profile)].deadline;
    const end = Date.UTC(p.y, dl.month, dl.day);
    const days = Math.round((end - Date.UTC(p.y, p.m - 1, p.d)) / 86400000);
    if (DEADLINE_DAYS.includes(days)) add(`deadline:${p.y}:${days}`, 'deadline', () => msg.deadline(state, days));
  }
  return out;
}

module.exports = { due, mentionsFor, paydayList, DEADLINE_DAYS };
