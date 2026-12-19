/*
 * Roadmap: what to do at which stage of life, from your own numbers.
 *
 * Life events (a car, a home) are bought with a down payment from savings and a loan
 * paid from savings, so the projection shows what they really do to net worth. Each
 * event gets the earliest age it is comfortable: the down payment leaves the emergency
 * fund whole, the payments stay within a share of take-home, and savings don't run dry
 * in the years after. Financial independence is read off the same projection:
 *   coast  - savings would grow to "work optional" by the retirement age with no more saving
 *   half   - savings cover half your spending: part-time or a lower-paid job works
 *   full   - savings cover all your spending (at the safe withdrawal rate): work optional
 * Everything is in today's money, like the Future tab.
 */
(function (FP) {
  'use strict';

  const KINDS = {
    home: { label: 'Buy a home', price: 5000000, downPct: 0.2, years: 20, rate: 0.07, growth: 0.04, costsPct: 0.06, payCap: 0.3, floorPct: 0 },
    car: { label: 'Buy a car', price: 1200000, downPct: 0.2, years: 5, rate: 0.09, growth: -0.12, costsPct: 0.02, payCap: 0.15, floorPct: 0.15 }
  };
  const SWR = 0.04;                 // safe withdrawal rate: savings of 25× a year's spending
  const WORTH = [1e6, 5e6, 10e6, 25e6, 50e6, 100e6];

  const settings = state => Object.assign({ swr: SWR, fiTarget: null }, state.roadmap || {});
  const eventsOf = state => (Array.isArray(state.lifeEvents) ? state.lifeEvents : []).filter(e => e && KINDS[e.kind] && e.on !== false);

  function newEvent(kind, extra = {}) {
    const k = KINDS[kind];
    return Object.assign({ id: FP.newId ? FP.newId() : 'e' + Date.now().toString(36), kind, name: k.label.replace(/^Buy an? /, '').replace(/^./, c => c.toUpperCase()),
      price: k.price, downPct: k.downPct, years: k.years, rate: k.rate, rent: 0, age: null, on: true }, extra);
  }

  // One event -> the projection's terms (today's money).
  function toProjection(e, age) {
    const k = KINDS[e.kind];
    const price = Math.max(0, +e.price || 0);
    const down = price * Math.min(1, Math.max(0, e.downPct == null ? k.downPct : +e.downPct));
    const costs = price * k.costsPct;   // transfer taxes, fees, registration
    const loan = price - down;
    return {
      age, cashOut: down + costs,
      loan: loan > 0 ? { principal: loan, rate: e.rate == null ? k.rate : +e.rate, years: Math.max(1, +e.years || k.years) } : null,
      asset: { value: price, growth: k.growth, floor: price * k.floorPct },
      yearly: e.kind === 'home' && +e.rent > 0 ? +e.rent * 12 : 0
    };
  }
  const annuity = l => (!l ? 0 : l.rate > 0 ? l.principal * l.rate / (1 - Math.pow(1 + l.rate, -l.years)) : l.principal / l.years);
  const yearlyPayment = e => annuity(toProjection(e, 0).loan);

  function base(state) {
    const plan = FP.buildPlan(state);
    const sc = FP.scenarioFromPlan(state, plan);
    const takeHome = plan.taxPlan.takeHome || 0;
    return { plan, sc, takeHome, efTarget: plan.efTarget || 0, a0: Math.round(+FP.person(state).age || 30) };
  }

  const run = (state, sc, list) => FP.project(state, sc, { events: list });
  const liquid = r => r.cash + r.taxable;
  const worth = (r, other) => r.total + r.property - r.loans + other;

  // Is buying `e` at `age` comfortable, with the other events where they are?
  function check(state, b, e, age, others) {
    const before = run(state, b.sc, others).rows.find(r => r.age === age - 1);
    const have = before ? liquid(before) : FP.balances(state).cash + FP.balances(state).taxable;
    const t = toProjection(e, age);
    const need = t.cashOut + b.efTarget;
    const g = Math.pow(1 + FP.realRate(+FP.person(state).salaryGrowth || 0, +FP.person(state).inflation || 0), age - b.a0);
    // this loan plus the ones from earlier purchases still being paid that year
    const pay = yearlyPayment(e) + others.reduce((s, o) => s + (o.loan && age >= o.age && age < o.age + o.loan.years ? annuity(o.loan) : 0), 0);
    const payShare = b.takeHome > 0 ? pay / (b.takeHome * g) : Infinity;
    const after = run(state, b.sc, others.concat([t])).rows.filter(r => r.age >= age && r.age < age + 5);
    const lowest = after.length ? Math.min(...after.map(liquid)) : have;
    const reasons = [];
    if (have < need) reasons.push({ code: 'cash', short: need - have });
    if (payShare > KINDS[e.kind].payCap) reasons.push({ code: 'payment', share: payShare, cap: KINDS[e.kind].payCap });
    if (lowest < b.efTarget * 0.5) reasons.push({ code: 'thin', lowest });
    return { ok: !reasons.length, have, need, pay, payShare, lowest, reasons };
  }

  // Ages for each event: the one you chose, and the earliest comfortable one. Events are
  // placed in order (the chosen ones first), so each sees the ones before it.
  function placeEvents(state, b) {
    const evs = eventsOf(state).slice().sort((x, y) => (x.age || 999) - (y.age || 999));
    const placed = [];
    const out = [];
    const end = b.a0 + 35;
    for (const e of evs) {
      const others = placed.map(p => toProjection(p.e, p.age));
      let earliest = null, why = null;
      for (let age = b.a0; age <= end; age++) {
        const c = check(state, b, e, age, others);
        if (c.ok) { earliest = { age, check: c }; break; }
        if (age === b.a0) why = c;
      }
      const chosen = e.age ? Math.round(+e.age) : null;
      const age = chosen || (earliest && earliest.age);
      const at = age ? check(state, b, e, age, others) : null;
      out.push({ e, chosen, earliest: earliest && earliest.age, age, at, now: why, payment: yearlyPayment(e) / 12, projection: age ? toProjection(e, age) : null });
      if (age) placed.push({ e, age });
    }
    return out;
  }

  function fiAges(rows, retireAge, rInv, needYear, swr) {
    const fiNumber = needYear / swr;
    const assets = r => r.investable + r.cpf;
    const first = f => { const r = rows.find(x => x.age < retireAge && f(x)); return r ? r.age : null; };
    return {
      fiNumber,
      coast: first(r => assets(r) * Math.pow(1 + rInv, Math.max(0, retireAge - r.age)) >= fiNumber),
      half: first(r => assets(r) >= fiNumber / 2),
      full: first(r => assets(r) >= fiNumber)
    };
  }

  /**
   * The roadmap. Returns { rows, events, fi, stages, milestones, now, ... } where rows are
   * year by year with netWorth (today's money) and each stage has age range and actions.
   */
  function roadmap(state, opts = {}) {
    const b = base(state);
    const set = settings(state);
    const placed = placeEvents(state, b);
    const evList = placed.filter(p => p.projection).map(p => p.projection);
    const pr = run(state, b.sc, evList);
    const other = FP.balances(state).other || 0;
    const startYear = +(opts.today || FP.localParts().date).slice(0, 4);
    const rows = pr.rows.map(r => Object.assign({}, r, { year: startYear + (r.age - b.a0), netWorth: worth(r, other) }));
    const fi = fiAges(pr.rows, pr.retireAge, pr.rates.invest, b.sc.retireSpend, set.swr);
    const efRow = rows.find(r => r.cash >= b.efTarget - 1);
    const efAge = b.efTarget <= FP.balances(state).cash ? b.a0 : efRow ? efRow.age : null;

    // milestones by age
    const ms = [];
    const yearOf = age => startYear + (age - b.a0);
    const add = (age, kind, title, detail, extra = {}) => { if (age != null) ms.push(Object.assign({ age, year: yearOf(age), kind, title, detail }, extra)); };
    if (efAge != null && efAge > b.a0) add(efAge, 'safety', 'Emergency fund full', `${Math.round(b.efTarget).toLocaleString('en')} in cash: ${(state.settings || {}).emergencyMonths || 6} months of spending.`);
    for (const p of placed) {
      if (!p.age) continue;
      const late = p.chosen && p.earliest && p.chosen < p.earliest;
      add(p.age, p.e.kind, p.e.name || KINDS[p.e.kind].label, '', { event: p, status: !p.at ? 'none' : p.at.ok ? 'fits' : late ? 'early' : 'tight' });
    }
    for (const v of WORTH) {
      const r = rows.find(x => x.netWorth >= v);
      if (r && r.age > b.a0 && (rows[0].netWorth < v)) add(r.age, 'worth', `Net worth passes ${FP.money ? FP.money(v, 'PH', 0) : v}`, '');
    }
    if (fi.coast) add(fi.coast, 'coast', 'Coast to retirement', 'Savings would grow to "work optional" by your retirement age without adding more. Saving after this is for earlier freedom or extras.');
    if (fi.half) add(fi.half, 'half', 'Half independent', 'Savings cover half your spending: part-time work, a sabbatical or a lower-paid job you like becomes affordable.');
    if (fi.full) add(fi.full, 'full', 'Work optional', 'Savings cover all your spending at a safe withdrawal rate. Work becomes a choice.');
    add(pr.retireAge, 'retire', 'Retirement', '');
    if (pr.shortfallAge != null) add(pr.shortfallAge, 'short', 'Savings run out', 'Spending in retirement is more than savings and pensions cover from here.');
    ms.sort((x, y) => x.age - y.age || (x.kind === 'retire') - (y.kind === 'retire'));

    // stages: the stretches between the big turning points
    const lastBuy = placed.filter(p => p.age).map(p => p.age).sort((x, y) => y - x)[0] || null;
    const cuts = [];
    const cut = (age, key) => { if (age != null && age > b.a0 && age < pr.retireAge) cuts.push({ age, key }); };
    cut(efAge, 'build');
    cut(placed.filter(p => p.age).map(p => p.age).sort((x, y) => x - y)[0], 'buy');
    cut(lastBuy != null ? lastBuy + 1 : null, 'grow');
    cut(fi.half || fi.full, 'free');
    cuts.sort((x, y) => x.age - y.age);
    const seq = [{ age: b.a0, key: efAge != null && efAge > b.a0 ? 'found' : 'build' }];
    for (const c of cuts) if (c.age > seq[seq.length - 1].age && !seq.some(x => x.key === c.key)) seq.push(c);
    seq.push({ age: pr.retireAge, key: 'retire' });
    const stages = seq.map((s, i) => {
      const to = i < seq.length - 1 ? seq[i + 1].age - 1 : pr.end;
      return { key: s.key, from: s.age, to: Math.max(s.age, to), fromYear: yearOf(s.age), toYear: yearOf(Math.max(s.age, to)),
        worthStart: (rows.find(r => r.age === s.age) || rows[0]).netWorth, worthEnd: (rows.find(r => r.age === Math.max(s.age, to)) || rows[rows.length - 1]).netWorth,
        milestones: ms.filter(m => m.age >= s.age && m.age <= Math.max(s.age, to)) };
    });

    return { a0: b.a0, startYear, rows, retireAge: pr.retireAge, end: pr.end, shortfallAge: pr.shortfallAge, efTarget: b.efTarget, efAge,
      takeHome: b.takeHome, retireSpend: b.sc.retireSpend, rates: pr.rates, events: placed, fi, milestones: ms, stages, swr: set.swr, plan: b.plan };
  }

  Object.assign(FP, { LIFE_EVENT_KINDS: KINDS, newLifeEvent: newEvent, lifeEventCheck: check, roadmap });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
