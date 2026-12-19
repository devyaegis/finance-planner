/* Calculators: tax and take-home for any pay, the 13th month (prorated), the income a house needs, Pag-IBIG MP2
 * and loans. Shared by the web app's Tools page and the bot's engine (and through it Jarvis), so every place gives
 * the same answer. Pure functions over Surplus' own rules (FP.computePH, FP.phPayslip, FP.RULES.PH): they return
 * numbers, never text, and change nothing. Philippine rules only. */
(function (FP) {
  'use strict';
  const C = FP.calc = {};

  // Rates checked December 2026. They change: each can be overridden, and the pages say so.
  C.RATES = {
    mp2: { rate: 7.12, note: 'MP2 dividend for 2025 (declared Feb 2026; 2024 was 7.10%). Not guaranteed: declared each year after it ends.' },
    sss: { rate: 8, months: 24, fee: 1, label: 'SSS salary loan', note: '8% a year on the diminishing balance, 1% service fee taken from the proceeds, 24 monthly payments (SSS cut it from 10% in 2025; renewals after a penalty condonation are 10%).' },
    mpl: { rate: 10.5, months: 24, fee: 0, label: 'Pag-IBIG multi-purpose loan', note: '10.5% a year, 12, 24 or 36 months, up to 80-90% of your total Pag-IBIG savings (check Virtual Pag-IBIG for your exact limit).' },
    housing: { months: 360, fee: 0, label: 'Pag-IBIG housing loan', note: 'Promo rates for applications until Dec 31, 2026: 4.5% up to ₱2.5M, 5.75% above, fixed 3 years, then repriced; socialized housing 3%. Payments are usually capped around 35% of gross pay.' },
    bank: { months: 60, fee: 0, label: 'Bank or car loan', note: 'Use the rate the bank quotes. Car loans often quote an add-on rate: tick it, and the equivalent diminishing-balance rate is shown.' }
  };
  C.amort = (P, ratePct, n) => { const r = ratePct / 100 / 12; return r ? P * r / (1 - Math.pow(1 + r, -n)) : P / n; };
  const today = () => FP.localParts(new Date()).date;
  const fail = msg => { throw new Error(msg); };

  /* ---------- people ---------- */
  // [{ i, name, person }] with each person's pay as Surplus has it (yearly fields).
  C.people = function (s) {
    const p = FP.buildPlan(s).person;
    const names = (s.household && s.household.names) || ['You', 'Partner'];
    const couple = !!(s.household && s.household.couple);
    return [{ i: 0, name: names[0], person: p }].concat(couple ? [{ i: 1, name: names[1], person: FP.partnerPerson(p) }] : []);
  };
  // Surplus keeps one "13th month and bonuses" figure: a 13th month of one month's basic, the rest other bonuses.
  C.payFromSurplus = function (base) {
    const m = (+base.salary || 0) / 12, b = +base.bonus || 0;
    const thirteenth = b >= m - 1 ? m : b;
    return { thirteenth, bonus: Math.max(0, b - thirteenth) };
  };

  /* ---------- tax and take-home ---------- */
  // One person's month and year. p uses Surplus' fields (salary, bonus and otherIncome a year).
  C.taxFigures = function (p) {
    const full = FP.computePH(p), noBonus = FP.computePH(Object.assign({}, p, { bonus: 0 }));
    const slip = FP.phPayslip(Object.assign({}, p, { bonus: 0 }));   // the regular payslip: bonus tax isn't spread over it
    const k = full.contributionsMonthly;
    const basic = (+p.salary || 0) / 12, allowance = +p.nonTaxableMonthly || 0, taxableAllowance = (+p.otherIncome || 0) / 12;
    const withholding = noBonus.compTax / 12;
    const bonusTax = Math.max(0, full.compTax - noBonus.compTax);
    const freelance = (+p.freelanceGross || 0) / 12;
    const freelanceTax = slip.freelance ? slip.freelance.setAsideMonthly : 0;
    const yearTake = full.gross - full.mandatoryContrib - full.totalTax;
    const employee = ['employed', 'kasambahay'].includes(full.memberType);
    return {
      full, noBonus, slip, k, basic, allowance, taxableAllowance, withholding, bonusTax, freelance, freelanceTax, yearTake, employee,
      net: basic + allowance + taxableAllowance - k.totalEe - withholding, bonus: +p.bonus || 0,
      exemptBonus: employee ? Math.min(+p.bonus || 0, FP.RULES.PH.bonusExempt) : 0
    };
  };

  /**
   * Tax and take-home for any pay. o: { who (0, 1 or null for someone not in Surplus), salary (a month),
   * allowance, taxableAllowance, freelance (a month), thirteenth, bonus (a year), type, minimumWage }.
   * With who, that person's Surplus pay is the start and only the figures given change (a new salary
   * brings a 13th month equal to it).
   */
  C.tax = function (s, o = {}) {
    const R = FP.RULES.PH;
    const who = o.who != null && o.who !== '' ? C.people(s)[+o.who] : null;
    if (o.who != null && o.who !== '' && !who) fail('No such person in Surplus.');
    const base = who ? who.person : {};
    const given = k => o[k] != null && o[k] !== '' && isFinite(+o[k]);
    const salaryM = given('salary') ? +o.salary : (+base.salary || 0) / 12;
    if (!(salaryM > 0) && !(+o.freelance > 0)) fail('Give a monthly basic salary.');
    const old = C.payFromSurplus(base);
    const thirteenth = given('thirteenth') ? +o.thirteenth : who && !given('salary') ? old.thirteenth : salaryM;
    const bonus = given('bonus') ? +o.bonus : who ? old.bonus : 0;
    const type = o.type || base.residency || 'employed';
    if (!R.memberTypes[type]) fail('Unknown work type.');
    const p = {
      residency: type, salary: salaryM * 12,
      nonTaxableMonthly: given('allowance') ? +o.allowance : (+base.nonTaxableMonthly || 0),
      otherIncome: (given('taxableAllowance') ? +o.taxableAllowance : (+base.otherIncome || 0) / 12) * 12,
      bonus: thirteenth + bonus,
      freelanceGross: (given('freelance') ? +o.freelance : (+base.freelanceGross || 0) / 12) * 12,
      freelanceExpenses: +base.freelanceExpenses || 0, freelanceMethod: base.freelanceMethod || 'auto',
      minimumWage: o.minimumWage != null ? !!o.minimumWage : !!base.minimumWage
    };
    return { who, p, thirteenth, bonus, F: C.taxFigures(p) };
  };

  // Everyone's pay in Surplus as it is, with the what-if column next to its person.
  C.taxCompare = function (s, r) {
    const cols = C.people(s).map(x => ({ head: `${x.name} now`, i: x.i, F: C.taxFigures(Object.assign({ residency: 'employed' }, x.person)) }));
    const what = { head: r.who ? `${r.who.name} what-if` : 'What-if', i: r.who ? r.who.i : null, F: r.F, what: true };
    cols.splice(r.who ? r.who.i + 1 : cols.length, 0, what);
    return cols;
  };

  /* ---------- 13th month ---------- */
  /**
   * PD 851: total basic salary earned in the calendar year ÷ 12. A month partly worked counts its workdays;
   * a raise mid-month splits the month; unpaid days come off at the daily rate of the latest basic.
   * o: { salary, year, start, end (YYYY-MM-DD), raises: [{ amount, from: YYYY-MM-DD }], unpaid, days (261|313) }
   */
  C.thirteenth = function (o) {
    const salary0 = +o.salary;
    if (!(salary0 > 0)) fail('Give the monthly basic salary.');
    const now = o.today || today();
    const start = o.start || null, end = o.end || null;
    const year = +(o.year || (start || end || now).slice(0, 4));
    if (!(year >= 2000 && year <= 2100)) fail('Give a year like 2027.');
    const from = start && start > `${year}-01-01` ? start : `${year}-01-01`;
    const to = end && end < `${year}-12-31` ? end : `${year}-12-31`;
    if (from > to) fail(`Nothing was worked in ${year}.`);
    const raises = (o.raises || []).filter(r => r && +r.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.from)).sort((x, y) => x.from.localeCompare(y.from));
    const rateOn = d => raises.filter(r => r.from <= d).reduce((v, r) => +r.amount, salary0);
    const six = +o.days === 313;
    const factor = six ? 313 : 261;
    const iso = dt => dt.toISOString().slice(0, 10);
    const isWorkday = d => { const g = new Date(`${d}T12:00:00Z`).getUTCDay(); return g !== 0 && (six || g !== 6); };
    const rows = [];
    let total = 0, sofar = 0;
    for (let mo = 1; mo <= 12; mo++) {
      const first = `${year}-${String(mo).padStart(2, '0')}-01`;
      const last = iso(new Date(Date.UTC(year, mo, 0, 12)));
      if (last < from || first > to) continue;
      const workdays = [];
      for (let dt = new Date(`${first}T12:00:00Z`); iso(dt) <= last; dt.setUTCDate(dt.getUTCDate() + 1)) if (isWorkday(iso(dt))) workdays.push(iso(dt));
      const inside = workdays.filter(d => d >= from && d <= to);
      const earned = inside.reduce((t, d) => t + rateOn(d) / workdays.length, 0);
      total += earned;
      if (last <= now) sofar += earned;
      rows.push({ month: first.slice(0, 7), rates: [...new Set(inside.map(rateOn))], worked: inside.length, days: workdays.length, earned });
    }
    const unpaid = Math.max(0, +o.unpaid || 0);
    const daily = rateOn(to) * 12 / factor;
    const unpaidAmt = unpaid * daily;
    const basicEarned = Math.max(0, total - unpaidAmt);
    const latest = Math.max(salary0, ...raises.map(r => +r.amount));
    return { year, from, to, rows, unpaid, daily, unpaidAmt, basicEarned, thirteenth: basicEarned / 12, latest, factor,
      sofar: year === +now.slice(0, 4) && to > now ? sofar / 12 : null, leaving: !!(end && end < `${year}-12-31`) };
  };
  // How much of a 13th month is tax-free next to other bonuses, and the tax on the rest (at the marginal rate).
  C.thirteenthTax = function (thirteenth, other, base) {
    const R = FP.RULES.PH;
    const room = Math.max(0, R.bonusExempt - (+other || 0));
    const taxed = Math.max(0, thirteenth - room);
    const marg = taxed > 0 ? (FP.computePH(Object.assign({ residency: 'employed' }, base, { bonus: 0, freelanceGross: 0 })).marginal || 0) : 0;
    return { exempt: thirteenth - taxed, taxed, marginal: marg, tax: taxed * marg, after: thirteenth - taxed * marg };
  };

  /* ---------- house ---------- */
  /**
   * Works backwards from a price and a year: the cash at purchase, the loan payment, the household income a bank
   * needs and the income to live comfortably with it, the monthly saving for the cash, and the gap from today.
   * o: { price, year, down 20, costs 6, rate 7, years 20, cap 35, growth 0, inflation 4, ret 5, save 20 }
   */
  C.house = function (s, o) {
    const price0 = +o.price;
    if (!(price0 > 0)) fail('Give the house price.');
    const v = (k, d) => (o[k] == null || o[k] === '' ? d : +o[k]);
    const downPct = v('down', 20), costsPct = v('costs', 6), rate = v('rate', 7), years = v('years', 20), cap = v('cap', 35);
    const growth = v('growth', 0), infl = v('inflation', 4), ret = v('ret', 5), saveRate = v('save', 20);
    const thisYear = +today().slice(0, 4);
    const year = +o.year;
    if (!(year > thisYear && year <= thisYear + 40)) fail(`Pick a year after ${thisYear}.`);
    const n = year - thisYear;
    const plan = FP.buildPlan(s);
    const people = C.people(s).map(x => x.person);
    const grossNow = plan.taxBase.gross / 12, takeNow = plan.taxBase.takeHome / 12;
    const costsNow = plan.spend.kept / 12, costsThen = costsNow * Math.pow(1 + infl / 100, n);
    const SCALE = ['salary', 'bonus', 'otherIncome', 'nonTaxableMonthly', 'freelanceGross'];
    const atScale = f => people.reduce((acc, p) => {
      const q = Object.assign({ residency: 'employed' }, p);
      for (const k of SCALE) q[k] = (+p[k] || 0) * f;
      const t = FP.computePH(q);
      return { gross: acc.gross + t.gross / 12, take: acc.take + (t.gross - t.mandatoryContrib - t.totalTax) / 12 };
    }, { gross: 0, take: 0 });
    const grossFor = take => {
      if (!(grossNow > 0)) return take * 1.3;
      let lo = 0, hi = 1;
      while (atScale(hi).take < take && hi < 1e4) hi *= 2;
      for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (atScale(mid).take < take) lo = mid; else hi = mid; }
      return atScale(hi).gross;
    };
    const scenario = (mult, dp, yr) => {
      const price = price0 * Math.pow(1 + growth / 100, n) * mult;
      const cash = price * (dp + costsPct) / 100, loan = price * (1 - dp / 100);
      const pay = C.amort(loan, rate, yr * 12);
      const grossBank = pay / (cap / 100);
      const takeComfort = (costsThen + pay) / (1 - saveRate / 100);
      const grossComfort = grossFor(takeComfort);
      return { price, cash, loan, pay, grossBank, takeComfort, grossComfort, need: Math.max(grossBank, grossComfort) };
    };
    const main = scenario(1, downPct, years);
    const have = Math.max(0, (plan.balances.cash || 0) + (plan.balances.taxable || 0) - (plan.efTarget || 0));
    const i = ret / 100 / 12, months = n * 12;
    const haveThen = have * Math.pow(1 + i, months);
    const short = Math.max(0, main.cash - haveThen);
    const monthly = short ? (i ? short * i / (Math.pow(1 + i, months) - 1) : short / months) : 0;
    const levers = [['As above', 1, downPct, years], [`House at 75%`, 0.75, downPct, years], ['House at half', 0.5, downPct, years],
      [`${downPct + 10}% down`, 1, downPct + 10, years], [`${Math.min(30, years + 5)}-year loan`, 1, downPct, Math.min(30, years + 5)]]
      .map(([label, mult, dp, yr]) => Object.assign({ label }, scenario(mult, dp, yr)));
    return Object.assign({ year, n, downPct, costsPct, rate, years, cap, growth, infl, ret, saveRate, price0, grossNow, takeNow, costsNow, costsThen,
      have, haveThen, short, monthly, leftNow: plan.surplus / 12, times: grossNow > 0 ? main.need / grossNow : null,
      growthNeeded: grossNow > 0 ? Math.pow(main.need / grossNow, 1 / n) - 1 : null, levers }, main);
  };

  /* ---------- MP2 and loans ---------- */
  // Contributions at the start of each month; dividends on the year's average balance, compounded or paid out.
  C.mp2 = function (o) {
    const monthly = +o.monthly || 0, lump = +o.lump || 0;
    if (!monthly && !lump) fail('Give a monthly amount and/or a lump sum.');
    if (monthly && monthly < 500) fail('MP2 needs at least ₱500 a month.');
    const years = Math.max(1, Math.min(20, +o.years || 5));
    const rate = o.rate != null && o.rate !== '' ? +o.rate : C.RATES.mp2.rate;
    const payout = o.payout === 'yearly' ? 'yearly' : 'compounded';
    let bal = lump, put = lump, paid = 0;
    const rows = [];
    for (let y = 1; y <= years; y++) {
      let sumBal = 0, putY = y === 1 ? lump : 0;
      for (let k = 0; k < 12; k++) { bal += monthly; putY += monthly; sumBal += bal; }
      put += 12 * monthly;
      const div = Math.round(rate / 100 * sumBal / 12 * 100) / 100;
      if (payout === 'compounded') bal += div; else paid += div;
      rows.push({ y, putY, div, bal });
    }
    return { monthly, lump, years, rate, payout, rows, put, earned: rows.reduce((t, r) => t + r.div, 0), bal, paid };
  };

  C.loan = function (s, o) {
    const kind = C.RATES[o.kind] && o.kind !== 'mp2' ? o.kind : 'bank';
    const d = C.RATES[kind];
    const P = +o.amount;
    if (!(P > 0)) fail('Give the loan amount.');
    const months = +o.months || (+o.years ? +o.years * 12 : d.months);
    let rate = o.rate != null && o.rate !== '' ? +o.rate : null;
    if (rate == null) rate = kind === 'housing' ? (P <= 2500000 ? 4.5 : 5.75) : d.rate;
    if (rate == null) fail('Give the bank\'s interest rate.');
    if (kind === 'mpl' && ![12, 24, 36].includes(months)) fail('Pag-IBIG multi-purpose loans are 12, 24 or 36 months.');
    if (kind === 'housing' && months > 360) fail('Pag-IBIG housing loans go up to 30 years.');
    const addon = !!o.addon;
    const pay = addon ? (P + P * rate / 100 * months / 12) / months : C.amort(P, rate, months);
    const fee = P * (d.fee || 0) / 100;
    let bal = P;
    const years = [];
    for (let k = 0; k < months; k++) {
      const int = addon ? P * rate / 100 / 12 : bal * rate / 100 / 12;
      const prin = pay - int;
      bal = Math.max(0, bal - prin);
      const y = Math.floor(k / 12);
      years[y] = years[y] || { y: y + 1, int: 0, prin: 0, bal: 0 };
      years[y].int += int; years[y].prin += prin; years[y].bal = bal;
    }
    let equiv = null;
    if (addon) { let lo = 0, hi = 60; for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (C.amort(P, mid, months) < pay) lo = mid; else hi = mid; } equiv = lo; }
    // the household's regular monthly take-home (payslips, freelance after its tax, other income)
    const takes = C.people(s).map(x => {
      const p = x.person;
      if (!(+p.salary > 0)) return { name: x.name, regular: FP.computePH(Object.assign({ residency: 'employed' }, p)).takeHome / 12 };
      const slip = FP.phPayslip(p);
      const fl = slip.freelance ? slip.freelance.monthly - slip.freelance.setAsideMonthly : 0;
      return { name: x.name, regular: slip.net + fl + Math.max(0, +p.otherIncome || 0) / 12 };
    });
    return { kind, label: d.label, note: d.note, P, months, rate, addon, pay, fee, total: pay * months, years, equiv, takes,
      takeHome: takes.reduce((t, x) => t + x.regular, 0) };
  };
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));
