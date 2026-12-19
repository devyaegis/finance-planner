/*
 * Planner: turns a household's numbers into a prioritised savings plan that
 * protects essential and lifestyle spending and uses tax relief first.
 */
(function (FP) {
  'use strict';

  const sum = arr => arr.reduce((a, b) => a + b, 0);
  const round10 = x => Math.floor(x / 10) * 10;

  function fmtMonthShort(month) {
    const [y, m] = String(month).split('-').map(Number);
    return y ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
  }

  function person(state) {
    const p = Object.assign({}, state.profile, state.income);
    const h = state.household || {};
    p.couple = !!h.couple;
    p.partner = p.couple ? Object.assign({}, state.partner || {}) : null;
    p.names = Array.isArray(h.names) && h.names.length === 2 ? h.names.map((n, i) => String(n || '').trim() || ['You', 'Partner'][i]) : ['You', 'Partner'];
    p.split = ['equal', 'income', 'leftover'].includes(h.split) ? h.split : 'leftover';
    return p;
  }

  // Each earner in the household, with the suffix used on their contribution keys.
  function members(p) {
    const m = [{ idx: 0, sfx: '', name: p.names ? p.names[0] : 'You', person: p }];
    if (p.couple) m.push({ idx: 1, sfx: '_b', name: p.names[1], person: FP.partnerPerson(p) });
    return m;
  }

  function spending(expenses, trimPct = 0) {
    const t = { essential: 0, lifestyle: 0, flexible: 0 };
    for (const e of expenses || []) {
      const type = t[e.type] !== undefined ? e.type : 'flexible';
      t[type] += Math.max(0, +e.monthly || 0) * 12;
    }
    const total = t.essential + t.lifestyle + t.flexible;
    const trimmed = t.flexible * Math.max(0, Math.min(1, trimPct));
    return Object.assign(t, {
      total,
      trimmed,
      kept: total - trimmed,
      protected: t.essential + t.lifestyle
    });
  }

  function balances(state) {
    const b = { cash: 0, taxable: 0, deferred: 0, taxFree: 0, cpf: 0, other: 0, debt: 0 };
    const debts = [];
    for (const a of state.accounts || []) {
      const kind = FP.ACCOUNT_KINDS[a.kind] || FP.ACCOUNT_KINDS.cash;
      const bal = Math.max(0, +a.balance || 0);
      b[kind.bucket] += bal;
      if (kind.bucket === 'debt') debts.push({ name: a.name, balance: bal, rate: +a.rate || 0 });
    }
    b.assets = b.cash + b.taxable + b.deferred + b.taxFree + b.cpf + b.other;
    b.netWorth = b.assets - b.debt;
    b.investable = b.cash + b.taxable + b.deferred + b.taxFree;
    b.debts = debts;
    return b;
  }

  // Largest x in [0, room] with leftAfter(x) >= 0. leftAfter must decrease in x.
  function maxAffordable(leftAfter, room) {
    if (room <= 0 || leftAfter(0) <= 0) return 0;
    if (leftAfter(room) >= 0) return Math.floor(room);
    let lo = 0;
    let hi = room;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (leftAfter(mid) >= 0) lo = mid; else hi = mid;
    }
    return round10(lo);
  }

  function contribKeys(j, couple = false) {
    const base = j === 'US' ? ['k401', 'tradIra', 'rothIra', 'hsa'] : j === 'PH' ? ['pera'] : ['srs', 'cpfTopUp'];
    return couple ? base.concat(base.map(k => k + '_b')) : base;
  }

  function emptyContribs(j, couple = false) {
    const c = {};
    for (const k of contribKeys(j, couple)) c[k] = 0;
    return c;
  }

  // Expected marginal federal rate in retirement, used for Roth vs Traditional.
  function retirementFedMarginal(p, annualSpend) {
    const R = FP.RULES.US;
    const fs = p.filingStatus === 'mfj' ? 'mfj' : 'single';
    const ssOf = q => (q.pensionMonthly > 0 ? +q.pensionMonthly : FP.estimateSocialSecurity((+q.salary || 0) + (+q.bonus || 0))) * 12;
    const ss = members(p).reduce((s, m) => s + ssOf(m.person), 0);
    const fromDeferred = Math.max(0, annualSpend * (p.retirementSpendPct || 1) - ss);
    const taxable = Math.max(0, fromDeferred + 0.85 * ss - R.standardDeduction[fs]);
    return FP.marginalRate(taxable, R.brackets[fs]);
  }

  function buildPlan(state) {
    const p = person(state);
    const j = FP.jur(p);
    const s = state.settings || {};
    const spend = spending(state.expenses, s.flexTrimPct);
    const bal = balances(state);
    const contribs = emptyContribs(j, p.couple);
    const allocs = [];
    const steps = [];
    const mem = members(p);
    const who = m => (p.couple ? ` (${m.name})` : '');
    const mt = (t, m) => (t.members ? t.members[m.idx] : t);
    const rateOf = (t, m) => { const x = mt(t, m); return x.statutoryMarginal !== undefined ? x.statutoryMarginal : x.marginal; };
    const byRate = t => mem.slice().sort((x, y) => rateOf(t, y) - rateOf(t, x));

    const allocTotal = () => sum(allocs.map(a => a.amount));
    const leftWith = c => {
      const t = FP.computeTaxes(p, c);
      return t.takeHome - t.voluntaryTotal - spend.kept - allocTotal();
    };

    const base = FP.computeTaxes(p, contribs);
    const surplus = leftWith(contribs);
    const buffer = Math.max(0, surplus) * Math.max(0, Math.min(1, s.bufferPct || 0));
    const avail = () => leftWith(contribs) - buffer;

    const monthlyProtected = spend.protected / 12 + (spend.flexible - spend.trimmed) / 12;
    const efTarget = monthlyProtected * Math.max(0, s.emergencyMonths || 0);
    let efGap = Math.max(0, efTarget - bal.cash);

    const highDebt = bal.debts.filter(d => d.rate >= 0.07);
    const highDebtTotal = sum(highDebt.map(d => d.balance));
    const midDebt = bal.debts.filter(d => d.rate >= 0.04 && d.rate < 0.07);

    function cashStep(id, title, target, why, bucket) {
      const amount = round10(Math.max(0, Math.min(target, avail())));
      if (target < 50) return null;
      if (amount > 0) allocs.push({ id, amount, bucket });
      const step = { id, title, kind: 'cash', bucket, amount, target, taxSaved: 0, why };
      steps.push(step);
      return step;
    }

    function contribStep(id, title, key, room, why, bucket, owner = 0) {
      if (room <= 0) return null;
      const before = FP.computeTaxes(p, contribs).totalTax;
      const x = maxAffordable(v => leftWith(Object.assign({}, contribs, { [key]: contribs[key] + v })) - buffer, room);
      contribs[key] += x;
      const after = FP.computeTaxes(p, contribs).totalTax;
      const step = { id, title, kind: 'contrib', key, bucket, owner, amount: x, target: room, taxSaved: Math.max(0, before - after), why };
      steps.push(step);
      return step;
    }

    function skip(id, title, why) {
      steps.push({ id, title, kind: 'skip', amount: 0, taxSaved: 0, why, skipped: true });
    }

    // Savings goals, in your priority order: what each needs per month to arrive on time.
    function fundGoals() {
      if (!FP.sortedGoals) return;
      const today = FP.localParts().date;
      for (const g of FP.sortedGoals(state)) {
        const st = FP.goalStatus(state, g, today, 0);
        if (st.done || !(st.remaining > 0)) continue;
        const months = st.monthsLeft || 12;
        const yearNeed = Math.min(st.remaining, st.requiredMonthly * Math.min(12, months)) || Math.min(st.remaining, st.remaining / 12 * 12);
        const step = cashStep(`goal-${g.id}`, `Save for ${g.name}`, yearNeed,
          `${money(st.requiredMonthly || st.remaining / 12, j)} a month reaches ${money(st.target, j)}${g.date ? ` by ${fmtMonthShort(g.date)}` : ''}. ${FP.whereToKeep(j, st.monthsLeft)}`,
          'goal');
        // A goal due sooner than a year is funded over the months it has left.
        if (step) { step.goalId = g.id; step.owner = g.owner === 'b' ? 1 : 0; step.months = Math.min(12, months); step.perMonth = step.amount / step.months; }
      }
    }

    // 1. Starter emergency fund: one month of spending
    const starter = Math.min(efGap, monthlyProtected);
    const st = cashStep('ef-starter', 'Starter emergency fund', starter,
      'One month of spending in cash stops a surprise bill from landing on a credit card.', 'cash');
    if (st) efGap -= st.amount;

    if (j === 'US') {
      const t0 = FP.computeTaxes(p, contribs);
      // 2. Employer match, for each partner, richest match first
      const matchVal = m => (+m.person.matchRate || 0) * (+m.person.matchLimitPct || 0) * mt(t0, m).wages;
      for (const m of mem.slice().sort((x, y) => matchVal(y) - matchVal(x))) {
        const q = m.person;
        if (!((+q.matchRate || 0) > 0 && (+q.matchLimitPct || 0) > 0)) continue;
        const room = Math.min(mt(t0, m).wages * q.matchLimitPct, t0.caps['k401' + m.sfx]);
        const st2 = contribStep('match' + m.sfx, '401(k) up to the employer match' + who(m), 'k401' + m.sfx, room,
          `${p.couple ? `${m.name}'s employer` : 'Your employer'} adds ${Math.round(q.matchRate * 100)}¢ per dollar up to ${(q.matchLimitPct * 100).toFixed(0)}% of pay. That is an instant return no investment beats.`,
          'deferred', m.idx);
        if (st2) st2.employerMatch = Math.min(st2.amount, room) * q.matchRate;
      }
    }

    // 3. High-interest debt
    if (highDebtTotal > 0) {
      cashStep('debt-high', 'Pay off high-interest debt', highDebtTotal,
        `${highDebt.map(d => `${d.name} at ${(d.rate * 100).toFixed(1)}%`).join(', ')}. Paying it off is a guaranteed, tax-free return at that rate.`,
        'debt');
    }

    // 4. Full emergency fund
    if (efGap > 0) {
      cashStep('ef-full', `Emergency fund to ${s.emergencyMonths} months`, efGap,
        j === 'SG'
          ? 'Keep it in a high-yield savings account, T-bills or Singapore Savings Bonds so it earns something but stays reachable.'
          : j === 'PH'
            ? 'Keep it in a digital bank savings account or a money market fund. Interest is taxed 20% at source, so compare rates after tax.'
            : 'Keep it in a high-yield savings account or Treasury money-market fund.',
        'cash');
    }

    // 5. Savings goals (unless you chose to fund retirement top-ups first)
    if (s.goalsFirst !== false) fundGoals();

    if (j === 'US') {
      // 5. HSA
      for (const m of mem) {
        const t1 = FP.computeTaxes(p, contribs);
        const room = (t1.caps['hsa' + m.sfx] || 0) - contribs['hsa' + m.sfx];
        if (room > 0) contribStep('hsa' + m.sfx, 'Max the HSA' + who(m), 'hsa' + m.sfx, room,
          'Deductible going in, grows tax-free, and tax-free out for medical costs. Invest it and pay current bills out of pocket if you can.',
          'taxFree', m.idx);
      }
      // 6. IRA for each partner: Roth or Traditional (a spousal IRA works on a joint return)
      const retMarg = retirementFedMarginal(p, spend.kept);
      for (const m of byRate(FP.computeTaxes(p, contribs))) {
        const t2 = FP.computeTaxes(p, contribs);
        const x = mt(t2, m);
        const useTrad = x.fedMarginal > retMarg && x.iraDeductibleFrac > 0.5;
        if (useTrad) {
          contribStep('ira' + m.sfx, 'Traditional IRA' + who(m), 'tradIra' + m.sfx, t2.caps['ira' + m.sfx],
            `${p.couple ? `${m.name}'s` : 'Your'} federal rate now (${pct(x.fedMarginal)}) is above the ${pct(retMarg)} you are likely to pay in retirement, so take the deduction today.`,
            'deferred', m.idx);
        } else if (x.rothEligibleFrac > 0) {
          contribStep('ira' + m.sfx, 'Roth IRA' + who(m), 'rothIra' + m.sfx, t2.caps['ira' + m.sfx] * x.rothEligibleFrac,
            `At a ${pct(x.fedMarginal)} federal rate, paying tax now and withdrawing tax-free later is the better deal.${p.couple && m.idx === 1 && !mt(t2, m).wages ? ' A spousal IRA works even without earnings of your own.' : ''}`,
            'taxFree', m.idx);
        } else {
          skip('ira' + m.sfx, 'Backdoor Roth IRA' + who(m),
            'Income is above the Roth limit. A non-deductible Traditional IRA converted to Roth gets the same result; watch the pro-rata rule if there is other pre-tax IRA money.');
        }
      }
      // 7. Max 401(k), higher tax rate first
      for (const m of byRate(FP.computeTaxes(p, contribs))) {
        const t3 = FP.computeTaxes(p, contribs);
        const x = mt(t3, m);
        if (!x.wages) continue;
        contribStep('k401-max' + m.sfx, 'Raise 401(k) toward the limit' + who(m), 'k401' + m.sfx, t3.caps['k401' + m.sfx] - contribs['k401' + m.sfx],
          `Every dollar here saves ${pct(x.marginal)} in tax this year, so $1 of savings costs about ${money(1 - x.marginal, j, 2)} of take-home pay.`,
          'deferred', m.idx);
      }
    } else if (j === 'PH') {
      for (const m of byRate(FP.computeTaxes(p, contribs))) {
        const t1 = FP.computeTaxes(p, contribs);
        const cap = t1.caps['pera' + m.sfx];
        if (mt(t1, m).taxBefore > 0) {
          contribStep('pera' + m.sfx, 'Contribute to PERA' + who(m), 'pera' + m.sfx, cap,
            `5% of every peso comes back as a tax credit (up to ${money(cap * 0.05, j)}), and interest and dividends inside are tax-free instead of taxed 10-20%. Locked until 55 and at least 5 years; early withdrawal claws back the credit plus a penalty.`,
            'taxFree', m.idx);
        } else {
          skip('pera' + m.sfx, 'PERA' + who(m), `${p.couple ? `${m.name} owes` : 'You owe'} no income tax, so the 5% credit is worth nothing. PERA still shelters investment income, but MP2 and index funds stay more flexible.`);
        }
      }
    } else {
      const t1 = FP.computeTaxes(p, contribs);
      const order = byRate(t1);
      const worthy = order.filter(m => { const x = mt(t1, m); return x.statutoryMarginal >= 0.07 && !x.reliefCapHit; });
      for (const m of order) {
        if (worthy.includes(m)) continue;
        const x = mt(t1, m);
        const subject = p.couple ? `${m.name}'s` : 'Your';
        if (x.reliefCapHit) skip('srs' + m.sfx, 'SRS and CPF top-ups' + who(m), `${subject} reliefs already hit the S$80,000 cap, so further contributions give no tax relief.`);
        else skip('srs' + m.sfx, 'SRS and CPF top-ups' + who(m), `${subject} top tax rate is ${pct(x.statutoryMarginal)}. Below 7% the relief is too small to justify locking the money away; invest it flexibly instead.`);
      }
      // Relief is only worth the lock-up down to the 7% band (S$40,000 chargeable).
      const roomTo7 = m => Math.max(0, mt(FP.computeTaxes(p, contribs), m).chargeable - 40000);
      const srsStep = m => contribStep('srs' + m.sfx, 'Contribute to SRS' + who(m), 'srs' + m.sfx, Math.min(roomTo7(m), FP.computeTaxes(p, contribs).caps['srs' + m.sfx] - contribs['srs' + m.sfx]),
        `Saves ${pct(rateOf(FP.computeTaxes(p, contribs), m))} tax per dollar now. From age 63 only half of each withdrawal is taxed, so spreading S$40k a year over 10 years is effectively tax-free. Invest it; idle SRS cash earns 0.05%.`,
        'deferred', m.idx);
      const cpfStep = m => {
        const cap = FP.computeTaxes(p, contribs).caps['cpfTopUp' + m.sfx];
        if (cap > 0) contribStep('cpf-topup' + m.sfx, 'Cash top-up to CPF SA/RA' + who(m), 'cpfTopUp' + m.sfx, Math.min(roomTo7(m), cap - contribs['cpfTopUp' + m.sfx]),
          'Up to S$8,000 of relief and a guaranteed 4% or more, risk-free. Locked until retirement and paid out through CPF LIFE, so only top up money you will not need before then.',
          'cpf', m.idx);
      };
      if (p.risk === 'conservative') { worthy.forEach(cpfStep); worthy.forEach(srsStep); }
      else { worthy.forEach(srsStep); worthy.forEach(cpfStep); }
    }

    if (s.goalsFirst === false) fundGoals();

    // Moderate-interest debt is a judgement call: note it, keep investing.
    if (midDebt.length) {
      const d = midDebt.map(x => `${x.name} (${(x.rate * 100).toFixed(1)}%)`).join(', ');
      skip('debt-mid', 'Moderate-rate debt', `${d}: keep paying on schedule. Extra payments are a reasonable choice if you prefer a guaranteed return over market risk.`);
    }

    // Philippines: Pag-IBIG MP2 fills the fixed-income share of new money
    if (j === 'PH') {
      const fixed = allocation(p).bonds / 100;
      const room = avail() * fixed;
      if (room >= 50) {
        cashStep('mp2', 'Save in Pag-IBIG MP2', room,
          `Government-guaranteed 5-year savings with tax-free dividends (${pct(FP.RULES.PH.mp2.recentDividend)} for 2024). It covers the ${Math.round(fixed * 100)}% fixed-income part of your portfolio.`,
          'taxable');
      }
    }

    // Final: invest the rest
    const rest = avail();
    if (rest > 0) {
      cashStep('invest', 'Invest the rest in a diversified index portfolio', rest,
        j === 'SG'
          ? 'No capital gains tax in Singapore. Prefer Ireland-domiciled UCITS ETFs: 15% US dividend withholding instead of 30%, and no US estate-tax exposure.'
          : j === 'PH'
            ? 'Low-cost index funds or UITFs (PSEi or global), or global ETFs through a broker. Since July 2025 the stock transaction tax is 0.1%; local cash dividends are taxed 10%.'
            : 'A low-cost total-market index fund in a taxable account. Hold over a year for long-term capital gains rates.',
        'taxable');
    }

    const taxPlan = FP.computeTaxes(p, contribs);
    const leftover = taxPlan.takeHome - taxPlan.voluntaryTotal - spend.kept - allocTotal();
    const ownSaving = taxPlan.mandatorySavings + taxPlan.voluntaryTotal + allocTotal();
    const employer = (taxPlan.cpfEmployer || 0) + (taxPlan.employerGov || 0) + taxPlan.employerMatch;

    return {
      jurisdiction: j,
      person: p,
      spend,
      balances: bal,
      steps,
      contribs,
      allocs,
      taxBase: base,
      taxPlan,
      taxSaved: base.totalTax - taxPlan.totalTax,
      surplus,
      deficit: surplus < 0 ? -surplus : 0,
      buffer: Math.max(0, leftover),
      ownSaving,
      employer,
      savingsRate: base.gross ? ownSaving / base.gross : 0,
      efTarget,
      monthlyProtected
    };
  }

  function currentPath(state) {
    const p = person(state);
    const j = FP.jur(p);
    const cur = state.current || {};
    const contribs = emptyContribs(j, p.couple);
    for (const k of contribKeys(j, p.couple)) contribs[k] = Math.max(0, +cur[k] || 0);
    const tax = FP.computeTaxes(p, contribs);
    const spend = spending(state.expenses, 0);
    const investing = Math.max(0, +cur.investMonthly || 0) * 12;
    const debtPaydown = Math.max(0, +cur.extraDebtMonthly || 0) * 12;
    const leftover = tax.takeHome - tax.voluntaryTotal - spend.total - investing - debtPaydown;
    const ownSaving = tax.mandatorySavings + tax.voluntaryTotal + investing + debtPaydown + Math.max(0, leftover);
    return {
      tax, contribs, spend, investing, debtPaydown, leftover,
      ownSaving,
      employer: (tax.cpfEmployer || 0) + (tax.employerGov || 0) + tax.employerMatch,
      savingsRate: tax.gross ? ownSaving / tax.gross : 0
    };
  }

  // Tax cost of putting $1 into each vehicle at the current margin.
  function costPerDollar(state) {
    const p = person(state);
    const j = FP.jur(p);
    const base = emptyContribs(j, p.couple);
    const t0 = FP.computeTaxes(p, base);
    const rows = [];
    const mem = members(p);
    const probe1 = (key, label, note) => {
      const step = 1000;
      const t1 = FP.computeTaxes(p, Object.assign({}, base, { [key]: step }));
      const saved = (t0.totalTax - t1.totalTax) / step;
      rows.push({ key, label, saved, cost: 1 - saved, note });
    };
    // One row per partner, since each has their own tax rate and limits
    const probe = (key, label, note) => mem.forEach(m => probe1(key + m.sfx, label + (p.couple ? ` (${m.name})` : ''), note));
    if (j === 'SG') {
      probe('srs', 'SRS', 'Locked until 63 (5% penalty if early)');
      if (t0.caps.cpfTopUp > 0 || t0.caps.cpfTopUp_b > 0) probe('cpfTopUp', 'CPF cash top-up', 'Locked; pays out via CPF LIFE');
    } else if (j === 'PH') {
      probe('pera', 'PERA', 'Locked until 55; credit clawed back if early');
      rows.push({ key: 'mp2', label: 'Pag-IBIG MP2', saved: 0, cost: 1, note: 'No credit, but dividends are tax-free; 5-year term' });
    } else {
      probe('k401', 'Traditional 401(k)', 'Taxed on withdrawal');
      if (t0.caps.hsa > 0 || t0.caps.hsa_b > 0) probe('hsa', 'HSA', 'Tax-free for medical costs');
      probe('tradIra', 'Traditional IRA', t0.iraDeductibleFrac < 1 ? 'Deduction phased out at your income' : 'Taxed on withdrawal');
      rows.push({ key: 'rothIra', label: 'Roth IRA', saved: 0, cost: 1, note: 'No deduction now; tax-free later' });
    }
    rows.push({ key: 'taxable', label: 'Brokerage account', saved: 0, cost: 1, note: j === 'SG' ? 'Fully flexible; no capital gains tax' : j === 'PH' ? 'Flexible; 0.1% tax on stock sales, 10% on local dividends' : 'Flexible; gains taxed when sold' });
    return rows;
  }

  function allocation(p) {
    const r = FP.RISK[p.risk] || FP.RISK.balanced;
    const age = p.couple && p.partner ? ((+p.age || 30) + (+p.partner.age || +p.age || 30)) / 2 : (+p.age || 30);
    const stocks = Math.max(20, Math.min(95, Math.round(r.base - age)));
    const bonds = 100 - stocks;
    const j = FP.jur(p);
    const lines = j === 'SG'
      ? [
          { label: 'Global equities', pct: stocks, how: 'Ireland-domiciled all-world or S&P 500 UCITS ETF (accumulating)' },
          { label: 'Bonds and fixed income', pct: bonds, how: 'SGS bonds, ABF SG Bond ETF, SSBs; CPF SA already acts as a bond' }
        ]
      : j === 'PH'
        ? [
            { label: 'Equities', pct: stocks, how: 'Global index funds or ETFs, plus a PSEi index fund or UITF; PERA funds where you can' },
            { label: 'Fixed income', pct: bonds, how: 'Pag-IBIG MP2, Retail Treasury Bonds, peso bond funds' }
          ]
        : [
          { label: 'Stocks', pct: stocks, how: 'Total US + international index funds' },
          { label: 'Bonds', pct: bonds, how: 'Total bond index or TIPS, held in the 401(k)/IRA where interest is sheltered' }
        ];
    return { stocks, bonds, lines };
  }

  function healthChecks(state, plan, cur) {
    const out = [];
    const s = state.settings || {};
    const months = plan.monthlyProtected ? plan.balances.cash / plan.monthlyProtected : 0;
    out.push({
      label: 'Emergency fund',
      value: `${months.toFixed(1)} months`,
      status: months >= (s.emergencyMonths || 6) ? 'good' : months >= 3 ? 'warning' : 'critical',
      detail: `Target ${s.emergencyMonths || 6} months of spending`
    });
    const hi = plan.balances.debts.filter(d => d.rate >= 0.07);
    out.push({
      label: 'High-interest debt',
      value: hi.length ? money(sum(hi.map(d => d.balance)), plan.jurisdiction) : 'None',
      status: hi.length ? 'critical' : 'good',
      detail: hi.length ? 'Rates of 7% or more' : 'Nothing above 7%'
    });
    const ratio = cur.tax.takeHome ? cur.spend.total / (cur.tax.takeHome - cur.tax.voluntaryTotal) : 1;
    out.push({
      label: 'Spending vs take-home',
      value: pct(ratio),
      status: ratio < 0.8 ? 'good' : ratio < 1 ? 'warning' : 'critical',
      detail: 'Share of take-home pay you spend today'
    });
    out.push({
      label: 'Savings rate (plan)',
      value: pct(plan.savingsRate),
      status: plan.savingsRate >= 0.2 ? 'good' : plan.savingsRate >= 0.1 ? 'warning' : 'serious',
      detail: plan.jurisdiction === 'SG' ? 'Of gross pay, including your CPF share' : plan.jurisdiction === 'PH' ? 'Of gross pay, including SSS and Pag-IBIG' : 'Of gross pay'
    });
    const saved = cur.tax.totalTax - plan.taxPlan.totalTax;
    out.push({
      label: 'Tax relief left on the table',
      value: saved > 1 ? money(saved, plan.jurisdiction) : 'None',
      status: saved > 1000 ? 'serious' : saved > 1 ? 'warning' : 'good',
      detail: 'Extra tax you pay each year versus the plan'
    });
    return out;
  }

  function tips(state, plan) {
    const j = plan.jurisdiction;
    const t = plan.taxPlan;
    const list = [];
    if (j === 'PH') {
      list.push({ title: 'Use the ₱90,000 exemption', body: '13th month pay and other bonuses up to ₱90,000 a year are tax-free, and so are de minimis benefits like rice and clothing allowances. When you negotiate pay, ask for part of it in these forms.' });
      list.push({ title: 'Claim your PERA credit', body: 'Contributions made by 31 Dec earn a 5% credit against this year\'s tax. Get the certificate from your PERA administrator; employees on substituted filing may need to file their own return to use it.' });
      list.push({ title: 'MP2 beats time deposits after tax', body: 'Bank interest loses 20% to final tax, and since July 2025 new long-term deposits lose their exemption too. MP2 dividends are tax-free and government-guaranteed.' });
      list.push({ title: 'Know what your SSS pension covers', body: 'The pension formula only counts salary credit up to ₱20,000. Contributions above that go to the MySSS Pension Booster (formerly WISP), paid as a separate lump sum.' });
      list.push({ title: 'Company retirement pay is tax-free', body: 'Retirement pay under RA 7641 (age 60 or older, at least 5 years with the employer) is not taxed. Check whether your employer\'s plan is more generous.' });
      if (state.profile.residency === 'ofw') list.push({ title: 'OFW advantages', body: 'Income earned abroad is not taxed in the Philippines, and the PERA cap doubles to ₱200,000. Keep paying SSS, PhilHealth and Pag-IBIG voluntarily to keep your benefits.' });
    } else if (j === 'SG') {
      list.push({ title: 'Beat the 31 December cut-off', body: 'SRS contributions and CPF cash top-ups made by 31 Dec count for next year\'s assessment. Missing it pushes the relief out a full year.' });
      list.push({ title: 'Invest your SRS balance', body: 'SRS cash earns 0.05%. Use it for ETFs, SGS bonds, T-bills or endowment plans through your SRS operator.' });
      list.push({ title: 'Pick the ETF domicile, not just the index', body: 'Ireland-domiciled UCITS ETFs pay 15% withholding on US dividends instead of 30%, and avoid US estate tax on holdings above US$60,000.' });
      list.push({ title: 'Plan SRS withdrawals for zero tax', body: 'From 63 you get 10 years of withdrawals with 50% taxable. About S$40,000 a year keeps the taxable half inside the 0% band.' });
      if (t.reliefCapHit) list.push({ title: 'You are at the relief cap', body: 'Personal reliefs are capped at S$80,000 a year. Extra SRS or top-ups only make sense for growth or retirement income, not tax.' });
      list.push({ title: 'Use OA money deliberately', body: 'OA earns 2.5%. Keep enough for housing; transfers to SA earn 4% but are irreversible and give no tax relief.' });
    } else {
      list.push({ title: 'Never leave match money behind', body: 'Contribute at least enough to collect the full employer match before any other goal except a starter emergency fund.' });
      if (t.rothEligibleFrac < 1) list.push({ title: 'Backdoor Roth', body: 'Above the Roth income limit, make a non-deductible Traditional IRA contribution and convert it. The pro-rata rule applies if you hold other pre-tax IRA money.' });
      list.push({ title: 'Asset location', body: 'Hold bonds in the 401(k) or Traditional IRA, the highest-growth stocks in Roth, and broad index funds in taxable accounts.' });
      list.push({ title: 'Harvest losses, hold winners', body: 'Sell losing positions to offset gains (mind the 30-day wash-sale rule) and hold winners over a year for long-term rates.' });
      if (t.fedMarginal <= 0.12) list.push({ title: 'Use the 0% capital gains bracket', body: 'In low-income years you can realise long-term gains at 0% and reset your cost basis.' });
      list.push({ title: 'Mind the deadlines', body: '401(k) contributions must come out of 2026 pay by 31 Dec. IRA and HSA contributions for 2026 can be made until 15 Apr 2027.' });
      if (state.profile.hsaEligible) list.push({ title: 'Treat the HSA as a retirement account', body: 'Invest the balance, pay medical bills out of pocket, and keep receipts. You can reimburse yourself tax-free years later.' });
    }
    if (plan.person.couple) list.unshift(...coupleTips(j, plan.person));
    return list;
  }

  function coupleTips(j, p) {
    const n = p.names;
    const list = [{ title: 'Agree the split once, then automate it', body: `Send each person's share of shared bills and shared savings to a joint account on payday. ${n[0]} and ${n[1]} each keep the rest as personal money, no questions asked.` }];
    if (j === 'SG') {
      list.push({ title: 'Two sets of relief caps', body: 'Each of you has your own S$15,300 SRS cap, S$8,000 CPF top-up relief and S$80,000 relief cap. Topping up a spouse\'s CPF earns another S$8,000 of relief if their income last year was S$8,000 or less.' });
      list.push({ title: 'Claim spouse and parent reliefs once', body: 'Spouse relief applies if your partner earned S$8,000 or less last year. Parent relief can be shared between siblings but not double-claimed.' });
    } else if (j === 'PH') {
      list.push({ title: 'Each of you gets the full allowances', body: 'Spouses are taxed separately, so each has their own ₱250,000 zero bracket, ₱90,000 bonus exemption and ₱100,000 PERA limit.' });
    } else {
      list.push({ title: 'Spousal IRA', body: 'On a joint return, a partner with little or no income can still contribute a full IRA based on the other\'s earnings.' });
      list.push({ title: 'Joint versus separate', body: 'Married filing jointly is usually cheaper, and the Roth and IRA limits above assume it. Filing separately mostly helps with income-driven student loan payments.' });
      list.push({ title: 'Fill both 401(k)s', body: 'Each of you has your own 401(k) limit and match. Collect both matches before maxing either plan.' });
    }
    return list;
  }

  // Who pays what each month: each partner's share of shared bills and
  // shared savings, and the personal money each keeps.
  function whoPays(state, plan) {
    const p = plan.person;
    if (!p.couple) return null;
    const trim = Math.max(0, Math.min(1, (state.settings || {}).flexTrimPct || 0));
    const personal = [0, 0];
    let jointExpenses = 0;
    for (const e of state.expenses || []) {
      const amt = Math.max(0, +e.monthly || 0) * 12 * (e.type === 'flexible' ? 1 - trim : 1);
      if (e.owner === 'a') personal[0] += amt;
      else if (e.owner === 'b') personal[1] += amt;
      else jointExpenses += amt;
    }
    const t = plan.taxPlan;
    const ms = t.members || [t];
    // Savings are pooled: tax-advantaged accounts sit in one name but are funded together.
    const own = [0, 0];
    for (const [k, v] of Object.entries(plan.contribs)) own[k.endsWith('_b') ? 1 : 0] += v;
    // A goal for one partner is funded from that partner's own money, not the joint account.
    const ownGoals = [0, 0];
    for (const st of plan.steps || []) {
      if (!st.goalId || !(st.amount > 0)) continue;
      const g = (state.goals || []).find(x => x.id === st.goalId);
      if (g && (g.owner === 'a' || g.owner === 'b')) ownGoals[g.owner === 'b' ? 1 : 0] += st.amount;
    }
    const jointSavings = sum(plan.allocs.map(a => a.amount)) - ownGoals[0] - ownGoals[1] + own[0] + own[1];
    const jointCosts = jointExpenses + jointSavings;
    personal[0] += ownGoals[0];
    personal[1] += ownGoals[1];
    const takeHome = ms.map(m => m.takeHome);
    const total = takeHome[0] + takeHome[1];
    let shares;
    if (p.split === 'leftover' && total > 0) {
      // Each keeps the same percentage of their own take-home pay.
      const k = (total - personal[0] - personal[1] - jointCosts) / total;
      shares = takeHome.map((x, i) => x - personal[i] - k * x);
    } else {
      const r = p.split === 'equal' || total <= 0 ? [0.5, 0.5] : takeHome.map(x => Math.max(0, x) / total);
      shares = r.map(x => x * jointCosts);
    }
    const ratio = shares.map(x => (jointCosts ? x / jointCosts : 0.5));
    const out = ms.map((m, i) => {
      const share = shares[i];
      return {
        name: p.names[i], takeHome: takeHome[i], intoOwnAccounts: own[i], personal: personal[i] - ownGoals[i], ownGoals: ownGoals[i],
        ratio: ratio[i], jointShare: share, left: takeHome[i] - personal[i] - share
      };
    });
    return { members: out, jointExpenses, jointSavings, jointCosts, split: p.split };
  }

  function daysUntilDeadline(j, now = new Date()) {
    const d = FP.RULES[j].deadline;
    let target = new Date(now.getFullYear(), d.month, d.day, 23, 59);
    if (target < now) target = new Date(now.getFullYear() + 1, d.month, d.day, 23, 59);
    return { days: Math.ceil((target - now) / 86400000), label: d.label, what: d.what };
  }

  /* -------- formatting helpers shared with the UI -------- */
  function pct(x, digits = 1) {
    if (!isFinite(x)) return '–';
    const v = x * 100;
    return `${Math.abs(v) < 10 && digits ? v.toFixed(digits) : v.toFixed(0)}%`;
  }
  function money(x, j = 'SG', digits = 0) {
    const sym = FP.RULES[j] ? FP.RULES[j].symbol : '$';
    const v = Number(x) || 0;
    const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return `${v < 0 ? '−' : ''}${sym}${s}`;
  }

  Object.assign(FP, {
    person, members, whoPays, spending, balances, maxAffordable, buildPlan, currentPath,
    costPerDollar, allocation, healthChecks, tips, daysUntilDeadline,
    contribKeys, emptyContribs, retirementFedMarginal, pct, money
  });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
