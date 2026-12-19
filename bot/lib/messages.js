// Builds every message the bot sends. Pure: (state, facts) -> Discord payload objects.
const FP = require('./engine');
const charts = require('./charts');
const sheet = require('./sheet');

// Attach a chart image to an embed payload (skipped if charts are off or fail).
function withChart(payload, img) {
  if (!img) return payload;
  payload.embeds[0].image = { url: `attachment://${img.name}` };
  payload.files = (payload.files || []).concat(img);
  return payload;
}

const COLORS = { good: 0x0ca30c, warning: 0xfab219, critical: 0xd03b3b, info: 0x0d6a57 };

const jur = s => FP.jur(s.profile);
const money = (s, x, d = 0) => FP.money(x, jur(s), d);
const names = s => FP.person(s).names;
const couple = s => !!(s.household && s.household.couple);
const nameOf = (s, by) => names(s)[by === 'b' ? 1 : 0];
const itemName = (s, id) => (s.expenses.find(e => e.id === id) || {}).name || 'Uncategorised';

function bar(pct, width = 10) {
  const n = Math.max(0, Math.min(width, Math.round((pct || 0) * width)));
  return '▰'.repeat(n) + '▱'.repeat(width - n);
}

function statusWord(st) {
  return { good: 'on track', warning: 'running hot', critical: 'over target' }[st];
}

function monthName(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
}

// Reply after an entry is logged.
function logged(s, tx, today) {
  const sm = FP.monthSummary(s, tx.date.slice(0, 7), today);
  const it = sm.items.find(x => x.id === tx.expenseId);
  let line = `Logged **${money(s, tx.amount, 2)}** to **${itemName(s, tx.expenseId)}**`;
  if (couple(s)) line += ` for ${nameOf(s, tx.by)}`;
  if (tx.date !== today) line += ` on ${tx.date}`;
  line += '.';
  if (it && it.target) {
    line += it.spent > it.target + 0.5
      ? ` That item is ${money(s, it.spent - it.target)} over its ${money(s, it.target)} target.`
      : ` ${money(s, it.target - it.spent)} left of ${money(s, it.target)} this month.`;
  } else if (!tx.expenseId) {
    line += ' Pick a budget item next time (or fix it in the app) so it counts against the plan.';
  }
  return line;
}

// Alert when an item crosses 80% or 100% of its monthly target.
function threshold(s, item, t, mention) {
  const over = t >= 1;
  return {
    content: mention || undefined,
    embeds: [{
      color: over ? COLORS.critical : COLORS.warning,
      title: over ? `${item.name} is over target` : `${item.name} is at ${Math.round(item.pct * 100)}%`,
      description: over
        ? `${money(s, item.spent)} spent against a ${money(s, item.target)} target this month. The plan protects essentials and lifestyle; anything extra here comes out of savings unless another flexible item gives way.`
        : `${money(s, item.spent)} of ${money(s, item.target)} used, with ${FP.monthSummary(s).daysLeft} days to go.`
    }]
  };
}

function goalLine(s, g) {
  const state = g.done ? '✅ reached' : g.onTrack ? 'on track' : g.fundedMonthly > 0 ? `behind: ${money(s, g.shortBy)}/month short` : 'not funded yet';
  const name = g.url ? `[${g.name}](<${g.url}>)` : g.name;
  const shop = g.shopPrice && Math.abs(g.shopPrice - g.target) >= 1 ? ` · now ${money(s, g.shopPrice)}${g.site ? ` on ${g.site}` : ''}` : '';
  return `${bar(g.pct)} **${name}** ${money(s, g.saved)} / ${money(s, g.target)} (${Math.round(g.pct * 100)}%, ${state})${shop}`;
}

// The morning update: spending, goal check, what you're saving for, what's coming up.
function daily(s, today) {
  const clip = (t, n = 1000) => (t.length > n ? t.slice(0, n - 1) + '…' : t) || '–';
  const sm = FP.monthSummary(s, null, today);
  const plan = FP.buildPlan(s);
  const yday = FP.shiftDate(today, -1);
  const yTx = (s.transactions || []).filter(t => t.date === yday);
  const yTotal = yTx.reduce((a, t) => a + (+t.amount || 0), 0);
  const fields = [];

  // 1. Spending
  const top = yTx.slice().sort((a, b) => b.amount - a.amount).slice(0, 3)
    .map(t => `${money(s, t.amount)} ${t.note || itemName(s, t.expenseId)}${couple(s) ? ` (${nameOf(s, t.by)})` : ''}`);
  const hot = sm.items.filter(x => x.target > 0 && x.status !== 'good').sort((a, b) => b.pct - a.pct).slice(0, 3)
    .map(x => `${x.name} ${Math.round(x.pct * 100)}%`);
  fields.push({
    name: '💸 Spending',
    value: clip([
      yTx.length ? `Yesterday: **${money(s, yTotal)}** across ${yTx.length} entr${yTx.length === 1 ? 'y' : 'ies'}: ${top.join(', ')}${yTx.length > 3 ? ', …' : ''}` : 'Yesterday: nothing logged. Type `jeep 13` here to log.',
      `This month: **${money(s, sm.spent)}** of ${money(s, sm.target)} (${Math.round(sm.pace * 100)}% of the month gone, ${statusWord(sm.status)})`,
      sm.daysLeft ? `Today's allowance: **${money(s, sm.perDayLeft)}** a day for ${sm.daysLeft} days` : '',
      hot.length ? `Running hot: ${hot.join(', ')}` : 'Every budget item is within target ✅'
    ].filter(Boolean).join('\n'))
  });

  // 2. Goal check: this month's progress against what each goal needs
  const month = today.slice(0, 7);
  const sum = FP.goalsSummary(s, plan, today);
  if (sum.goals.length) {
    const addedThisMonth = id => (s.goalTx || []).filter(t => t.goalId === id && String(t.date).startsWith(month)).reduce((a, t) => a + (+t.amount || 0), 0);
    const groups = FP.goalGroups(s, sum.goals);
    const text = groups.map(grp => (groups.length > 1 || couple(s) ? `**${grp.label}**\n` : '') + grp.goals.map(g => {
      const added = addedThisMonth(g.id);
      const need = g.fundedMonthly || g.requiredMonthly;
      const status = g.done ? '✅ reached' : g.onTrack ? 'on track' : `behind ${money(s, g.shortBy)}/mo`;
      const monthLine = g.done ? '' : ` · this month ${money(s, added)} of ${money(s, need)}`;
      return `${bar(g.pct, 8)} ${g.name} ${Math.round(g.pct * 100)}% · ${status}${monthLine}`;
    }).join('\n')).join('\n');
    fields.push({ name: '🎯 Goal check', value: clip(text) });

    // 3. What you're saving for: countdowns, nearest first
    const upcoming = sum.goals.filter(g => !g.done && g.monthsLeft).sort((a, b) => a.monthsLeft - b.monthsLeft).slice(0, 4).map(g => {
      const src = s.goals.find(x => x.id === g.id) || {};
      const who = couple(s) ? (src.owner === 'a' ? ` (${names(s)[0]})` : src.owner === 'b' ? ` (${names(s)[1]})` : ' (together)') : '';
      const nextMs = [0.25, 0.5, 0.75, 1].find(m => g.pct < m);
      return `• **${g.name}**${who}: ${g.monthsLeft} month${g.monthsLeft === 1 ? '' : 's'} to go, ${money(s, g.remaining)} left${nextMs ? ` · ${money(s, Math.max(0, nextMs * g.target - g.saved))} to the ${Math.round(nextMs * 100)}% mark` : ''}`;
    });
    if (upcoming.length) fields.push({ name: '🌟 Saving for', value: clip(upcoming.join('\n')) });
  }

  // 4. Coming up
  const soon = [];
  const pay = FP.nextPayday((s.settings || {}).paydays, today);
  if (pay) {
    const count = FP.paydayList((s.settings || {}).paydays).length;
    const who = FP.whoPays(s, plan);
    soon.push(`📅 Payday ${pay.days === 0 ? '**today**' : `in **${pay.days} day${pay.days === 1 ? '' : 's'}**`} (${pay.date})${who ? `: joint account ${who.members.map(m => `${m.name} ${money(s, m.jointShare / 12 / count)}`).join(', ')}` : ''}`);
  }
  for (const m of FP.members(FP.person(s))) {
    const f = FP.phPayslip ? FP.phPayslip(m.person).freelance : null;
    if (!f || !(f.quarterly > 0)) continue;
    const d = FP.freelanceDeadlines(today, f.method).find(x => x.days <= 30);
    if (d) soon.push(`🧾 ${couple(s) ? `${m.name}: ` : ''}BIR ${d.form} (${d.what}) due in ${d.days} day${d.days === 1 ? '' : 's'} (${d.date})${d.form === '1701Q' ? `, about ${money(s, f.quarterly)}` : ''}`);
  }
  const dl = FP.daysUntilDeadline(FP.jur(s.profile));
  if (plan.taxPlan.voluntaryTotal > 0 && dl.days <= 45) soon.push(`⏳ ${dl.days} days until ${dl.label}: ${dl.what}`);
  if (sm.daysLeft && sm.daysLeft <= 3) soon.push(`🗓️ Month ends in ${sm.daysLeft} day${sm.daysLeft === 1 ? '' : 's'}: record balances with \`/entry\` → Balances`);
  if (soon.length) fields.push({ name: '⏰ Coming up', value: clip(soon.join('\n')) });

  const dateLabel = new Date(today + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return withChart({ embeds: [{ color: COLORS[sm.status], title: `Daily update · ${dateLabel}`, fields }] }, charts.daily(s, today));
}

function goals(s, today) {
  const plan = FP.buildPlan(s);
  const sum = FP.goalsSummary(s, plan, today);
  if (!sum.goals.length) return { content: 'No savings goals yet. Add one with `/entry` → New goal, or on the website\'s Goals page.' };
  return withChart({
    embeds: [{
      color: sum.goals.every(g => g.onTrack || g.done) ? COLORS.good : COLORS.warning,
      title: 'Savings goals',
      description: `${money(s, sum.saved)} saved of ${money(s, sum.target)}. The plan sets aside **${money(s, sum.funded)}/month**; on-time needs ${money(s, sum.needed)}/month.\n` +
        (FP.strategyOf ? (() => { const sim = FP.simulateGoals(s, { monthly: FP.goalCapacity(s, plan).monthly, today }); return `Order: **${FP.STRATEGIES[FP.strategyOf(s)].short}**${sim.late.length ? ` · ⚠️ ${sim.late.map(r => r.name).join(', ')} would be late` : ' · all on time'} (\`/goalplan\` to compare)\n\n`; })() : '\n') +
        FP.goalGroups(s, sum.goals).map(grp => (couple(s) ? `**${grp.label}**\n` : '') + grp.goals.map(g => goalLine(s, g) + (g.done || !g.monthsLeft ? '' : `\n  ${money(s, g.requiredMonthly)}/month until ${FP.addMonths(today, g.monthsLeft - 1)}`)).join('\n')).join('\n\n')
    }]
  }, charts.goals(s, today));
}

function goalAdded(s, goal, r, today) {
  const g = FP.goalsSummary(s, FP.buildPlan(s), today).goals.find(x => x.id === goal.id);
  const verb = r.tx.amount >= 0 ? `Added **${money(s, r.tx.amount, 2)}** to` : `Took **${money(s, -r.tx.amount, 2)}** out of`;
  return `${verb} **${goal.name}**. ${goalLine(s, g)}`;
}

function goalMilestone(s, goal, m, mention) {
  const done = m >= 1;
  return {
    content: mention || undefined,
    embeds: [{
      color: done ? COLORS.good : COLORS.info,
      title: done ? `🎉 ${goal.name}: goal reached!` : `${goal.name} is ${Math.round(m * 100)}% there`,
      description: done
        ? `${money(s, FP.savedFor(s, goal))} saved. Enjoy it. The plan moves this goal's monthly amount to your next priority.`
        : `${money(s, FP.savedFor(s, goal))} of ${money(s, goal.target)} saved. Keep going.`
    }]
  };
}

function budget(s, today) {
  const sm = FP.monthSummary(s, null, today);
  const rows = sm.items.filter(x => x.target > 0 || x.spent > 0).sort((a, b) => (b.pct || 0) - (a.pct || 0)).slice(0, 12);
  const lines = rows.map(x => `${bar(x.target ? x.spent / x.target : 1)} **${x.name}** ${money(s, x.spent)} / ${money(s, x.target)}`);
  const desc = [
    `**${money(s, sm.spent)}** of **${money(s, sm.target)}** spent, ${Math.round(sm.pace * 100)}% of the way through the month (${statusWord(sm.status)}).`,
    sm.daysLeft ? `${money(s, sm.left)} left: about **${money(s, sm.perDayLeft)} a day** for ${sm.daysLeft} days.` : '',
    sm.projected > sm.target ? `On this pace you finish ${money(s, sm.projected - sm.target)} over.` : `On this pace you finish ${money(s, sm.target - sm.projected)} under.`,
    couple(s) ? `Logged: ${nameOf(s, 'a')} ${money(s, sm.byPerson.a)} · ${nameOf(s, 'b')} ${money(s, sm.byPerson.b)}` : ''
  ].filter(Boolean).join('\n');
  return withChart({
    embeds: [{
      color: COLORS[sm.status],
      title: `${monthName(sm.month)} spending`,
      description: `${desc}\n\n${lines.join('\n') || 'No budget items yet. Run `/start` to set up.'}`
    }]
  }, rows.length ? charts.budget(s, today) : null);
}

function planMoves(s) {
  const plan = FP.buildPlan(s);
  const moves = plan.steps.filter(x => !x.skipped && x.amount > 0).slice(0, 6)
    .map((x, i) => `${i + 1}. **${x.title}**: ${money(s, x.perMonth != null ? x.perMonth : x.amount / 12)}/month${x.taxSaved > 1 ? ` (saves ${money(s, x.taxSaved)} tax)` : ''}`);
  const who = FP.whoPays(s, plan);
  const d = FP.daysUntilDeadline(jur(s));
  const parts = [moves.join('\n') || 'No moves yet: spending is ahead of take-home pay, or the plan is empty.'];
  if (who) parts.push(`**Joint account each month**\n${who.members.map(m => `${m.name}: ${money(s, m.jointShare / 12)}, keeps ${money(s, m.left / 12)} personal`).join('\n')}`);
  if (plan.taxPlan.voluntaryTotal > 0) parts.push(`⏳ ${d.days} days until ${d.label}: ${d.what}.`);
  return { embeds: [{ color: COLORS.info, title: 'Your plan this year', description: parts.join('\n\n') }] };
}

function nudge(s, today, mentions) {
  const sm = FP.monthSummary(s, null, today);
  const st = FP.streak(s, today);
  return {
    content: `${mentions ? mentions + ' ' : ''}Nothing logged today yet. \`/log 12.50 lunch\` takes five seconds.` +
      (sm.daysLeft ? ` You have **${money(s, sm.perDayLeft)}** a day left for the month.` : '') +
      (st > 1 ? ` Log something to keep your ${st}-day streak.` : '')
  };
}

function weekly(s, today) {
  const start = FP.shiftDate(today, -6);
  const week = (s.transactions || []).filter(t => t.date >= start && t.date <= today);
  const total = week.reduce((a, t) => a + (+t.amount || 0), 0);
  const sm = FP.monthSummary(s, null, today);
  const hot = sm.items.filter(x => x.status !== 'good' && x.target > 0).slice(0, 3);
  const by = { a: 0, b: 0 };
  for (const t of week) by[t.by === 'b' ? 'b' : 'a'] += +t.amount || 0;
  const lines = [
    `**${money(s, total)}** logged in the last 7 days across ${week.length} entries.`,
    `Month so far: ${money(s, sm.spent)} of ${money(s, sm.target)} (${statusWord(sm.status)}).`,
    hot.length ? `Watch: ${hot.map(x => `${x.name} ${Math.round(x.pct * 100)}%`).join(', ')}.` : 'Every budget item is within target. 👏',
    couple(s) ? `${nameOf(s, 'a')} logged ${money(s, by.a)}, ${nameOf(s, 'b')} ${money(s, by.b)}.` : '',
    `Logging streak: ${FP.streak(s, today)} days.`,
    (() => {
      const behind = FP.goalsSummary ? FP.goalsSummary(s, FP.buildPlan(s), today).goals.filter(g => !g.done && !g.onTrack) : [];
      return behind.length ? `Goals behind: ${behind.map(g => g.name).join(', ')}. See \`/goals\`.` : '';
    })()
  ].filter(Boolean);
  return { embeds: [{ color: COLORS[sm.status], title: 'Weekly check-in', description: lines.join('\n') }] };
}

const ordinal = d => FP.paydayLabel(d);

// Payday: with two paydays a month, each message carries half of the month's moves.
function payday(s, today, { index = 0, count = 1, day } = {}) {
  const plan = FP.buildPlan(s);
  const who = FP.whoPays(s, plan);
  const per = x => money(s, x / 12 / count);
  const keys = { srs: 'SRS', cpfTopUp: 'CPF top-up', pera: 'PERA', k401: '401(k)', tradIra: 'Traditional IRA', rothIra: 'Roth IRA', hsa: 'HSA' };
  const contribs = Object.entries(plan.contribs).filter(([, v]) => v > 0).map(([k, v]) => {
    const base = k.replace(/_b$/, '');
    const whose = couple(s) ? ` (${nameOf(s, k.endsWith('_b') ? 'b' : 'a')})` : '';
    return `• ${keys[base] || base}${whose}: ${per(v)}`;
  });
  const parts = [];
  if (count > 1) parts.push(`_Payday ${index + 1} of ${count} this month: these are half of the month's amounts._`);
  if (who) parts.push(`**Move to the joint account**\n${who.members.map(m => `• ${m.name}: ${per(m.jointShare)}`).join('\n')}`);
  if (contribs.length) parts.push(`**Tax-advantaged savings**\n${contribs.join('\n')}`);
  const goalSteps = plan.steps.filter(x => x.goalId && x.amount > 0);
  if (goalSteps.length) parts.push(`**Savings goals**\n${goalSteps.map(x => `• ${x.title.replace(/^Save for /, '')}: ${money(s, (x.perMonth != null ? x.perMonth : x.amount / 12) / count)}`).join('\n')}\nRecord it with \`/goal\` or \`/entry\` once it's moved.`);
  const invest = plan.allocs.filter(a => a.bucket === 'taxable').reduce((a, x) => a + x.amount, 0);
  if (invest > 0) parts.push(`**Invest**: ${per(invest)} into your index funds.`);
  // Freelancers: put the quarterly tax aside from each payday.
  const free = FP.members(FP.person(s)).map(m => ({ name: m.name, f: FP.phPayslip ? FP.phPayslip(m.person).freelance : null })).filter(x => x.f && x.f.setAsideMonthly > 0);
  if (free.length) parts.push(`**Freelance tax set-aside**\n${free.map(x => `• ${couple(s) ? x.name : 'You'}: ${money(s, x.f.setAsideMonthly / count)} (${x.f.method === 'eight' ? '8%' : 'graduated'}; ${money(s, x.f.quarterly)} due each quarter)`).join('\n')}`);
  if (index === count - 1) parts.push('Then record balances with `/entry` → Balances (the monthly check-in).');
  const title = `Payday${day ? ` (${ordinal(day)})` : ''}: ${monthName(today.slice(0, 7))}`;
  return { embeds: [{ color: COLORS.info, title, description: parts.join('\n\n') }] };
}

function monthEnd(s, today) {
  const sm = FP.monthSummary(s, today.slice(0, 7), today);
  const diff = sm.target - sm.spent;
  return withChart({
    embeds: [{
      color: diff >= 0 ? COLORS.good : COLORS.critical,
      title: `${monthName(sm.month)} wrap-up`,
      description: diff >= 0
        ? `You spent ${money(s, sm.spent)}, **${money(s, diff)} under** the plan's target. Consider moving that into savings before it gets spent.`
        : `You spent ${money(s, sm.spent)}, **${money(s, -diff)} over** the plan's target. Biggest overruns: ${sm.items.filter(x => x.spent > x.target + 0.5).sort((a, b) => (b.spent - b.target) - (a.spent - a.target)).slice(0, 3).map(x => `${x.name} (+${money(s, x.spent - x.target)})`).join(', ') || 'none'}.`
    }]
  }, sheet.image(s, today));
}

// The summary sheet on request: this month so far, or a finished month (`month` = 'YYYY-MM').
function summary(s, today, { month } = {}) {
  const f = sheet.facts(s, today, { month });
  const sm = f.sm;
  const lines = f.final
    ? [`Spent **${money(s, sm.spent)}** of ${money(s, sm.target)}: **${money(s, Math.abs(f.diff))} ${f.diff >= 0 ? 'under' : 'over'}** the plan.`]
    : [`**${money(s, sm.spent)}** of ${money(s, sm.target)} spent, ${Math.round(sm.pace * 100)}% of the way through the month (${statusWord(sm.status)}).`,
      sm.daysLeft ? `${money(s, Math.max(0, sm.left))} left: about **${money(s, sm.perDayLeft)} a day** for ${sm.daysLeft} day${sm.daysLeft === 1 ? '' : 's'}.` : ''];
  if (f.goals.length) lines.push(`${money(s, f.goalsIn)} went into goals${f.final ? '' : ' so far'} this month.`);
  if (f.over.length) lines.push(`Over target: ${f.over.slice(0, 3).map(x => `${x.name} (+${money(s, x.spent - x.target)})`).join(', ')}.`);
  return withChart({
    embeds: [{
      color: f.final ? (f.diff >= 0 ? COLORS.good : COLORS.critical) : COLORS[sm.status],
      title: `${sheet.monthLabel(f.month)} · ${f.final ? 'summary' : 'so far'}`,
      description: lines.filter(Boolean).join('\n')
    }]
  }, sheet.image(s, today, { month }));
}

function deadline(s, days) {
  const plan = FP.buildPlan(s);
  const d = FP.daysUntilDeadline(jur(s));
  return {
    embeds: [{
      color: days <= 7 ? COLORS.critical : COLORS.warning,
      title: `${days} day${days === 1 ? '' : 's'} until ${d.label}`,
      description: `Last chance for ${d.what}. The plan puts **${money(s, plan.taxPlan.voluntaryTotal)}** into tax-advantaged accounts this year, saving about **${money(s, plan.taxSaved)}** in tax. Check what you've already contributed and top up the difference.`
    }]
  };
}

module.exports = { withChart, daily, goals, goalAdded, goalMilestone, goalLine, bar, logged, threshold, budget, planMoves, nudge, weekly, payday, monthEnd, summary, deadline, COLORS, money, itemName, nameOf };
