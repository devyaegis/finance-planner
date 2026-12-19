/*
 * Tax engines. Pure functions: (person, contributions) -> tax breakdown.
 *
 * person: { jurisdiction, age, residency, filingStatus, stateTaxRate,
 *           hsaEligible, hsaFamily, hasWorkplacePlan,
 *           salary, bonus, otherIncome, otherReliefs, taxRebate,
 *           matchRate, matchLimitPct }
 * contribs (annual): SG { srs, cpfTopUp }  US { k401, tradIra, rothIra, hsa }
 */
(function (FP) {
  'use strict';

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, Number(x) || 0));

  function bracketTax(income, brackets) {
    let tax = 0;
    let prev = 0;
    for (const [upTo, rate] of brackets) {
      if (income <= prev) break;
      tax += (Math.min(income, upTo) - prev) * rate;
      prev = upTo;
    }
    return tax;
  }

  function marginalRate(income, brackets) {
    for (const [upTo, rate] of brackets) if (income < upTo) return rate;
    return brackets[brackets.length - 1][1];
  }

  // 1 below the range, 0 above it, linear in between
  function phaseIn(value, [lo, hi]) {
    if (value <= lo) return 1;
    if (value >= hi) return 0;
    return 1 - (value - lo) / (hi - lo);
  }

  /* ---------------- Singapore ---------------- */

  function cpfBand(age) {
    return FP.RULES.SG.cpf.bands.find(b => age <= b.maxAge) || FP.RULES.SG.cpf.bands.at(-1);
  }

  function earnedIncomeRelief(age) {
    let amt = 0;
    for (const [minAge, v] of FP.RULES.SG.earnedIncomeRelief) if (age >= minAge) amt = v;
    return amt;
  }

  function computeSG(p, c = {}) {
    const R = FP.RULES.SG;
    const local = p.residency !== 'foreigner';
    const salary = Math.max(0, +p.salary || 0);
    const bonus = Math.max(0, +p.bonus || 0);
    const other = Math.max(0, +p.otherIncome || 0);
    const gross = salary + bonus + other;

    const owSubject = Math.min(salary, R.cpf.owCeilingMonthly * 12);
    const awSubject = Math.min(bonus, Math.max(0, R.cpf.annualCeiling - owSubject));
    const cpfWage = local ? owSubject + awSubject : 0;
    const band = cpfBand(p.age);
    const cpfEmployee = cpfWage * band.employee;
    const cpfEmployer = cpfWage * band.employer;

    const srsCap = local ? R.srsCap.local : R.srsCap.foreigner;
    const topUpCap = local ? R.cpfTopUpReliefCap : 0;
    const srs = clamp(c.srs, 0, srsCap);
    const cpfTopUp = clamp(c.cpfTopUp, 0, topUpCap);

    const reliefItems = {
      earnedIncome: earnedIncomeRelief(p.age),
      cpf: cpfEmployee,
      srs,
      cpfTopUp,
      other: Math.max(0, +p.otherReliefs || 0)
    };
    const reliefsRaw = Object.values(reliefItems).reduce((a, b) => a + b, 0);
    const reliefs = Math.min(reliefsRaw, R.reliefCap);
    const chargeable = Math.max(0, gross - reliefs);
    const incomeTax = Math.max(0, bracketTax(chargeable, R.brackets) - (+p.taxRebate || 0));

    return {
      jurisdiction: 'SG',
      gross,
      wages: salary + bonus,
      cpfWage,
      cpfEmployee,
      cpfEmployer,
      cpfAlloc: { oa: cpfWage * band.oa, sa: cpfWage * band.sa, ma: cpfWage * band.ma },
      reliefItems,
      reliefs,
      reliefCapHit: reliefsRaw > R.reliefCap,
      chargeable,
      incomeTax,
      totalTax: incomeTax,
      mandatorySavings: cpfEmployee,
      marginal: reliefsRaw >= R.reliefCap ? 0 : marginalRate(chargeable, R.brackets),
      statutoryMarginal: marginalRate(chargeable, R.brackets),
      effective: gross ? incomeTax / gross : 0,
      caps: { srs: srsCap, cpfTopUp: topUpCap },
      contribs: { srs, cpfTopUp },
      employerMatch: 0,
      voluntaryTotal: srs + cpfTopUp,
      takeHome: gross - cpfEmployee - incomeTax
    };
  }

  /* ---------------- United States ---------------- */

  function usCaps(p) {
    const R = FP.RULES.US;
    const age = +p.age || 0;
    let k401 = R.k401.limit;
    if (age >= 60 && age <= 63) k401 += R.k401.catchUp60to63;
    else if (age >= 50) k401 += R.k401.catchUp50;
    const ira = R.ira.limit + (age >= 50 ? R.ira.catchUp50 : 0);
    const hsa = p.hsaEligible ? (p.hsaFamily ? R.hsa.family : R.hsa.self) + (age >= 55 ? R.hsa.catchUp55 : 0) : 0;
    return { k401, ira, hsa };
  }

  function computeUS(p, c = {}) {
    const R = FP.RULES.US;
    const fs = p.filingStatus === 'mfj' ? 'mfj' : 'single';
    const salary = Math.max(0, +p.salary || 0);
    const bonus = Math.max(0, +p.bonus || 0);
    const other = Math.max(0, +p.otherIncome || 0);
    const wages = salary + bonus;
    const gross = wages + other;
    const caps = usCaps(p);

    const k401 = clamp(c.k401, 0, Math.min(caps.k401, wages));
    const tradIra = clamp(c.tradIra, 0, caps.ira);
    const hsa = clamp(c.hsa, 0, caps.hsa);
    const magi = gross - k401 - hsa;
    const rothEligibleFrac = phaseIn(magi, R.rothPhaseout[fs]);
    const rothIra = clamp(c.rothIra, 0, Math.max(0, caps.ira - tradIra) * rothEligibleFrac);

    const covered = p.hasWorkplacePlan !== false;
    const iraDeductibleFrac = covered ? phaseIn(magi, R.iraDeductPhaseout[fs]) : 1;
    const iraDeduction = tradIra * iraDeductibleFrac;

    const agi = Math.max(0, gross - k401 - hsa - iraDeduction);
    const taxable = Math.max(0, agi - R.standardDeduction[fs]);
    const fed = bracketTax(taxable, R.brackets[fs]);
    const stateRate = Math.max(0, +p.stateTaxRate || 0);
    const state = agi * stateRate;

    const ss = Math.min(wages, R.fica.ssWageBase) * R.fica.ssRate;
    const medicare = wages * R.fica.medicareRate +
      Math.max(0, wages - R.fica.addlMedicareThreshold[fs]) * R.fica.addlMedicareRate;
    const fica = ss + medicare;

    const matchRate = Math.max(0, +p.matchRate || 0);
    const matchLimitPct = Math.max(0, +p.matchLimitPct || 0);
    const employerMatch = Math.min(k401, wages * matchLimitPct) * matchRate;

    const incomeTax = fed + state;
    const totalTax = incomeTax + fica;
    const fedMarginal = marginalRate(taxable, R.brackets[fs]);

    return {
      jurisdiction: 'US',
      gross,
      wages,
      agi,
      taxable,
      standardDeduction: R.standardDeduction[fs],
      fed,
      state,
      fica,
      ss,
      medicare,
      incomeTax,
      totalTax,
      mandatorySavings: 0,
      marginal: fedMarginal + stateRate,
      fedMarginal,
      effective: gross ? totalTax / gross : 0,
      caps,
      contribs: { k401, tradIra, rothIra, hsa },
      iraDeductibleFrac,
      rothEligibleFrac,
      employerMatch,
      voluntaryTotal: k401 + tradIra + rothIra + hsa,
      takeHome: gross - totalTax
    };
  }

  /* ---------------- Philippines ---------------- */

  // Member type, accepting the older 'local' value.
  function phType(p) {
    const t = p.residency;
    return t === 'local' || !t ? 'employed' : t;
  }

  const c2 = x => Math.round(x * 100) / 100;

  // SSS Monthly Salary Credit from the contribution table: brackets ₱500 wide,
  // centred on each credit ("5,250 - 5,749.99" -> 5,500), "below 5,250" -> 5,000, "34,750 - over" -> 35,000.
  function sssMsc(monthly, min = FP.RULES.PH.sss.mscMin) {
    const R = FP.RULES.PH.sss;
    if (!(monthly > 0)) return 0;
    if (monthly < min + R.mscStep / 2) return min;
    if (monthly >= R.mscMax - R.mscStep / 2) return R.mscMax;
    return Math.floor((monthly + R.mscStep / 2) / R.mscStep) * R.mscStep;
  }

  /**
   * Monthly SSS, PhilHealth and Pag-IBIG for one person, per the reference tables.
   * Returns employee (what you pay), employer, and the SSS regular/MPF/EC split.
   */
  function phContributions(monthly, type = 'employed') {
    const R = FP.RULES.PH;
    const out = { type, monthly, msc: 0, sss: { ee: 0, er: 0, ec: 0, regularEe: 0, mpfEe: 0 }, philhealth: { ee: 0, er: 0 }, pagibig: { ee: 0, er: 0 } };
    if (!(monthly > 0)) return out;

    // SSS
    const minMsc = type === 'ofw' ? R.sss.ofwMscMin : type === 'kasambahay' ? R.sss.kasambahayMscMin : R.sss.mscMin;
    const msc = out.msc = sssMsc(monthly, minMsc);
    const regular = Math.min(msc, R.sss.regularMscCap);
    const mpf = Math.max(0, msc - R.sss.regularMscCap);
    const ec = msc >= R.sss.ec.threshold ? R.sss.ec.high : R.sss.ec.low;
    const eeShare = msc * R.sss.employee, erShare = msc * R.sss.employer;
    if (type === 'employed' || (type === 'kasambahay' && monthly >= R.sss.kasambahayExemptBelow)) {
      Object.assign(out.sss, { ee: eeShare, er: erShare + ec, ec, regularEe: regular * R.sss.employee, mpfEe: mpf * R.sss.employee });
    } else if (type === 'kasambahay') {
      Object.assign(out.sss, { ee: 0, er: eeShare + erShare + ec, ec });           // employer pays it all
    } else if (type === 'self') {
      Object.assign(out.sss, { ee: eeShare + erShare + ec, er: 0, ec, regularEe: regular * 0.15, mpfEe: mpf * 0.15 });
    } else {                                                                        // voluntary, OFW: no EC
      Object.assign(out.sss, { ee: eeShare + erShare, er: 0, ec: 0, regularEe: regular * 0.15, mpfEe: mpf * 0.15 });
    }

    // PhilHealth: 5% of basic salary between the floor and ceiling
    const phBase = Math.min(R.philhealth.ceiling, Math.max(R.philhealth.floor, monthly));
    const phTotal = c2(phBase * R.philhealth.rate);
    if (type === 'ofw') out.philhealth = { ee: R.philhealth.ofwAnnual / 12, er: 0 };
    else if (type === 'self' || type === 'voluntary') out.philhealth = { ee: phTotal, er: 0 };
    else if (type === 'kasambahay' && monthly < R.philhealth.kasambahayExemptBelow) out.philhealth = { ee: 0, er: phTotal };
    else out.philhealth = { ee: c2(phTotal / 2), er: c2(phTotal / 2) };

    // Pag-IBIG: 1% (employee, ₱1,500 and below) or 2%, on up to ₱10,000
    const pagBase = Math.min(R.pagibig.fundSalaryCap, monthly);
    const pagEe = c2(pagBase * (monthly <= R.pagibig.lowThreshold ? R.pagibig.employeeLow : R.pagibig.employee));
    const pagEr = c2(pagBase * R.pagibig.employer);
    out.pagibig = (type === 'self' || type === 'voluntary' || type === 'ofw') ? { ee: c2(pagEe + pagEr), er: 0 } : { ee: pagEe, er: pagEr };

    out.totalEe = c2(out.sss.ee + out.philhealth.ee + out.pagibig.ee);
    out.totalEr = c2(out.sss.er + out.philhealth.er + out.pagibig.er);
    return out;
  }

  function computePH(p, c = {}) {
    const R = FP.RULES.PH;
    const type = phType(p);
    const ofw = type === 'ofw';
    const salary = Math.max(0, +p.salary || 0);                 // basic pay, annual
    const bonus = Math.max(0, +p.bonus || 0);                   // 13th month and other benefits
    const other = Math.max(0, +p.otherIncome || 0);             // other taxable income, annual
    const deMinimis = Math.max(0, +p.nonTaxableMonthly || 0) * 12;   // non-taxable allowances
    const gross = salary + bonus + other + deMinimis;
    const monthly = salary / 12;

    const k = phContributions(monthly, type);
    const sssEmployee = k.sss.ee * 12, sssEmployer = k.sss.er * 12;
    const philhealth = k.philhealth.ee * 12, philhealthEmployer = k.philhealth.er * 12;
    const pagibigEmployee = k.pagibig.ee * 12, pagibigEmployer = k.pagibig.er * 12;
    const mandatory = sssEmployee + philhealth + pagibigEmployee;

    // Taxable compensation: basic pay less your contributions, plus 13th month and
    // benefits above ₱90,000 (employees). OFW foreign income and minimum-wage pay are exempt.
    const employee = type === 'employed' || type === 'kasambahay';
    const exemptBonus = employee ? Math.min(bonus, R.bonusExempt) : 0;
    let taxableComp = employee ? Math.max(0, salary - mandatory) + (bonus - exemptBonus) : 0;
    if (ofw) taxableComp = 0;
    if (p.minimumWage && employee) taxableComp = Math.max(0, bonus - exemptBonus);
    const compTax = bracketTax(taxableComp + other, R.brackets);   // what the employer withholds on

    // Business / freelance income. A self-employed member's main income is business income too.
    const freelance = Math.max(0, +p.freelanceGross || 0);
    const bizGross = freelance + (type === 'self' ? salary + bonus : 0);
    const biz = businessTax(bizGross, Math.max(0, +p.freelanceExpenses || 0) + (type === 'self' ? mandatory : 0),
      taxableComp + other, employee && salary > 0, p.freelanceMethod);
    const taxable = biz.method === 'graduated' ? biz.taxableAll : taxableComp + other;
    const taxBefore = biz.gross ? biz.incomeTax : compTax;
    const percentageTax = biz.percentageTax;

    const peraCap = ofw ? R.pera.capOfw : R.pera.cap;
    const pera = clamp(c.pera, 0, peraCap);
    const peraCredit = Math.min(pera * R.pera.credit, taxBefore);
    const incomeTax = taxBefore - peraCredit;
    const marg = p.minimumWage && employee ? 0 : marginalRate(taxable, R.brackets);

    return {
      jurisdiction: 'PH',
      memberType: type,
      business: biz,
      compTax,
      percentageTax,
      gross: gross + freelance,
      wages: salary + bonus,
      monthly,
      contributionsMonthly: k,
      sssEmployee, sssEmployer, philhealth, philhealthEmployer, pagibigEmployee, pagibigEmployer,
      mandatoryContrib: mandatory,
      exemptBonus: ofw ? bonus : exemptBonus,
      deMinimis,
      taxable,
      taxBefore,
      peraCredit,
      incomeTax,
      totalTax: incomeTax + percentageTax,
      otherPayroll: philhealth,
      mandatorySavings: sssEmployee + pagibigEmployee,
      govSavingsFlow: pagibigEmployee + pagibigEmployer,
      marginal: marg,
      statutoryMarginal: marg,
      effective: gross ? incomeTax / gross : 0,
      caps: { pera: peraCap },
      contribs: { pera },
      employerMatch: 0,
      employerGov: sssEmployer + pagibigEmployer + philhealthEmployer,
      voluntaryTotal: pera,
      takeHome: gross + freelance - mandatory - incomeTax - percentageTax
    };
  }

  /**
   * Tax on freelance / business income, both ways, per the BIR rules:
   *  - 8%: 8% of gross (minus ₱250,000 only if there's no compensation income),
   *    replaces the 3% percentage tax; only for gross up to ₱3M.
   *  - graduated: compensation + (gross − the larger of 40% OSD or actual expenses)
   *    on one bracket table, plus 3% percentage tax on gross.
   * `method`: 'auto' picks the lower total (you still elect it on your first 1701Q), or 'eight' / 'graduated'.
   */
  function businessTax(gross, expenses, compTaxable, hasComp, method = 'auto') {
    const R = FP.RULES.PH;
    const B = R.business;
    const base = bracketTax(compTaxable, R.brackets);
    if (!(gross > 0)) return { gross: 0, method: null, incomeTax: base, percentageTax: 0, taxableAll: compTaxable, extra: 0 };
    const eligible8 = gross <= B.eightPctCap;
    const deduction = Math.max(gross * B.osd, Math.min(expenses, gross));
    const taxableAll = compTaxable + gross - deduction;
    const grad = { incomeTax: bracketTax(taxableAll, R.brackets), percentageTax: gross <= B.eightPctCap ? gross * B.percentageTax : 0 };
    grad.total = grad.incomeTax + grad.percentageTax;
    const eight = eligible8 ? { incomeTax: base + Math.max(0, gross - (hasComp ? 0 : B.pureExemption)) * B.eightPct, percentageTax: 0 } : null;
    if (eight) eight.total = eight.incomeTax;
    const pick = method === 'graduated' || !eight ? 'graduated' : method === 'eight' ? 'eight' : (eight.total <= grad.total ? 'eight' : 'graduated');
    const chosen = pick === 'eight' ? eight : grad;
    return {
      gross, expenses, deduction, deductionType: deduction > gross * B.osd ? 'itemized' : 'osd',
      hasComp, eligible8, method: pick, requested: method || 'auto',
      incomeTax: chosen.incomeTax, percentageTax: chosen.percentageTax, taxableAll,
      extra: chosen.total - base,                 // what the freelance income adds to the tax bill
      options: { eight: eight ? eight.total - base : null, graduated: grad.total - base },
      overVat: gross > B.eightPctCap
    };
  }

  /**
   * A month's payslip, the way the reference calculator shows it: annualise,
   * deduct contributions, tax the year, divide by 12. Semi-monthly is half.
   */
  function phPayslip(p) {
    const t = computePH(p, {});
    const k = t.contributionsMonthly;
    const basic = t.monthly;
    const allowances = Math.max(0, +p.nonTaxableMonthly || 0);
    const withholding = c2(t.compTax / 12);   // employers withhold on compensation only
    const net = c2(basic + allowances - k.totalEe - withholding);
    return {
      basic, allowances, sss: c2(k.sss.ee), philhealth: c2(k.philhealth.ee), pagibig: c2(k.pagibig.ee),
      contributions: k.totalEe, taxableMonthly: c2(Math.max(0, basic - k.totalEe)), withholding, net,
      employer: { sss: c2(k.sss.er), ec: k.sss.ec, philhealth: c2(k.philhealth.er), pagibig: c2(k.pagibig.er), total: k.totalEr },
      msc: k.msc, sssRegular: c2(k.sss.regularEe), sssMpf: c2(k.sss.mpfEe),
      annualTax: c2(t.compTax), type: t.memberType,
      freelance: t.business && t.business.gross ? {
        monthly: c2(t.business.gross / 12), method: t.business.method, taxYear: c2(t.business.extra),
        setAsideMonthly: c2(t.business.extra / 12), quarterly: c2(t.business.extra / 4), options: t.business.options,
        eligible8: t.business.eligible8, overVat: t.business.overVat
      } : null
    };
  }

  // SSS retirement pension (monthly, today's pesos), including the 13th-month pension
  function estimateSssPension(monthlySalary, creditedYears) {
    if (monthlySalary <= 0 || creditedYears < 10) return 0;
    const amsc = Math.min(FP.RULES.PH.sss.regularMscCap, Math.max(FP.RULES.PH.sss.mscMin, monthlySalary));
    const basic = Math.max(300 + 0.2 * amsc + 0.02 * amsc * Math.max(0, creditedYears - 10), 0.4 * amsc, creditedYears >= 20 ? 2400 : 1200);
    return basic * 13 / 12;
  }

  /* ---------------- Couples ---------------- */

  // Fields that belong to one person; everything else in the profile is shared.
  const PERSONAL = ['age', 'residency', 'salary', 'bonus', 'otherIncome', 'otherReliefs', 'taxRebate', 'nonTaxableMonthly', 'minimumWage', 'freelanceGross', 'freelanceExpenses', 'freelanceMethod',
    'matchRate', 'matchLimitPct', 'hsaEligible', 'hsaFamily', 'hasWorkplacePlan', 'pensionMonthly', 'pensionAge'];

  function partnerPerson(p) {
    const b = Object.assign({}, p, { couple: false, partner: null });
    for (const k of PERSONAL) if (p.partner && p.partner[k] !== undefined) b[k] = p.partner[k];
    return b;
  }

  function splitContribs(c = {}) {
    const a = {}, b = {};
    for (const [k, v] of Object.entries(c)) {
      if (k.endsWith('_b')) b[k.slice(0, -2)] = v; else a[k] = v;
    }
    return { a, b };
  }

  const SUM_FIELDS = ['gross', 'wages', 'cpfWage', 'cpfEmployee', 'cpfEmployer', 'incomeTax', 'totalTax',
    'mandatorySavings', 'employerMatch', 'employerGov', 'otherPayroll', 'govSavingsFlow', 'voluntaryTotal',
    'takeHome', 'sssEmployee', 'sssEmployer', 'philhealth', 'pagibigEmployee', 'pagibigEmployer',
    'mandatoryContrib', 'exemptBonus', 'taxable', 'taxBefore', 'peraCredit', 'chargeable', 'reliefs',
    'fed', 'state', 'fica', 'ss', 'medicare', 'agi'];

  // Combine per-person results into one household result with the same shape
  // as a single person's, plus `members`. Partner B's contribution keys get "_b".
  function mergeResults(j, members) {
    const out = { jurisdiction: j, couple: true, members };
    for (const f of SUM_FIELDS) {
      if (members.some(m => typeof m[f] === 'number')) out[f] = members.reduce((s, m) => s + (+m[f] || 0), 0);
    }
    out.contribs = {}; out.caps = {};
    members.forEach((m, i) => {
      const sfx = i ? '_b' : '';
      for (const [k, v] of Object.entries(m.contribs || {})) out.contribs[k + sfx] = v;
      for (const [k, v] of Object.entries(m.caps || {})) out.caps[k + sfx] = v;
    });
    if (members[0].cpfAlloc) {
      out.cpfAlloc = { oa: 0, sa: 0, ma: 0 };
      for (const m of members) for (const k of ['oa', 'sa', 'ma']) out.cpfAlloc[k] += m.cpfAlloc ? m.cpfAlloc[k] : 0;
    }
    const g = out.gross || 1;
    const wavg = f => members.reduce((s, m) => s + (+m[f] || 0) * (m.gross || 0), 0) / g;
    out.marginal = wavg('marginal');
    out.statutoryMarginal = members[0].statutoryMarginal !== undefined ? wavg('statutoryMarginal') : undefined;
    out.fedMarginal = members[0].fedMarginal !== undefined ? Math.max(...members.map(m => m.fedMarginal)) : undefined;
    out.effective = out.gross ? out.totalTax / out.gross : 0;
    out.reliefCapHit = members.some(m => m.reliefCapHit);
    out.monthly = members[0].monthly;
    out.iraDeductibleFrac = members[0].iraDeductibleFrac;
    out.rothEligibleFrac = members[0].rothEligibleFrac;
    return out;
  }

  // Married filing jointly: one return, but contribution limits and FICA stay per person.
  function computeUSJoint(pA, cA, pB, cB) {
    const R = FP.RULES.US;
    const fs = 'mfj';
    const people = [[pA, cA], [pB, cB]].map(([p, c], i) => {
      const salary = Math.max(0, +p.salary || 0);
      const bonus = Math.max(0, +p.bonus || 0);
      const other = Math.max(0, +p.otherIncome || 0);
      const wages = salary + bonus;
      const caps = usCaps(p);
      // Family HSA coverage is one limit for the household, held by partner A.
      if (pA.hsaFamily && pA.hsaEligible) caps.hsa = i === 0 ? usCaps(Object.assign({}, pA, { hsaFamily: true })).hsa : 0;
      const k401 = clamp(c.k401, 0, Math.min(caps.k401, wages));
      const hsa = clamp(c.hsa, 0, caps.hsa);
      const tradIra = clamp(c.tradIra, 0, caps.ira);
      const ss = Math.min(wages, R.fica.ssWageBase) * R.fica.ssRate;
      const employerMatch = Math.min(k401, wages * Math.max(0, +p.matchLimitPct || 0)) * Math.max(0, +p.matchRate || 0);
      return { p, c, salary, bonus, other, wages, gross: wages + other, caps, k401, hsa, tradIra, ss, employerMatch };
    });
    const gross = people.reduce((s, x) => s + x.gross, 0);
    const wagesTotal = people.reduce((s, x) => s + x.wages, 0);
    const magi = gross - people.reduce((s, x) => s + x.k401 + x.hsa, 0);
    const rothFrac = phaseIn(magi, R.rothPhaseout[fs]);
    const covered = pA.hasWorkplacePlan !== false || pB.hasWorkplacePlan !== false;
    const iraDedFrac = covered ? phaseIn(magi, R.iraDeductPhaseout[fs]) : 1;
    for (const x of people) x.rothIra = clamp(x.c.rothIra, 0, Math.max(0, x.caps.ira - x.tradIra) * rothFrac);
    const iraDeduction = people.reduce((s, x) => s + x.tradIra * iraDedFrac, 0);
    const agi = Math.max(0, magi - iraDeduction);
    const taxable = Math.max(0, agi - R.standardDeduction[fs]);
    const fed = bracketTax(taxable, R.brackets[fs]);
    const stateRate = Math.max(0, +pA.stateTaxRate || 0);
    const state = agi * stateRate;
    const addl = Math.max(0, wagesTotal - R.fica.addlMedicareThreshold[fs]) * R.fica.addlMedicareRate;
    const fedMarginal = marginalRate(taxable, R.brackets[fs]);
    const incomeTax = fed + state;

    const members = people.map(x => {
      const medicare = x.wages * R.fica.medicareRate + (wagesTotal ? addl * x.wages / wagesTotal : 0);
      const fica = x.ss + medicare;
      const shareTax = gross ? incomeTax * x.gross / gross : 0;  // income tax shown in proportion to income
      const contribs = { k401: x.k401, tradIra: x.tradIra, rothIra: x.rothIra, hsa: x.hsa };
      return {
        jurisdiction: 'US', gross: x.gross, wages: x.wages, fica, ss: x.ss, medicare,
        incomeTax: shareTax, totalTax: shareTax + fica, employerMatch: x.employerMatch,
        contribs, caps: x.caps, voluntaryTotal: x.k401 + x.tradIra + x.rothIra + x.hsa,
        fedMarginal, marginal: fedMarginal + stateRate, iraDeductibleFrac: iraDedFrac, rothEligibleFrac: rothFrac,
        mandatorySavings: 0, takeHome: x.gross - shareTax - fica, jointReturn: true
      };
    });
    const out = mergeResults('US', members);
    Object.assign(out, {
      agi, taxable, standardDeduction: R.standardDeduction[fs], fed, state, incomeTax,
      totalTax: incomeTax + members.reduce((s, m) => s + m.fica, 0),
      fedMarginal, marginal: fedMarginal + stateRate,
      iraDeductibleFrac: iraDedFrac, rothEligibleFrac: rothFrac, jointReturn: true
    });
    out.effective = gross ? out.totalTax / gross : 0;
    out.takeHome = gross - out.totalTax;
    return out;
  }

  function computeSingle(j, p, c) {
    return j === 'US' ? computeUS(p, c) : j === 'PH' ? computePH(p, c) : computeSG(p, c);
  }

  function computeTaxes(p, c) {
    const j = FP.jur(p);
    if (!p.couple || !p.partner) return computeSingle(j, p, c);
    const { a, b } = splitContribs(c);
    const pb = partnerPerson(p);
    if (j === 'US' && p.filingStatus === 'mfj') return computeUSJoint(p, a, pb, b);
    const pa = Object.assign({}, p, { couple: false, partner: null }, j === 'US' ? { filingStatus: 'single' } : {});
    if (j === 'US') pb.filingStatus = 'single';
    return mergeResults(j, [computeSingle(j, pa, a), computeSingle(j, pb, b)]);
  }

  /* ---------------- Retirement-phase taxes (today's dollars) ---------------- */

  // Tax owed on a withdrawal of `amount` from tax-deferred savings in a
  // retirement year where `otherOrdinary` is other ordinary income
  // (US: 85% of Social Security is a common simplification).
  function deferredWithdrawalTax(p, amount, otherOrdinary = 0, age = 70) {
    if (amount <= 0) return 0;
    if (p.jurisdiction === 'PH') return 0; // PERA withdrawals after 55 are tax-free
    if (p.jurisdiction === 'US') {
      const R = FP.RULES.US;
      const fs = p.filingStatus === 'mfj' ? 'mfj' : 'single';
      const base = Math.max(0, otherOrdinary - R.standardDeduction[fs]);
      const withW = Math.max(0, otherOrdinary + amount - R.standardDeduction[fs]);
      let tax = bracketTax(withW, R.brackets[fs]) - bracketTax(base, R.brackets[fs]);
      tax += amount * Math.max(0, +p.stateTaxRate || 0);
      if (age < R.deferredAccessAge) tax += amount * R.earlyPenalty;
      return tax;
    }
    // SG: SRS withdrawals from the statutory retirement age are 50% taxable.
    const R = FP.RULES.SG;
    const early = age < R.srsAccessAge;
    const taxablePart = early ? amount : amount * 0.5;
    const relief = earnedIncomeRelief(age);
    let tax = bracketTax(Math.max(0, taxablePart - relief), R.brackets);
    if (early) tax += amount * R.srsEarlyPenalty;
    return tax;
  }

  // Rough Social Security estimate (monthly, today's dollars) from salary.
  function estimateSocialSecurity(salary) {
    const R = FP.RULES.US;
    const aime = Math.min(salary, R.fica.ssWageBase) / 12;
    const [b1, b2] = R.ssBendPoints;
    return 0.9 * Math.min(aime, b1) + 0.32 * Math.max(0, Math.min(aime, b2) - b1) + 0.15 * Math.max(0, aime - b2);
  }

  Object.assign(FP, {
    bracketTax, marginalRate, phaseIn, cpfBand, earnedIncomeRelief,
    computeSG, computeUS, computePH, phContributions, phPayslip, businessTax, sssMsc, phType, computeUSJoint, estimateSssPension, computeTaxes, usCaps,
    partnerPerson, splitContribs, mergeResults, PERSONAL,
    deferredWithdrawalTax, estimateSocialSecurity, clamp
  });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
