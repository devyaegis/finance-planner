/*
 * Example households and storage helpers.
 * The examples are illustrative only, not anyone's real figures.
 */
(function (FP) {
  'use strict';

  let seq = 0;
  const id = () => `id${Date.now().toString(36)}${(seq++).toString(36)}`;

  const SETTINGS = { emergencyMonths: 6, flexTrimPct: 0.15, bufferPct: 0.1, raiseSavePct: 0.5, goalsFirst: true, paydays: '15,30' };

  function exampleSG() {
    return {
      version: 1,
      isExample: true,
      profile: {
        jurisdiction: 'SG', age: 31, retireAge: 62, lifeExpectancy: 90,
        residency: 'local', filingStatus: 'single', stateTaxRate: 0,
        hsaEligible: false, hsaFamily: false, hasWorkplacePlan: true,
        risk: 'balanced', expectedReturn: 0, inflation: 0.02, salaryGrowth: 0.035,
        cashRate: 0.025, pensionMonthly: 0, pensionAge: 65, retirementSpendPct: 1, cpfHousingMonthly: 0
      },
      income: { salary: 84000, bonus: 14000, otherIncome: 0, otherReliefs: 0, taxRebate: 0, matchRate: 0, matchLimitPct: 0 },
      expenses: [
        ['Rent / mortgage share', 1600, 'essential'],
        ['Groceries', 500, 'essential'],
        ['Transport', 220, 'essential'],
        ['Utilities, phone, internet', 180, 'essential'],
        ['Insurance premiums', 250, 'essential'],
        ['Allowance for parents', 500, 'essential'],
        ['Dining out with friends', 600, 'lifestyle'],
        ['Travel fund', 400, 'lifestyle'],
        ['Gym and classes', 150, 'lifestyle'],
        ['Shopping', 350, 'flexible'],
        ['Food delivery and rides', 250, 'flexible'],
        ['Entertainment', 200, 'flexible'],
        ['Subscriptions', 60, 'flexible']
      ].map(([name, monthly, type]) => ({ id: id(), name, monthly, type })),
      accounts: [
        ['High-yield savings', 'emergency', 28000, 0.025],
        ['Brokerage account', 'brokerage', 22000, 0],
        ['CPF Ordinary Account', 'cpf_oa', 48000, 0.025],
        ['CPF Special Account', 'cpf_sa', 21000, 0.04],
        ['CPF MediSave', 'cpf_ma', 26000, 0.04],
        ['SRS', 'srs', 0, 0],
        ['Credit card balance', 'debt', 1200, 0.268]
      ].map(([name, kind, balance, rate]) => ({ id: id(), name, kind, balance, rate })),
      current: { srs: 0, cpfTopUp: 0, k401: 0, tradIra: 0, rothIra: 0, hsa: 0, investMonthly: 300, extraDebtMonthly: 0 },
      settings: Object.assign({}, SETTINGS),
      snapshots: [
        { date: '2026-06', netWorth: 128400, assets: 130100, liabilities: 1700, spending: { essential: 3210, lifestyle: 1320, flexible: 1010 } },
        { date: '2026-07', netWorth: 131900, assets: 133300, liabilities: 1400, spending: { essential: 3250, lifestyle: 980, flexible: 940 } },
        { date: '2026-08', netWorth: 135200, assets: 136700, liabilities: 1500, spending: { essential: 3240, lifestyle: 1210, flexible: 870 } },
        { date: '2026-09', netWorth: 137100, assets: 138300, liabilities: 1200, spending: { essential: 3300, lifestyle: 1400, flexible: 990 } },
        { date: '2026-10', netWorth: 142600, assets: 143800, liabilities: 1200, spending: { essential: 3250, lifestyle: 1100, flexible: 820 } }
      ]
    };
  }

  function exampleUS() {
    return {
      version: 1,
      isExample: true,
      profile: {
        jurisdiction: 'US', age: 31, retireAge: 62, lifeExpectancy: 90,
        residency: 'local', filingStatus: 'single', stateTaxRate: 0.05,
        hsaEligible: true, hsaFamily: false, hasWorkplacePlan: true,
        risk: 'balanced', expectedReturn: 0, inflation: 0.025, salaryGrowth: 0.035,
        cashRate: 0.035, pensionMonthly: 0, pensionAge: 67, retirementSpendPct: 1
      },
      income: { salary: 95000, bonus: 5000, otherIncome: 0, otherReliefs: 0, taxRebate: 0, matchRate: 1, matchLimitPct: 0.04 },
      expenses: [
        ['Rent', 1900, 'essential'],
        ['Groceries', 450, 'essential'],
        ['Car payment and insurance', 550, 'essential'],
        ['Utilities and phone', 200, 'essential'],
        ['Health premiums', 150, 'essential'],
        ['Student loan minimum', 300, 'essential'],
        ['Dining out', 450, 'lifestyle'],
        ['Travel fund', 350, 'lifestyle'],
        ['Climbing gym', 60, 'lifestyle'],
        ['Shopping', 300, 'flexible'],
        ['Entertainment', 200, 'flexible'],
        ['Subscriptions', 70, 'flexible']
      ].map(([name, monthly, type]) => ({ id: id(), name, monthly, type })),
      accounts: [
        ['Checking', 'cash', 3000, 0],
        ['High-yield savings', 'emergency', 12000, 0.035],
        ['401(k)', 'k401', 38000, 0],
        ['Roth IRA', 'roth', 9000, 0],
        ['Brokerage', 'brokerage', 5000, 0],
        ['Credit card', 'debt', 2500, 0.24],
        ['Student loan', 'debt', 22000, 0.055]
      ].map(([name, kind, balance, rate]) => ({ id: id(), name, kind, balance, rate })),
      current: { srs: 0, cpfTopUp: 0, k401: 3800, tradIra: 0, rothIra: 0, hsa: 0, investMonthly: 0, extraDebtMonthly: 0 },
      settings: Object.assign({}, SETTINGS),
      snapshots: [
        { date: '2026-07', netWorth: 37100, assets: 63000, liabilities: 25900, spending: { essential: 3560, lifestyle: 930, flexible: 640 } },
        { date: '2026-08', netWorth: 38400, assets: 64000, liabilities: 25600, spending: { essential: 3540, lifestyle: 780, flexible: 590 } },
        { date: '2026-09', netWorth: 40200, assets: 65400, liabilities: 25200, spending: { essential: 3580, lifestyle: 900, flexible: 610 } },
        { date: '2026-10', netWorth: 42500, assets: 67000, liabilities: 24500, spending: { essential: 3550, lifestyle: 820, flexible: 560 } }
      ]
    };
  }

  function examplePH() {
    return {
      version: 1,
      isExample: true,
      profile: {
        jurisdiction: 'PH', age: 30, retireAge: 60, lifeExpectancy: 85,
        residency: 'employed', minimumWage: false, filingStatus: 'single', stateTaxRate: 0,
        hsaEligible: false, hsaFamily: false, hasWorkplacePlan: true,
        risk: 'balanced', expectedReturn: 0.08, inflation: 0.035, salaryGrowth: 0.06,
        cashRate: 0.04, pensionMonthly: 0, pensionAge: 60, retirementSpendPct: 1, cpfHousingMonthly: 0
      },
      income: { salary: 1080000, bonus: 150000, otherIncome: 0, nonTaxableMonthly: 2000, otherReliefs: 0, taxRebate: 0, matchRate: 0, matchLimitPct: 0 },
      expenses: [
        ['Condo rent', 18000, 'essential'],
        ['Groceries and market', 9000, 'essential'],
        ['Electricity, water, internet', 4500, 'essential'],
        ['Transport and Grab', 4000, 'essential'],
        ['HMO and insurance', 2500, 'essential'],
        ['Support for family', 6000, 'essential'],
        ['Dining out with barkada', 4500, 'lifestyle'],
        ['Travel fund', 4000, 'lifestyle'],
        ['Gym', 1500, 'lifestyle'],
        ['Shopping', 3500, 'flexible'],
        ['Food delivery', 2500, 'flexible'],
        ['Entertainment', 2000, 'flexible'],
        ['Subscriptions', 1000, 'flexible']
      ].map(([name, monthly, type]) => ({ id: id(), name, monthly, type })),
      accounts: [
        ['Payroll savings', 'cash', 30000, 0.0025],
        ['Digital bank savings', 'emergency', 280000, 0.04],
        ['Index fund / UITF', 'brokerage', 150000, 0],
        ['Pag-IBIG MP2', 'mp2', 60000, 0.07],
        ['Pag-IBIG regular savings', 'pagibig', 45000, 0.065],
        ['PERA', 'pera', 0, 0],
        ['Credit card', 'debt', 25000, 0.36]
      ].map(([name, kind, balance, rate]) => ({ id: id(), name, kind, balance, rate })),
      current: { srs: 0, cpfTopUp: 0, k401: 0, tradIra: 0, rothIra: 0, hsa: 0, pera: 0, investMonthly: 5000, extraDebtMonthly: 0 },
      settings: Object.assign({}, SETTINGS),
      snapshots: [
        { date: '2026-07', netWorth: 489000, assets: 520000, liabilities: 31000, spending: { essential: 43500, lifestyle: 11200, flexible: 9800 } },
        { date: '2026-08', netWorth: 507000, assets: 535000, liabilities: 28000, spending: { essential: 44200, lifestyle: 9100, flexible: 8700 } },
        { date: '2026-09', netWorth: 521000, assets: 548000, liabilities: 27000, spending: { essential: 44000, lifestyle: 10600, flexible: 9500 } },
        { date: '2026-10', netWorth: 540000, assets: 565000, liabilities: 25000, spending: { essential: 43800, lifestyle: 9700, flexible: 8600 } }
      ]
    };
  }

  function partnerDefaults(j) {
    return {
      age: 30, residency: 'employed', salary: 0, bonus: 0, otherIncome: 0, otherReliefs: 0, taxRebate: 0,
      matchRate: 0, matchLimitPct: 0, hsaEligible: false, hsaFamily: false, hasWorkplacePlan: true,
      pensionMonthly: 0, pensionAge: j === 'US' ? 67 : j === 'PH' ? 60 : 65
    };
  }

  const rows = (list, f) => list.map(f);
  const exp = ([name, monthly, type, owner]) => ({ id: id(), name, monthly, type, owner: owner || 'joint' });
  const acc = ([name, kind, balance, rate, owner]) => ({ id: id(), name, kind, balance, rate, owner: owner || 'joint' });

  // The same household as the single examples, with a partner added.
  function coupleFor(j) {
    const s = j === 'US' ? exampleUS() : j === 'PH' ? examplePH() : exampleSG();
    s.household = { couple: true, names: ['Alex', 'Sam'], split: 'leftover' };
    s.partner = partnerDefaults(j);
    if (j === 'SG') {
      Object.assign(s.partner, { age: 29, salary: 66000, bonus: 8000 });
      s.expenses = rows([
        ['HDB loan (cash portion)', 1400, 'essential'], ['Groceries', 800, 'essential'],
        ['Utilities, phone, internet', 260, 'essential'], ['Town council and insurance', 180, 'essential'],
        ['Allowance for Alex\'s parents', 500, 'essential', 'a'], ['Allowance for Sam\'s parents', 400, 'essential', 'b'],
        ['Alex: transport and insurance', 470, 'essential', 'a'], ['Sam: transport and insurance', 380, 'essential', 'b'],
        ['Dining out together', 800, 'lifestyle'], ['Travel fund', 700, 'lifestyle'],
        ['Alex: gym', 150, 'lifestyle', 'a'], ['Sam: pilates', 180, 'lifestyle', 'b'],
        ['Alex: shopping', 300, 'flexible', 'a'], ['Sam: shopping', 350, 'flexible', 'b'],
        ['Food delivery', 350, 'flexible'], ['Entertainment', 250, 'flexible'], ['Subscriptions', 80, 'flexible']
      ], exp);
      s.accounts = rows([
        ['Joint high-yield savings', 'emergency', 45000, 0.025], ['Alex: brokerage', 'brokerage', 22000, 0, 'a'],
        ['Sam: brokerage', 'brokerage', 9000, 0, 'b'],
        ['Alex: CPF OA', 'cpf_oa', 48000, 0.025, 'a'], ['Alex: CPF SA', 'cpf_sa', 21000, 0.04, 'a'], ['Alex: CPF MA', 'cpf_ma', 26000, 0.04, 'a'],
        ['Sam: CPF OA', 'cpf_oa', 31000, 0.025, 'b'], ['Sam: CPF SA', 'cpf_sa', 14000, 0.04, 'b'], ['Sam: CPF MA', 'cpf_ma', 18000, 0.04, 'b'],
        ['Alex: credit card', 'debt', 1200, 0.268, 'a']
      ], acc);
      s.profile.cpfHousingMonthly = 1200;
      s.current = Object.assign(s.current, { investMonthly: 500 });
      s.snapshots = s.snapshots.map((x, i) => Object.assign({}, x, { netWorth: x.netWorth + 64000 + i * 2400, assets: x.assets + 64000 + i * 2400, spending: { essential: 4950 + (i % 2) * 120, lifestyle: 1800 + (i % 3) * 160, flexible: 1300 - (i % 2) * 90 } }));
    } else if (j === 'US') {
      Object.assign(s.partner, { age: 33, salary: 72000, bonus: 3000, matchRate: 0.5, matchLimitPct: 0.06, pensionAge: 67 });
      s.profile.filingStatus = 'mfj';
      s.profile.hsaFamily = true;
      s.expenses = rows([
        ['Rent', 2600, 'essential'], ['Groceries', 750, 'essential'], ['Utilities and phone', 280, 'essential'],
        ['Health premiums', 300, 'essential'], ['Alex: car payment and insurance', 550, 'essential', 'a'],
        ['Sam: student loan minimum', 300, 'essential', 'b'], ['Sam: transit', 90, 'essential', 'b'],
        ['Dining out together', 600, 'lifestyle'], ['Travel fund', 500, 'lifestyle'],
        ['Alex: climbing gym', 60, 'lifestyle', 'a'], ['Sam: running club and races', 80, 'lifestyle', 'b'],
        ['Alex: shopping', 200, 'flexible', 'a'], ['Sam: shopping', 250, 'flexible', 'b'],
        ['Entertainment', 250, 'flexible'], ['Subscriptions', 90, 'flexible']
      ], exp);
      s.accounts = rows([
        ['Joint checking', 'cash', 5000, 0], ['Joint high-yield savings', 'emergency', 22000, 0.035],
        ['Alex: 401(k)', 'k401', 38000, 0, 'a'], ['Sam: 401(k)', 'k401', 26000, 0, 'b'],
        ['Alex: Roth IRA', 'roth', 9000, 0, 'a'], ['Sam: Roth IRA', 'roth', 4000, 0, 'b'],
        ['Joint brokerage', 'brokerage', 8000, 0],
        ['Alex: credit card', 'debt', 2500, 0.24, 'a'], ['Sam: student loan', 'debt', 22000, 0.055, 'b']
      ], acc);
      s.current = Object.assign(s.current, { k401: 3800, k401_b: 3000 });
      s.snapshots = s.snapshots.map((x, i) => Object.assign({}, x, { netWorth: x.netWorth + 36000 + i * 1500, assets: x.assets + 58000 + i * 1200, liabilities: x.liabilities + 22000 - i * 300, spending: { essential: 4850 + (i % 2) * 90, lifestyle: 1200 + (i % 3) * 110, flexible: 760 - (i % 2) * 60 } }));
    } else {
      // Sam has a full-time job and freelances on the side.
      Object.assign(s.partner, { age: 28, salary: 720000, bonus: 90000, residency: 'employed', nonTaxableMonthly: 1500, minimumWage: false, freelanceGross: 25000 * 12, freelanceExpenses: 0, freelanceMethod: 'auto' });
      s.expenses = rows([
        ['Condo rent', 25000, 'essential'], ['Groceries and market', 12000, 'essential'],
        ['Electricity, water, internet', 6000, 'essential'], ['HMO and insurance', 4500, 'essential'],
        ['Support for Alex\'s family', 6000, 'essential', 'a'], ['Support for Sam\'s family', 5000, 'essential', 'b'],
        ['Alex: transport', 4000, 'essential', 'a'], ['Sam: transport', 3500, 'essential', 'b'],
        ['Dates and dining out', 6000, 'lifestyle'], ['Travel fund', 6000, 'lifestyle'],
        ['Alex: gym', 1500, 'lifestyle', 'a'], ['Sam: dance classes', 2000, 'lifestyle', 'b'],
        ['Alex: shopping', 3000, 'flexible', 'a'], ['Sam: shopping', 3500, 'flexible', 'b'],
        ['Food delivery', 3000, 'flexible'], ['Subscriptions', 1200, 'flexible']
      ], exp);
      s.accounts = rows([
        ['Joint digital bank savings', 'emergency', 420000, 0.04], ['Alex: payroll account', 'cash', 30000, 0.0025, 'a'],
        ['Sam: payroll account', 'cash', 20000, 0.0025, 'b'],
        ['Joint index fund / UITF', 'brokerage', 180000, 0], ['Alex: Pag-IBIG MP2', 'mp2', 60000, 0.07, 'a'],
        ['Alex: Pag-IBIG regular', 'pagibig', 45000, 0.065, 'a'], ['Sam: Pag-IBIG regular', 'pagibig', 25000, 0.065, 'b'],
        ['Alex: credit card', 'debt', 25000, 0.36, 'a']
      ], acc);
      s.current = Object.assign(s.current, { investMonthly: 8000 });
      s.snapshots = s.snapshots.map((x, i) => Object.assign({}, x, { netWorth: x.netWorth + 210000 + i * 9000, assets: x.assets + 210000 + i * 9000, spending: { essential: 66500 + (i % 2) * 900, lifestyle: 15200 + (i % 3) * 800, flexible: 10100 - (i % 2) * 600 } }));
    }
    s.transactions = sampleTransactions(s);
    s.deletedTx = [];
    s.goals = sampleGoals(j);
    s.goalTx = [];
    return s;
  }

  // Example goals, dated relative to today so they always look current.
  function sampleGoals(j) {
    const now = FP.localParts ? FP.localParts().date : new Date().toISOString().slice(0, 10);
    const at = n => (FP.addMonths ? FP.addMonths(now, n) : null);
    const sets = {
      SG: [['Japan trip', 6000, 2400, 8], ['Wedding', 30000, 9000, 20], ['HDB renovation', 40000, 5000, 36]],
      US: [['Hawaii trip', 5000, 1500, 9], ['Wedding', 25000, 6000, 18], ['House down payment', 60000, 8000, 48]],
      // shared goals, then one each: Alex's laptop, Sam's camera
      PH: [['Japan trip', 150000, 60000, 8], ['Wedding', 500000, 200000, 24], ['New laptop', 60000, 15000, 10, 'a'], ['Camera', 45000, 10000, 8, 'b'], ['Condo down payment', 800000, 150000, 60]]
    };
    return (sets[j] || sets.SG).map(([name, target, startSaved, months, owner], i) => ({
      id: `exgoal${i}`, name, target, startSaved, date: at(months), owner: owner || 'joint', priority: i + 1,
      importance: /wedding|tuition|down payment|emergency/i.test(name) ? 'need' : /camera|gadget/i.test(name) ? 'nice' : 'want', createdAt: `${now}T00:00:00.000Z`
    }));
  }

  // A plausible month of spending so far, for the examples.
  function sampleTransactions(s) {
    if (!FP.localParts) return [];
    const today = FP.localParts().date;
    const day = +today.slice(8, 10);
    const month = today.slice(0, 7);
    const out = [];
    const rand = FP.mulberry32 ? FP.mulberry32(11) : Math.random;
    for (const e of s.expenses) {
      const monthly = +e.monthly || 0;
      if (!monthly) continue;
      const fixed = /rent|loan|mortgage|insurance|allowance|support|subscription|premium|council|gym|pilates|dance|club|hmo|utilit|electric|phone|internet/i.test(e.name);
      const by = e.owner === 'b' ? 'b' : e.owner === 'a' ? 'a' : (rand() < 0.5 ? 'a' : 'b');
      if (fixed) {
        if (day >= 2) out.push({ date: `${month}-02`, amount: monthly, expenseId: e.id, by, note: e.name, source: 'quick' });
        continue;
      }
      // spread variable spending, running a little hot on flexible items
      const share = (day / FP.daysInMonth(month)) * (e.type === 'flexible' ? 1.05 : 0.92);
      const n = Math.max(1, Math.round(share * 6));
      for (let i = 0; i < n; i++) {
        const d = Math.max(1, Math.min(day, Math.round(((i + 0.5) / n) * day)));
        out.push({ date: `${month}-${String(d).padStart(2, '0')}`, amount: Math.round((monthly * share / n) * (0.8 + rand() * 0.4) * 100) / 100, expenseId: e.id, by, note: e.name.replace(/^(Alex|Sam):\s*/, ''), source: 'quick' });
      }
    }
    return out.map((t, i) => Object.assign({ id: `ex${i}`, createdAt: `${t.date}T12:00:00.000Z` }, t));
  }

  function blank(j = 'PH') {
    const s = j === 'US' ? exampleUS() : j === 'PH' ? examplePH() : exampleSG();
    s.isExample = false;
    // Nothing from the example may leak into a fresh copy's pay (e.g. its ₱2,000 allowance).
    s.income = Object.assign(s.income, { salary: 0, bonus: 0, otherIncome: 0, nonTaxableMonthly: 0, otherReliefs: 0, taxRebate: 0, freelanceGross: 0, freelanceExpenses: 0 });
    s.expenses = [];
    s.accounts = [];
    s.snapshots = [];
    s.transactions = [];
    s.deletedTx = [];
    s.goals = [];
    s.goalTx = [];
    withHousehold(s, j);
    s.current = { srs: 0, cpfTopUp: 0, k401: 0, tradIra: 0, rothIra: 0, hsa: 0, pera: 0, investMonthly: 0, extraDebtMonthly: 0 };
    return s;
  }

  function withHousehold(s, j) {
    if (!s.household) s.household = { couple: false, names: ['You', 'Partner'], split: 'leftover' };
    if (!s.partner) s.partner = partnerDefaults(j);
    return s;
  }

  // Fill in any fields missing from older or hand-edited saves.
  function normalize(raw) {
    // Philippines-only app: older saves from other countries are moved to PH rules.
    const j = 'PH';
    const base = blank(j);
    const s = Object.assign({}, base, raw || {});
    withHousehold(base, j);
    for (const k of ['profile', 'income', 'current', 'settings', 'household', 'partner']) s[k] = Object.assign({}, base[k], (raw || {})[k] || {});
    if (!Array.isArray(s.household.names) || s.household.names.length !== 2) s.household.names = ['You', 'Partner'];
    s.profile.jurisdiction = 'PH';
    if (!FP.RULES.PH.memberTypes[s.profile.residency]) s.profile.residency = 'employed';
    if (!FP.RULES.PH.memberTypes[s.partner.residency]) s.partner.residency = 'employed';
    for (const k of ['expenses', 'accounts', 'snapshots', 'transactions', 'deletedTx', 'goals', 'goalTx', 'payslips', 'statements']) s[k] = Array.isArray(s[k]) ? s[k] : [];
    s.expenses.forEach(e => { if (!e.id) e.id = id(); if (!e.owner) e.owner = 'joint'; });
    s.accounts.forEach(a => { if (!a.id) a.id = id(); if (!a.owner) a.owner = 'joint'; });
    // Investments: what you watch and what you own
    const inv = s.investments && typeof s.investments === 'object' ? s.investments : {};
    s.investments = {
      watchlist: Array.isArray(inv.watchlist) ? inv.watchlist.filter(x => typeof x === 'string').slice(0, 40) : ['PSEI', 'BDO', 'ALI', 'VOO'],
      holdings: Array.isArray(inv.holdings) ? inv.holdings.filter(h => h && h.symbol) : []
    };
    s.goals.forEach(g => { if (!['need', 'want', 'nice'].includes(g.importance)) g.importance = 'want'; });
    return s;
  }

  const KEY = 'surplus-planner-v1';
  function load() {
    try {
      const raw = globalThis.localStorage && globalThis.localStorage.getItem(KEY);
      if (raw) return normalize(JSON.parse(raw));
    } catch (e) { /* storage blocked or corrupt: fall back to example */ }
    return coupleFor('PH');
  }
  function save(state, opts = {}) {
    if (!opts.quiet) state.updatedAt = new Date().toISOString();
    let ok = false;
    try { globalThis.localStorage && globalThis.localStorage.setItem(KEY, JSON.stringify(state)); ok = true; } catch (e) { ok = false; }
    if (!opts.quiet && typeof FP.onSaved === 'function') FP.onSaved(state);
    return ok;
  }


  Object.assign(FP, { exampleSG, exampleUS, examplePH, coupleFor, partnerDefaults, withHousehold, blank, normalize, load, save, newId: id });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
