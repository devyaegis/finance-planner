// Discord messages for goal strategy (/goalplan, /priority) and investments
// (/stock, /watch, /invest). Pure: (state, data) -> message payload.
const FP = require('./engine');
const msg = require('./messages');
const charts = require('./charts');

const money = (s, x) => msg.money(s, x);
const pct = (x, d = 1) => (x == null ? '–' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(d)}%`);
const fmtMonth = m => (m ? new Date(`${m}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');
const qmoney = (q, x) => (x == null ? '–' : q.currency === 'PHP' ? `₱${(+x).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : `${q.currency === 'USD' ? '$' : `${q.currency} `}${(+x).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const clip = (t, n = 1024) => (t.length > n ? t.slice(0, n - 1) + '…' : t) || '–';

/* ---------- goals ---------- */

function goalPlan(s, today) {
  const plan = FP.buildPlan(s);
  const cmp = FP.compareStrategies(s, plan, today);
  const cur = cmp.current;
  const fx = FP.goalFixes(s, plan, today, cur);
  const years = FP.goalsByYear(s, plan, today, cur);
  if (!years.length) return { content: 'No goals in progress. Add one with `/entry` → New goal, or paste a product link.' };
  const imp = g => (g.importance === 'need' ? ' 🔴' : g.importance === 'nice' ? ' ⚪' : '');
  const fields = [];
  fields.push({ name: '📅 By year', value: clip(years.map(y => `**${y.year}**: ${y.goals.map(g => `${g.name}${imp(g)}`).join(', ')}\n${money(s, y.need)} still needed${y.perMonth ? ` · ${money(s, y.perMonth)}/month` : ''} · ${y.late ? `⚠️ ${y.late} late` : '✅ on time'}`).join('\n')) });
  fields.push({ name: '⚖️ Rules compared', value: clip(cmp.results.map(r => {
    const late = r.rows.filter(x => x.remaining > 0.5 && x.late > 0);
    return `${r.strategy === cur ? '▶️' : '▫️'} **${FP.STRATEGIES[r.strategy].short}**${r.strategy === cmp.best ? ' (best fit)' : ''}: ${late.length ? `late: ${late.map(x => `${x.name} +${x.late >= 120 ? '10y' : x.late + 'mo'}`).join(', ')}` : 'all on time'}`;
  }).join('\n')) });
  if (fx.perGoal.length) {
    fields.push({ name: '🛠️ To get everything on time', value: clip(fx.perGoal.map(f => `• **${f.name}** lands ${f.newDate ? fmtMonth(f.newDate) : 'much later'} (wanted ${fmtMonth(f.date)}): move it to ${f.newDate ? fmtMonth(f.newDate) : 'later'}${f.targetThatFits > 0 ? `, or lower it to ${money(s, f.targetThatFits)}` : ''}`).join('\n') + `\n• Or put about **${money(s, fx.extraMonthly)}/month more** toward goals.`) });
  }
  const buttons = Object.keys(FP.STRATEGIES).filter(k => k !== cur).slice(0, 4).map(k => ({ type: 2, style: k === cmp.best ? 1 : 2, label: `Use: ${FP.STRATEGIES[k].short}`, custom_id: `gstrat:${k}` }));
  return {
    embeds: [{
      title: '🎯 Which goal first?',
      description: `About **${money(s, cmp.capacity.monthly)}/month** can go to goals${cmp.capacity.source === 'yours' ? ' (your amount)' : ''}.\nUsing **${FP.STRATEGIES[cur].label}**: ${FP.STRATEGIES[cur].how}\n🔴 need · ⚪ nice to have (set with \`/priority\`)`,
      color: fx.perGoal.length ? 0xe8a70b : 0x22a559, fields
    }],
    components: buttons.length ? [{ type: 1, components: buttons }] : []
  };
}

function setStrategy(store, key) {
  if (!FP.STRATEGIES[key]) return 'Unknown rule.';
  store.state.settings.goalStrategy = key;
  store.state.updatedAt = new Date().toISOString();
  store.save();
  return `✅ Now prioritising goals by **${FP.STRATEGIES[key].label}**. The plan and the website follow this order.`;
}

function setImportance(store, goalId, level) {
  const g = (store.state.goals || []).find(x => x.id === goalId) || FP.findGoal(store.state, goalId);
  if (!g) return { content: 'No goal by that name.', ephemeral: true };
  if (!FP.IMPORTANCE[level]) return { content: 'Pick need, want or nice to have.', ephemeral: true };
  g.importance = level;
  store.state.updatedAt = new Date().toISOString();
  store.save();
  return { content: `**${g.name}** is now **${FP.IMPORTANCE[level].label}**. ${level === 'need' ? 'It gets funded before wants with the default rule.' : ''} See \`/goalplan\` for the effect.` };
}

/* ---------- investments ---------- */

function stock(s, q) {
  if (!q || q.error) return { content: `Couldn't get prices for that: ${q ? q.error : 'unknown symbol'}. Try a PSE code (BDO, ALI), a US ticker (VOO, AAPL) or PSEI.`, ephemeral: true };
  const a = q.analysis || {};
  const sc = q.score;
  const lines = [
    `**Price** ${qmoney(q, a.price)}${a.change1d != null ? ` (${pct(a.change1d)} today)` : ''}${a.high52 ? ` · 1-yr range ${qmoney(q, a.low52)}–${qmoney(q, a.high52)}` : ''}`,
    `**Return** 1 mo ${pct(a.ret1m)} · 3 mo ${pct(a.ret3m)} · 1 yr ${pct(a.ret1y)}${a.ytd != null ? ` · YTD ${pct(a.ytd)}` : ''}`,
    `**Risk** volatility ${a.vol ? Math.round(a.vol * 100) + '%/yr' : '–'} · worst drop ${a.maxDrawdown != null ? Math.round(a.maxDrawdown * 100) + '%' : '–'} · Sharpe ${a.sharpe != null ? a.sharpe.toFixed(2) : '–'}${a.beta != null ? ` · beta ${a.beta.toFixed(2)} vs ${q.benchmark}` : ''}`,
    `**Trend** ${a.trend || 'building history'}${a.rsi != null ? ` · RSI ${Math.round(a.rsi)}` : ''}`,
    sc ? `**Score ${sc.total}/100 (${sc.label})**: momentum ${Math.round(sc.parts.momentum)}, risk-adjusted ${Math.round(sc.parts.sharpe)}, trend ${Math.round(sc.parts.trend)}, pain ${Math.round(sc.parts.pain)} (each /25)` : '_Score needs about 30 prices of history._'
  ];
  if (a.flags && a.flags.length) lines.push(a.flags.map(f => `${f.tone === 'good' ? '🟢' : f.tone === 'warning' ? '🟠' : '⚪'} ${f.text}`).join('\n'));
  const watched = ((s.investments || {}).watchlist || []).map(x => x.toUpperCase()).includes(q.symbol) || ((s.investments || {}).watchlist || []).map(x => x.toUpperCase()).includes((q.requested || '').toUpperCase());
  return msg.withChart({
    embeds: [{ title: `📈 ${q.symbol} · ${q.name || ''}`.slice(0, 250), description: lines.join('\n'), color: sc ? (sc.total >= 70 ? 0x22a559 : sc.total >= 50 ? 0x3987e5 : sc.total >= 30 ? 0xe8a70b : 0xe5484d) : 0x949ba4,
      footer: { text: `${q.source === 'pse' ? 'PSE via Phisix' : 'Yahoo Finance'} · ${a.points || 0} prices. ${FP.invest.DISCLAIMER}`.slice(0, 2048) } }],
    components: watched ? [] : [{ type: 1, components: [{ type: 2, style: 2, label: `Watch ${q.symbol}`, emoji: { name: '👀' }, custom_id: `watch:add:${q.symbol}` }] }]
  }, charts.stock(q));
}

function watchChange(store, action, symbol) {
  const inv = store.state.investments = store.state.investments || { watchlist: [], holdings: [] };
  const sym = String(symbol || '').trim().toUpperCase().replace(/^PSE:/, '');
  if (!/^[\^A-Z0-9.=\-]{1,20}$/.test(sym)) return 'Give a symbol, like BDO, VOO or AAPL.';
  const has = inv.watchlist.map(x => x.toUpperCase()).includes(sym);
  if (action === 'add') { if (!has) inv.watchlist.push(sym); }
  else inv.watchlist = inv.watchlist.filter(x => x.toUpperCase() !== sym);
  store.state.updatedAt = new Date().toISOString();
  store.save();
  return action === 'add' ? `👀 Watching **${sym}**${has ? ' (already was)' : ''}. See it with \`/invest\` or on the website's Investments tab.` : `Stopped watching **${sym}**.`;
}

function invest(s, quotes, fx) {
  const plan = FP.buildPlan(s);
  const r = FP.invest.readiness(s, plan);
  const inv = s.investments || { watchlist: [], holdings: [] };
  const rows = inv.watchlist.map(sym => quotes[sym.toUpperCase()]).filter(Boolean)
    .sort((a, b) => ((b.score && b.score.total) ?? -1) - ((a.score && a.score.total) ?? -1));
  const fields = [];
  fields.push({ name: '🧭 Before you buy', value: clip([`Your plan puts about **${money(s, r.investMonthly)}/month** into investments.`, ...r.notes.map(n => `${n.tone === 'critical' ? '🔴' : '🟠'} ${n.text}`), r.notes.length ? '' : '🟢 Emergency fund full, no high-interest debt.'].filter(Boolean).join('\n')) });
  if (rows.length) {
    fields.push({ name: '👀 Watchlist, by score', value: clip(rows.map(q => {
      const a = q.analysis || {};
      if (q.error || !a.price) return `**${q.symbol}**: ${q.error || 'loading…'}`;
      return `**${q.symbol}** ${qmoney(q, a.price)} · 1 yr ${pct(a.ret1y)} · ${a.trend || '–'} · ${q.score ? `**${q.score.total}** ${q.score.label}` : 'needs history'}`;
    }).join('\n')) });
  } else fields.push({ name: '👀 Watchlist', value: 'Empty. Add with `/watch add BDO`.' });
  if (inv.holdings.length) {
    const prices = {};
    for (const h of inv.holdings) { const q = quotes[h.symbol.toUpperCase()]; if (q && q.analysis) prices[h.symbol] = { price: q.analysis.price, currency: q.currency, kind: q.kind }; }
    const pf = FP.invest.portfolio(inv.holdings, prices, fx || {});
    fields.push({ name: '💼 What you own', value: clip(`${pf.rows.map(x => `**${x.symbol}** ${x.value != null ? money(s, x.value) : '–'} (${Math.round(x.weight * 100)}%)${x.gainPct != null ? ` ${pct(x.gainPct)}` : ''}`).join('\n')}\nTotal **${money(s, pf.total)}**${pf.cost ? ` · ${pf.total - pf.cost >= 0 ? '+' : '−'}${money(s, Math.abs(pf.total - pf.cost))}` : ''}${pf.warnings.length ? '\n' + pf.warnings.map(w => `🟠 ${w}`).join('\n') : ''}`) });
  }
  return { embeds: [{ title: '📊 Investments', color: 0x3987e5, fields, footer: { text: FP.invest.DISCLAIMER } }] };
}

module.exports = { goalPlan, setStrategy, setImportance, stock, watchChange, invest };
