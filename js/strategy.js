/* Goal strategy: when several goals compete for the same money, which goes first?
   Simulates the months ahead under a few prioritising rules, shows when each goal
   would be reached, recommends the rule that keeps the important ones on time, and
   says what would fix the late ones. Also builds one partner's own view of the
   household for the Future tab. */
(function (FP) {
  'use strict';

  // How much a goal matters. Missing a "need" by a month costs far more than a "nice".
  const IMPORTANCE = {
    need: { label: 'Need', weight: 10, rank: 0, hint: 'Has to happen on time: tuition, a wedding date, a deposit' },
    want: { label: 'Want', weight: 3, rank: 1, hint: 'Would really like it on time' },
    nice: { label: 'Nice to have', weight: 1, rank: 2, hint: 'Fine if it slips' }
  };
  const imp = g => IMPORTANCE[g.importance] ? g.importance : 'want';

  const STRATEGIES = {
    needs: { label: 'Needs first, then soonest', short: 'Needs first', how: 'Needs get funded first, then wants, then nice-to-haves; within each, the one due soonest goes first. Leftover money speeds up the next in line.' },
    deadline: { label: 'Soonest due first', short: 'Soonest first', how: 'Whatever is due next gets its monthly amount first, regardless of importance.' },
    smallest: { label: 'Smallest first (quick wins)', short: 'Smallest first', how: 'All goal money goes to the smallest remaining goal until it is done, then the next. Fast wins keep you motivated; big goals wait.' },
    parallel: { label: 'All at once, in proportion', short: 'All at once', how: 'Every goal gets a share each month in proportion to what it needs. Nothing races ahead; if money is short, all slip a little.' },
    manual: { label: 'My own order', short: 'My order', how: 'Your order from the Goals page (Move up / Move down).' }
  };
  const DEFAULT_STRATEGY = 'needs';
  const strategyOf = state => (STRATEGIES[(state.settings || {}).goalStrategy] ? state.settings.goalStrategy : DEFAULT_STRATEGY);

  const ym = d => String(d || '').slice(0, 7);
  const monthsBetween = (a, b) => { const [y1, m1] = ym(a).split('-').map(Number); const [y2, m2] = ym(b).split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
  const addM = (d, n) => { const [y, m] = ym(d).split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

  // Order goals for a rule (also used by the plan to decide who gets funded first).
  function orderGoals(goals, strategy, today) {
    const due = g => (g.date ? ym(g.date) : '9999-12');
    const byPrio = (a, b) => (a.priority || 0) - (b.priority || 0);
    const list = goals.slice();
    if (strategy === 'manual') return list.sort(byPrio);
    if (strategy === 'smallest') return list.sort((a, b) => (a.remaining ?? a.target) - (b.remaining ?? b.target) || due(a).localeCompare(due(b)));
    if (strategy === 'deadline' || strategy === 'parallel') return list.sort((a, b) => due(a).localeCompare(due(b)) || IMPORTANCE[imp(a)].rank - IMPORTANCE[imp(b)].rank || byPrio(a, b));
    return list.sort((a, b) => IMPORTANCE[imp(a)].rank - IMPORTANCE[imp(b)].rank || due(a).localeCompare(due(b)) || byPrio(a, b));
  }

  // Money per month the plan can put toward goals: surplus after the buffer and the
  // steps that come before goals (starter emergency fund, high-interest debt).
  function goalCapacity(state, plan) {
    const s = state.settings || {};
    if (+s.goalBudgetMonthly > 0) return { monthly: +s.goalBudgetMonthly, source: 'yours' };
    if (!plan) return { monthly: 0, source: 'plan' };
    let before = 0;
    if (s.goalsFirst !== false) {
      for (const st of plan.steps || []) {
        if (st.bucket === 'goal') break;
        if (st.kind === 'cash' && st.amount > 0) before += st.amount;
      }
    }
    const annual = Math.max(0, (plan.surplus || 0) - (plan.buffer || 0) - before);
    return { monthly: Math.round(annual / 12), source: 'plan' };
  }

  // Month-by-month simulation. Returns when each goal is reached and how late.
  function simulate(state, { strategy = strategyOf(state), monthly, today, horizon = 120 } = {}) {
    today = today || FP.localParts().date;
    const start = ym(today);
    const goals = (state.goals || []).map(g => {
      const saved = FP.savedFor(state, g);
      return { id: g.id, name: g.name, owner: g.owner || 'joint', importance: imp(g), date: g.date ? ym(g.date) : null, priority: g.priority || 0, target: +g.target || 0, saved, remaining: Math.max(0, (+g.target || 0) - saved) };
    });
    const live = goals.filter(g => g.remaining > 0.5);
    const order = orderGoals(live, strategy, today);
    const left = Object.fromEntries(live.map(g => [g.id, g.remaining]));
    const done = {};
    const put = {};
    for (let i = 0; i < horizon && Object.keys(done).length < live.length; i++) {
      const month = addM(start, i);
      let cash = monthly;
      const active = order.filter(g => !done[g.id]);
      // what each needs this month to arrive on time
      const pace = g => (g.date ? left[g.id] / Math.max(1, monthsBetween(month, g.date) + 1) : 0);
      const give = (g, x) => { const v = Math.max(0, Math.min(x, left[g.id], cash)); left[g.id] -= v; cash -= v; put[g.id] = (put[g.id] || 0) + v; };   // never more than this month's money
      if (strategy === 'smallest') {
        for (const g of active.slice().sort((a, b) => left[a.id] - left[b.id])) { if (cash <= 0) break; give(g, cash); }
      } else if (strategy === 'parallel') {
        const need = active.map(g => Math.max(pace(g), g.date ? 0 : left[g.id] / 24));
        const tot = need.reduce((a, b) => a + b, 0);
        if (tot > 0) active.forEach((g, k) => give(g, Math.min(need[k], cash * need[k] / tot) ));
        // leftover in proportion to what's left
        const rest = active.filter(g => left[g.id] > 0.5);
        const totLeft = rest.reduce((a, g) => a + left[g.id], 0);
        const c0 = cash;
        if (c0 > 0 && totLeft > 0) rest.forEach(g => give(g, c0 * left[g.id] / totLeft));
      } else {
        for (const g of active) { if (cash <= 0) break; give(g, pace(g)); }   // everyone on pace, in order
        for (const g of active) { if (cash <= 0) break; give(g, cash); }       // extra speeds up the first in line
      }
      for (const g of active) if (left[g.id] <= 0.5 && !done[g.id]) done[g.id] = month;
    }
    const rows = goals.map(g => {
      const reached = g.remaining <= 0.5 ? 'done' : done[g.id] || null;
      const late = g.date && reached && reached !== 'done' ? Math.max(0, monthsBetween(g.date, reached)) : g.date && !reached ? horizon : 0;
      return Object.assign({}, g, { reached, late, onTime: !g.date ? !!reached : late === 0, leftEnd: g.remaining <= 0.5 ? 0 : Math.max(0, left[g.id] || 0), put: put[g.id] || 0 });
    });
    // A late need outweighs any amount of lateness elsewhere; then wants (3) over nice-to-haves (1).
    const cost = rows.reduce((a, r) => a + (r.importance === 'need' ? 1000 : IMPORTANCE[r.importance].weight) * Math.min(r.late, 60), 0);
    return { strategy, monthly, rows, cost, late: rows.filter(r => r.late > 0), order: order.map(g => g.id) };
  }

  // Every rule side by side, and the one that hurts least.
  function compare(state, plan, today) {
    const cap = goalCapacity(state, plan);
    const results = Object.keys(STRATEGIES).map(k => simulate(state, { strategy: k, monthly: cap.monthly, today }));
    const tie = ['needs', 'deadline', 'parallel', 'smallest', 'manual'];
    const best = results.slice().sort((a, b) => a.cost - b.cost || tie.indexOf(a.strategy) - tie.indexOf(b.strategy))[0];
    return { capacity: cap, results, best: best.strategy, current: strategyOf(state) };
  }

  // Fixes for a late goal under a rule: a realistic date, a target that fits, or more per month.
  function fixes(state, plan, today, strategy = strategyOf(state)) {
    const cap = goalCapacity(state, plan);
    const sim = simulate(state, { strategy, monthly: cap.monthly, today });
    if (!sim.late.length) return { sim, extraMonthly: 0, perGoal: [] };
    // smallest extra per month that gets every goal on time (binary search)
    let lo = 0, hi = Math.max(1000, sim.rows.reduce((a, r) => a + r.remaining, 0));
    for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (simulate(state, { strategy, monthly: cap.monthly + mid, today }).late.length) lo = mid; else hi = mid; }
    const perGoal = sim.late.map(r => {
      const months = Math.max(1, monthsBetween(today, r.date) + 1);
      // what this rule would have put in by its date
      const partial = simulate(state, { strategy, monthly: cap.monthly, today, horizon: months });
      const got = (partial.rows.find(x => x.id === r.id) || { put: 0 }).put;
      return { id: r.id, name: r.name, importance: r.importance, date: r.date, reached: r.reached, late: r.late, newDate: r.reached && r.reached !== 'done' ? r.reached : null, targetThatFits: Math.max(0, Math.floor((r.saved + got) / 100) * 100) };
    });
    return { sim, extraMonthly: Math.ceil(hi / 100) * 100, perGoal };
  }

  // Goals grouped by the year they're due, with what that year needs.
  function byYear(state, plan, today, strategy = strategyOf(state)) {
    today = today || FP.localParts().date;
    const cap = goalCapacity(state, plan);
    const sim = simulate(state, { strategy, monthly: cap.monthly, today });
    const years = {};
    for (const r of sim.rows) {
      if (r.remaining <= 0.5) continue;
      const y = r.date ? r.date.slice(0, 4) : 'No date';
      (years[y] = years[y] || { year: y, goals: [], need: 0, late: 0 }).goals.push(r);
      years[y].need += r.remaining;
      if (r.late > 0) years[y].late++;
    }
    return Object.values(years).sort((a, b) => a.year.localeCompare(b.year)).map(y => {
      const months = y.year === 'No date' ? null : Math.max(1, monthsBetween(today, `${y.year}-12`) + 1);
      return Object.assign(y, { monthsToEnd: months, perMonth: months ? y.need / months : null });
    });
  }

  /* ---------- one partner's own view (Future tab) ---------- */

  // A single-person copy of a couple's household: their pay and personal accounts,
  // their own goals and expenses, and their share of everything joint.
  function personalState(state, who) {
    const s = JSON.parse(JSON.stringify(state));
    if (!(s.household && s.household.couple)) return s;
    const p = FP.person(state);
    const mem = FP.members(p);
    const t = FP.computeTaxes(p, FP.buildPlan(state).contribs);
    const net = mem.map((m, i) => (t.members ? t.members[i].takeHome : t.takeHome / 2));
    const total = net[0] + net[1];
    const share = (s.household.split === 'equal' || !(total > 0)) ? 0.5 : (who === 'b' ? net[1] : net[0]) / total;
    const mine = o => (o === who ? 1 : o === 'joint' || !o ? share : 0);
    const keys = ['age', 'residency', 'salary', 'bonus', 'otherIncome', 'otherReliefs', 'taxRebate', 'nonTaxableMonthly', 'minimumWage', 'freelanceGross', 'freelanceExpenses', 'freelanceMethod', 'matchRate', 'matchLimitPct', 'pensionMonthly', 'pensionAge'];
    if (who === 'b') {
      const ageGap = (+state.partner.age || 0) - (+state.profile.age || 0);
      for (const k of keys) {
        if (state.partner[k] === undefined) continue;
        if (k in s.income) s.income[k] = state.partner[k]; else s.profile[k] = state.partner[k];
      }
      // Same retirement year and planning horizon, in their own age.
      s.profile.retireAge = (+state.profile.retireAge || 65) + ageGap;
      s.profile.lifeExpectancy = (+state.profile.lifeExpectancy || 90) + ageGap;
      // their own contribution choices (keys ending in _b)
      if (s.current) for (const k of Object.keys(s.current)) if (k.endsWith('_b')) { s.current[k.slice(0, -2)] = s.current[k]; delete s.current[k]; }
    } else if (s.current) for (const k of Object.keys(s.current)) if (k.endsWith('_b')) delete s.current[k];
    s.household = { couple: false, names: [FP.person(state).names[who === 'b' ? 1 : 0], ''], split: 'leftover' };
    s.accounts = (s.accounts || []).map(a => Object.assign(a, { balance: (+a.balance || 0) * mine(a.owner), owner: 'joint' })).filter(a => a.balance > 0);
    s.expenses = (s.expenses || []).map(e => Object.assign(e, { monthly: (+e.monthly || 0) * mine(e.owner), owner: 'joint' })).filter(e => e.monthly > 0);
    s.goals = (s.goals || []).filter(g => mine(g.owner) > 0).map(g => Object.assign(g, { target: (+g.target || 0) * mine(g.owner), startSaved: (+g.startSaved || 0) * mine(g.owner), owner: 'joint' }));
    s.goalTx = (s.goalTx || []).map(x => Object.assign(x, { amount: (+x.amount || 0) * mine(((state.goals || []).find(g => g.id === x.goalId) || {}).owner) }));
    s.share = share;
    return s;
  }

  /* ---------- check-ins: shared accounts and each partner's own money ---------- */

  // Net worth per owner: { joint, a, b } each { assets, debt, net }, plus the total.
  function ownerBalances(state) {
    const out = { joint: { assets: 0, debt: 0, net: 0 }, a: { assets: 0, debt: 0, net: 0 }, b: { assets: 0, debt: 0, net: 0 } };
    for (const acc of state.accounts || []) {
      const kind = FP.ACCOUNT_KINDS[acc.kind] || FP.ACCOUNT_KINDS.cash;
      const o = out[acc.owner] ? acc.owner : 'joint';
      const v = Math.max(0, +acc.balance || 0);
      if (kind.bucket === 'debt') out[o].debt += v; else out[o].assets += v;
    }
    for (const k of Object.keys(out)) out[k].net = out[k].assets - out[k].debt;
    return out;
  }

  // One month's check-in record (the same shape from the website and from Discord).
  function snapshotFor(state, date, spending) {
    const b = FP.balances(state);
    const by = ownerBalances(state);
    return { date, netWorth: b.netWorth, assets: b.assets, liabilities: b.debt, spending,
      byOwner: { joint: by.joint.net, a: by.a.net, b: by.b.net } };
  }

  Object.assign(FP, { ownerBalances, snapshotFor, IMPORTANCE, STRATEGIES, DEFAULT_STRATEGY, strategyOf, orderGoals, goalCapacity, simulateGoals: simulate, compareStrategies: compare, goalFixes: fixes, goalsByYear: byYear, personalState });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));
