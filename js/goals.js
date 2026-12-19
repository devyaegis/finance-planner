/*
 * Savings goals: a trip, a wedding, a home deposit, a car.
 * Each goal has a target, a target month and a running total. Money added is
 * kept as ledger entries (state.goalTx) so additions from Discord and from
 * either phone merge without overwriting each other.
 */
(function (FP) {
  'use strict';

  const round2 = x => Math.round((+x || 0) * 100) / 100;

  function monthsUntil(today, month) {
    const [y1, m1] = today.slice(0, 7).split('-').map(Number);
    const [y2, m2] = String(month || '').split('-').map(Number);
    if (!y2 || !m2) return null;
    return (y2 * 12 + m2) - (y1 * 12 + m1);
  }

  function addMonths(today, n) {
    const [y, m] = today.slice(0, 7).split('-').map(Number);
    const t = y * 12 + (m - 1) + Math.ceil(n);
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  }

  function savedFor(state, goal) {
    const added = (state.goalTx || []).filter(t => t.goalId === goal.id).reduce((a, t) => a + (+t.amount || 0), 0);
    return round2((+goal.startSaved || 0) + added);
  }

  // Where to keep the money depends on how soon you need it.
  function whereToKeep(j, months) {
    if (months == null || months < 36) {
      return j === 'SG' ? 'High-yield savings, T-bills or Singapore Savings Bonds: safe and easy to reach.'
        : j === 'PH' ? 'A digital bank savings account or a money market fund. MP2 locks money for 5 years, so it only suits goals that far away.'
          : 'A high-yield savings account or Treasury bills: safe and easy to reach.';
    }
    if (months < 60) return 'Mostly safe savings plus some bonds. A market drop just before you need it would hurt.';
    return j === 'PH' ? 'Pag-IBIG MP2 and index funds: you have time to ride out market swings.'
      : 'A diversified index fund: you have time to ride out market swings.';
  }

  /**
   * Progress and pace for one goal. `fundedMonthly` is what the plan sets aside.
   */
  function goalStatus(state, goal, today, fundedMonthly = 0) {
    today = today || FP.localParts().date;
    const target = Math.max(0, +goal.target || 0);
    const saved = savedFor(state, goal);
    const remaining = Math.max(0, round2(target - saved));
    const left = monthsUntil(today, goal.date);
    const monthsLeft = left == null ? null : Math.max(1, left + 1);   // the target month itself counts
    const requiredMonthly = remaining && monthsLeft ? round2(remaining / monthsLeft) : 0;
    const done = target > 0 && saved >= target;
    // The plan rounds amounts to ₱10, so a gap of a peso or two isn't "behind".
    const onTrack = done || (requiredMonthly > 0 && fundedMonthly >= requiredMonthly - Math.max(2, requiredMonthly * 0.005)) || (!monthsLeft && fundedMonthly > 0);
    const projectedMonth = done ? today.slice(0, 7) : fundedMonthly > 0 ? addMonths(today, remaining / fundedMonthly - 1) : null;
    return {
      id: goal.id, name: goal.name, target, saved, remaining,
      url: goal.url || null, site: goal.site || null, shopPrice: goal.price || null, priceAt: goal.priceAt || null, soldOut: !!goal.soldOut,
      pct: target ? Math.min(1, saved / target) : 0,
      monthsLeft, requiredMonthly, fundedMonthly: round2(fundedMonthly),
      shortBy: onTrack ? 0 : round2(Math.max(0, requiredMonthly - fundedMonthly)),
      done, onTrack, projectedMonth,
      overdue: left != null && left < 0 && !done,
      status: done ? 'good' : onTrack ? 'good' : fundedMonthly > 0 ? 'warning' : 'critical'
    };
  }

  // Funding order: your chosen strategy (default: needs first, then soonest due),
  // or your own order when the strategy is "manual".
  function sortedGoals(state) {
    const byPrio = (state.goals || []).slice().sort((a, b) => (a.priority || 0) - (b.priority || 0));
    if (!FP.orderGoals || !FP.strategyOf) return byPrio;
    const strategy = FP.strategyOf(state);
    if (strategy === 'manual') return byPrio;
    const rem = g => Math.max(0, (+g.target || 0) - savedFor(state, g));
    const order = FP.orderGoals(byPrio.map(g => Object.assign({}, g, { remaining: rem(g) })), strategy).map(g => g.id);
    return order.map(id => byPrio.find(g => g.id === id));
  }

  // How much the plan funds each goal per month (from the plan's goal steps).
  function goalFunding(plan) {
    const out = {};
    for (const s of plan.steps || []) if (s.goalId) out[s.goalId] = (out[s.goalId] || 0) + s.amount / (s.months || 12);
    return out;
  }

  function goalsSummary(state, plan, today) {
    const funding = plan ? goalFunding(plan) : {};
    const goals = sortedGoals(state).map(g => goalStatus(state, g, today, funding[g.id] || 0));
    return {
      goals,
      saved: round2(goals.reduce((a, g) => a + g.saved, 0)),
      target: round2(goals.reduce((a, g) => a + g.target, 0)),
      needed: round2(goals.filter(g => !g.done).reduce((a, g) => a + g.requiredMonthly, 0)),
      funded: round2(goals.reduce((a, g) => a + g.fundedMonthly, 0))
    };
  }

  function newGoal(fields) {
    return Object.assign({
      id: `goal${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: 'New goal', target: 0, startSaved: 0, date: null, owner: 'joint', priority: 0,
      createdAt: new Date().toISOString()
    }, fields);
  }

  function addGoal(state, fields) {
    if (!Array.isArray(state.goals)) state.goals = [];
    const g = newGoal(Object.assign({ priority: state.goals.reduce((a, x) => Math.max(a, x.priority || 0), 0) + 1 }, fields));
    state.goals.push(g);
    state.updatedAt = new Date().toISOString();
    return g;
  }

  // Add (or withdraw, with a negative amount) money for a goal.
  // Returns the milestones (25/50/75/100%) this crossed.
  function addToGoal(state, goalId, amount, { by = 'a', date, source = 'app' } = {}) {
    const g = (state.goals || []).find(x => x.id === goalId);
    if (!g) return null;
    const before = savedFor(state, g);
    if (!Array.isArray(state.goalTx)) state.goalTx = [];
    const tx = {
      id: `gt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      goalId, amount: round2(amount), by, date: date || FP.localParts().date, source, createdAt: new Date().toISOString()
    };
    state.goalTx.push(tx);
    state.updatedAt = new Date().toISOString();
    const after = savedFor(state, g);
    const milestones = g.target > 0 ? [0.25, 0.5, 0.75, 1].filter(m => before < m * g.target && after >= m * g.target) : [];
    return { tx, before, after, milestones: milestones.length ? [milestones[milestones.length - 1]] : [] };
  }

  function removeGoal(state, goalId) {
    state.goals = (state.goals || []).filter(g => g.id !== goalId);
    const ids = (state.goalTx || []).filter(t => t.goalId === goalId).map(t => t.id);
    state.goalTx = (state.goalTx || []).filter(t => t.goalId !== goalId);
    state.deletedTx = (state.deletedTx || []).concat(ids).slice(-1000);
    state.updatedAt = new Date().toISOString();
  }

  // Find a goal by (partial) name, for Discord commands.
  function findGoal(state, text) {
    const q = String(text || '').toLowerCase().trim();
    if (!q) return null;
    const goals = state.goals || [];
    return goals.find(g => g.id === text) || goals.find(g => g.name.toLowerCase() === q) || goals.find(g => g.name.toLowerCase().includes(q)) || null;
  }

  // What the goals cost each year from now (index 0 = the next 12 months).
  function goalSchedule(state, today, years = 60) {
    today = today || FP.localParts().date;
    const out = new Array(years).fill(0);
    for (const g of state.goals || []) {
      const st = goalStatus(state, g, today, 0);
      if (st.done || !st.remaining) continue;
      const months = st.monthsLeft || 12;
      for (let t = 0; t < years; t++) out[t] += st.requiredMonthly * Math.max(0, Math.min(12, months - 12 * t));
    }
    return out;
  }

  // Goals grouped as Shared / each partner, for display.
  function goalGroups(state, goals) {
    const names = FP.person(state).names;
    const couple = !!(state.household && state.household.couple);
    const groups = [{ key: 'joint', label: couple ? 'Shared' : 'Your goals', goals: [] }];
    if (couple) groups.push({ key: 'a', label: `${names[0]}'s`, goals: [] }, { key: 'b', label: `${names[1]}'s`, goals: [] });
    for (const g of goals) {
      const src = (state.goals || []).find(x => x.id === g.id) || g;
      const key = couple && (src.owner === 'a' || src.owner === 'b') ? src.owner : 'joint';
      groups.find(x => x.key === key).goals.push(g);
    }
    return groups.filter(x => x.goals.length);
  }

  Object.assign(FP, { goalGroups, goalSchedule, monthsUntil, addMonths, savedFor, whereToKeep, goalStatus, sortedGoals, goalFunding, goalsSummary, newGoal, addGoal, addToGoal, removeGoal, findGoal });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
