/*
 * Year-by-year projection in today's money (all rates are real, i.e. net of
 * inflation), plus a Monte Carlo run for the probability that savings last.
 */
(function (FP) {
  'use strict';

  const realRate = (nominal, inflation) => (1 + nominal) / (1 + inflation) - 1;

  // Convert a plan or the current path into yearly money flows per bucket.
  function scenarioFromPlan(state, plan) {
    const t = plan.taxPlan;
    const c = plan.contribs;
    const by = b => plan.allocs.filter(a => a.bucket === b).reduce((s, a) => s + a.amount, 0);
    const flows = { cash: by('cash'), taxable: by('taxable'), deferred: 0, taxFree: 0, cpf: 0 };
    govFlows(state, t, c, flows);
    return {
      name: 'Plan',
      flows,
      cashCap: plan.efTarget,
      debtPaydown: by('debt'),
      redirect: 'taxable',
      raiseSavePct: (state.settings || {}).raiseSavePct || 0,
      raiseNetRate: netRate(plan),
      // Goal money is spent when each goal is reached; once a goal is done its share goes to investing.
      goalFund: by('goal'),
      goalSchedule: FP.goalSchedule ? FP.goalSchedule(state) : [],
      retireSpend: plan.spend.kept * (state.profile.retirementSpendPct || 1)
    };
  }

  function scenarioFromCurrent(state, cur) {
    const t = cur.tax;
    const c = cur.contribs;
    const flows = { cash: cur.leftover, taxable: cur.investing, deferred: 0, taxFree: 0, cpf: 0 };
    govFlows(state, t, c, flows);
    return {
      name: 'Current path',
      flows,
      cashCap: Infinity,
      debtPaydown: cur.debtPaydown,
      redirect: 'cash',
      raiseSavePct: 0,
      raiseNetRate: 0,
      // Without a plan the goals still get paid for, out of whatever is left over.
      goalCost: FP.goalSchedule ? FP.goalSchedule(state) : [],
      retireSpend: cur.spend.total * (state.profile.retirementSpendPct || 1)
    };
  }

  // Contributions into each bucket from tax-advantaged and mandatory schemes.
  function govFlows(state, t, c, flows) {
    const k = base => (+c[base] || 0) + (+c[base + '_b'] || 0);   // both partners
    if (t.jurisdiction === 'SG') {
      flows.cpf = cpfNet(state, t.cpfEmployee + t.cpfEmployer + k('cpfTopUp'));
      flows.deferred = k('srs');
    } else if (t.jurisdiction === 'PH') {
      flows.cpf = t.govSavingsFlow;   // Pag-IBIG regular savings
      flows.taxFree = k('pera');
    } else {
      flows.deferred = k('k401') + t.employerMatch + k('tradIra');
      flows.taxFree = k('rothIra') + k('hsa');
    }
    return flows;
  }

  // CPF inflow after OA money used for a housing loan.
  function cpfNet(state, gross) {
    return Math.max(0, gross - Math.max(0, +state.profile.cpfHousingMonthly || 0) * 12);
  }

  // Share of a pay rise that reaches your bank account.
  function netRate(plan) {
    const t = plan.taxPlan;
    if (t.members && !t.jointReturn) {
      const g = t.gross || 1;
      const mem = FP.members(plan.person);
      return t.members.reduce((s, m, i) => s + (m.gross || 0) / g * netRate({ taxPlan: m, jurisdiction: plan.jurisdiction, person: mem[i].person }), 0);
    }
    const cpf = plan.jurisdiction === 'SG' && t.cpfWage < FP.RULES.SG.cpf.annualCeiling ? FP.cpfBand(plan.person.age).employee : 0;
    let fica = plan.jurisdiction === 'US' ? 0.0765 : 0;
    if (plan.jurisdiction === 'PH') {
      const R = FP.RULES.PH;
      fica = (t.monthly < R.sss.mscMax ? R.sss.employee : 0) + (t.monthly < R.philhealth.ceiling ? R.philhealth.rate / 2 : 0);
    }
    const marg = t.statutoryMarginal !== undefined ? t.statutoryMarginal : t.marginal;
    return Math.max(0, 1 - marg - cpf - fica);
  }

  // Pensions for everyone in the household, with start ages expressed on
  // partner A's timeline (the projection runs on A's age).
  function pensionFor(p) {
    const first = pensionOne(p);
    const streams = [first];
    if (p.couple && p.partner) {
      const q = FP.partnerPerson(p);
      const gap = (+q.age || 0) - (+p.age || 0);
      q.retireAge = (+p.retireAge || 65) + gap;   // you retire together
      const s = pensionOne(q);
      streams.push({ annual: s.annual, age: s.age - gap, ownAge: s.age });
    }
    return { annual: streams.reduce((a, s) => a + s.annual, 0), age: first.age, streams };
  }

  function pensionOne(p) {
    if (p.jurisdiction === 'PH') {
      const age = +p.pensionAge || 60;
      const years = Math.max(0, Math.min(+p.retireAge || 60, 65) - FP.RULES.PH.sssPension.startWorkAge);
      const m = p.pensionMonthly > 0 ? +p.pensionMonthly : FP.estimateSssPension((+p.salary || 0) / 12, years);
      return { annual: m * 12, age };
    }
    if (p.jurisdiction === 'US') {
      const m = p.pensionMonthly > 0 ? +p.pensionMonthly : FP.estimateSocialSecurity((+p.salary || 0) + (+p.bonus || 0));
      return { annual: m * 12, age: +p.pensionAge || 67 };
    }
    return { annual: Math.max(0, +p.pensionMonthly || 0) * 12, age: +p.pensionAge || 65 };
  }

  function project(state, scenario, opts = {}) {
    const p = FP.person(state);
    const j = FP.jur(p);
    const R = FP.RULES[j];
    const infl = +p.inflation || 0;
    const risk = FP.RISK[p.risk] || FP.RISK.balanced;
    const nominal = p.expectedReturn > 0 ? +p.expectedReturn : risk.nominal;
    const rInv = realRate(nominal, infl);
    const rCash = realRate(+p.cashRate || 0, infl);
    const rCpf = realRate(j === 'PH' ? FP.RULES.PH.pagibig.nominalRate : FP.RULES.SG.cpf.nominalRate, infl);
    const gReal = realRate(+p.salaryGrowth || 0, infl);
    const pension = pensionFor(p);
    // Big purchases (Roadmap): a down payment out of savings, a loan paid from savings every
    // year, an asset (home, car) that gains or loses value, and money freed up (rent a home
    // replaces). Only used when opts.events is given; everything is in today's money.
    const events = opts.events || null;
    const loans = [], owned = [];
    const bal = FP.balances(state);
    const b = { cash: bal.cash, taxable: bal.taxable, deferred: bal.deferred, taxFree: bal.taxFree, cpf: bal.cpf, other: bal.other, debt: bal.debt };
    const a0 = Math.round(+p.age || 30);
    const retireAge = Math.max(a0, Math.round(+p.retireAge || 65));
    const end = Math.max(retireAge + 1, Math.round(+p.lifeExpectancy || 90));
    const gross = FP.members(p).reduce((s, m) => s + (+m.person.salary || 0) + (+m.person.bonus || 0), 0);
    const people = p.couple ? 2 : 1;
    const CPF = FP.RULES.SG.cpf;
    const frs = CPF.fullRetirementSum;

    let cpfAnnuity = 0;
    let shortfallAge = null;
    let shortfallTotal = 0;
    const rows = [];

    for (let age = a0; age <= end; age++) {
      const t = age - a0;
      const r = opts.returns ? opts.returns[t] : rInv;

      b.taxable *= 1 + r - R.dividendDrag;
      b.deferred *= 1 + r;
      b.taxFree *= 1 + r;
      b.cash *= 1 + (b.cash > 0 ? rCash : 0);
      b.cpf *= 1 + rCpf;
      if (events) {
        for (const ev of events) {
          if (ev.age !== age) continue;
          b.cash -= ev.cashOut || 0;
          if (ev.loan && ev.loan.principal > 0) {
            const n = Math.max(1, ev.loan.years), r = ev.loan.rate;
            const pay = r > 0 ? ev.loan.principal * r / (1 - Math.pow(1 + r, -n)) : ev.loan.principal / n;   // fixed in pesos
            loans.push({ bal: ev.loan.principal, rReal: realRate(r, infl), pay, k: 0, n });
          }
          if (ev.asset) owned.push({ value: ev.asset.value, g: realRate(ev.asset.growth || 0, infl), floor: ev.asset.floor || 0 });
          if (ev.yearly) owned.push({ yearly: ev.yearly });
        }
        for (const l of loans) {
          if (l.bal <= 0.5) continue;
          const payReal = l.pay / Math.pow(1 + infl, l.k++);   // the same peso payment is worth less every year
          const interest = l.bal * l.rReal;
          const x = Math.min(payReal, l.bal + interest);
          l.bal = l.k >= l.n ? 0 : l.bal + interest - x;
          b.cash -= x;
        }
        for (const o of owned) {
          if (o.yearly) b.cash += o.yearly;
          else o.value = Math.max(o.floor, o.value * (1 + o.g));
        }
        if (b.cash < 0 && b.taxable > 0) { const move = Math.min(-b.cash, b.taxable); b.taxable -= move; b.cash += move; }
      }

      let withdrawn = 0;
      let taxPaid = 0;
      let income = 0;

      if (age < retireAge) {
        const f = scenario.flows;
        const raise = t > 0 ? gross * (Math.pow(1 + gReal, t) - 1) : 0;
        const raiseExtra = Math.max(0, raise) * scenario.raiseSavePct * scenario.raiseNetRate;

        if (isFinite(scenario.cashCap)) {
          const room = Math.max(0, scenario.cashCap - b.cash);
          const toCash = Math.min(f.cash, room);
          b.cash += toCash;
          b[scenario.redirect] += f.cash - toCash;
        } else {
          b.cash += f.cash;
        }
        const pay = Math.min(scenario.debtPaydown, b.debt);
        b.debt -= pay;
        b[scenario.redirect] += scenario.debtPaydown - pay;

        b.taxable += f.taxable + raiseExtra;
        if (scenario.goalFund) b.taxable += Math.max(0, scenario.goalFund - (scenario.goalSchedule[t] || 0));
        if (scenario.goalCost) b.cash -= scenario.goalCost[t] || 0;
        b.deferred += f.deferred;
        b.taxFree += f.taxFree;
        b.cpf += f.cpf;

        if (b.cash < 0 && b.taxable > 0) {
          const move = Math.min(-b.cash, b.taxable);
          b.taxable -= move;
          b.cash += move;
        }
      } else {
        if (j === 'SG' && age >= CPF.lifeStartAge && !cpfAnnuity && b.cpf > 0) {
          // Up to the Enhanced Retirement Sum buys CPF LIFE; MediSave stays for
          // healthcare; whatever is left can be withdrawn as cash.
          const annuitised = Math.min(b.cpf, CPF.enhancedRetirementSum * people);
          cpfAnnuity = annuitised * CPF.lifePayoutRate;
          b.cash += Math.max(0, b.cpf - annuitised - CPF.basicHealthcareSum * people);
          b.cpf = 0;
        }
        if (j === 'PH' && age >= FP.RULES.PH.pagibig.accessAge && b.cpf > 0) {
          b.cash += b.cpf;   // Pag-IBIG savings paid out on retirement
          b.cpf = 0;
        }
        if (cpfAnnuity) income += cpfAnnuity;
        const pensionNow = pension.streams.reduce((s, x) => s + (age >= x.age ? x.annual : 0), 0);
        income += pensionNow;

        let rem = scenario.retireSpend - income;
        if (rem < 0) { b.cash += -rem; rem = 0; }

        const take = (bucket, grossAmt) => {
          const x = Math.max(0, Math.min(b[bucket], grossAmt));
          b[bucket] -= x;
          withdrawn += x;
          return x;
        };

        if (rem > 0) rem -= take('cash', rem);
        if (rem > 0) {
          const tr = R.taxableWithdrawalTax;
          const x = take('taxable', rem / (1 - tr));
          taxPaid += x * tr;
          rem -= x * (1 - tr);
        }
        if (rem > 0 && b.deferred > 0) {
          const other = j === 'US' ? 0.85 * pensionNow : 0;
          const net = g => g - FP.deferredWithdrawalTax(p, g, other, age);
          let g;
          if (net(b.deferred) <= rem) g = b.deferred;
          else {
            let lo = rem, hi = b.deferred;
            for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (net(mid) >= rem) hi = mid; else lo = mid; }
            g = hi;
          }
          const x = take('deferred', g);
          const tax = FP.deferredWithdrawalTax(p, x, other, age);
          taxPaid += tax;
          rem -= x - tax;
        }
        if (rem > 0 && b.taxFree > 0) {
          const pen = j === 'US' && age < FP.RULES.US.deferredAccessAge ? FP.RULES.US.earlyPenalty
            : j === 'PH' && age < FP.RULES.PH.pera.accessAge ? FP.RULES.PH.pera.earlyPenalty : 0;
          const x = take('taxFree', rem / (1 - pen));
          taxPaid += x * pen;
          rem -= x * (1 - pen);
        }
        if (rem > 0 && j === 'SG' && age >= 55 && !cpfAnnuity) {
          const accessible = Math.max(0, b.cpf - frs * people);
          const x = Math.min(accessible, rem);
          b.cpf -= x;
          withdrawn += x;
          rem -= x;
        }
        if (rem > 1) {
          if (shortfallAge === null) shortfallAge = age;
          shortfallTotal += rem;
        }
      }

      const investable = b.cash + b.taxable + b.deferred + b.taxFree;
      rows.push({
        age,
        cash: b.cash, taxable: b.taxable, deferred: b.deferred, taxFree: b.taxFree, cpf: b.cpf,
        debt: b.debt,
        investable,
        total: investable + b.cpf - b.debt,
        property: events ? owned.reduce((t, o) => t + (o.value || 0), 0) : 0,
        loans: events ? loans.reduce((t, l) => t + Math.max(0, l.bal), 0) : 0,
        withdrawn, taxPaid, income
      });
    }

    const atRetire = rows.find(r => r.age === retireAge) || rows[rows.length - 1];
    return {
      rows,
      retireAge,
      end,
      atRetire,
      shortfallAge,
      shortfallTotal,
      cpfAnnuity,
      pension,
      rates: { invest: rInv, cash: rCash, cpf: rCpf, salary: gReal, nominal }
    };
  }

  // Deterministic PRNG so the chart does not jitter on every keystroke.
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function monteCarlo(state, scenario, runs = 400, seed = 7) {
    const p = FP.person(state);
    const risk = FP.RISK[p.risk] || FP.RISK.balanced;
    const nominal = p.expectedReturn > 0 ? +p.expectedReturn : risk.nominal;
    const mean = realRate(nominal, +p.inflation || 0);
    const vol = risk.vol;
    const rand = mulberry32(seed);
    const normal = () => {
      let u = 0, v = 0;
      while (u === 0) u = rand();
      while (v === 0) v = rand();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    const years = Math.max(1, Math.round(+p.lifeExpectancy || 90) - Math.round(+p.age || 30) + 2);
    let success = 0;
    const totals = [];
    let ages = null;
    for (let i = 0; i < runs; i++) {
      // Arithmetic mean adjusted so the median path matches the deterministic return.
      const returns = Array.from({ length: years }, () => mean + vol * vol / 2 + vol * normal());
      const res = project(state, scenario, { returns });
      if (res.shortfallAge === null) success++;
      totals.push(res.rows.map(r => r.total));
      if (!ages) ages = res.rows.map(r => r.age);
    }
    const pctl = (arr, q) => {
      const s = arr.slice().sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
    };
    const p10 = [], p50 = [], p90 = [];
    for (let t = 0; t < ages.length; t++) {
      const col = totals.map(row => row[t]);
      p10.push(pctl(col, 0.1)); p50.push(pctl(col, 0.5)); p90.push(pctl(col, 0.9));
    }
    return { ages, p10, p50, p90, successRate: success / runs, runs };
  }

  // Earliest age at which the scenario funds retirement to the planning age
  // on expected returns. Returns null if even the chosen age falls short.
  function earliestRetirement(state, scenario) {
    const a0 = Math.round(+state.profile.age || 30);
    const last = Math.max(a0, Math.round(+state.profile.lifeExpectancy || 90) - 1);
    for (let age = a0; age <= Math.min(last, 75); age++) {
      const s = Object.assign({}, state, { profile: Object.assign({}, state.profile, { retireAge: age }) });
      if (project(s, scenario).shortfallAge === null) return age;
    }
    return null;
  }

  Object.assign(FP, { earliestRetirement, realRate, scenarioFromPlan, scenarioFromCurrent, project, monteCarlo, mulberry32, pensionFor });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
