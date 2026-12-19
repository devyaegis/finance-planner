/*
 * Tax and contribution rules.
 *
 * Every figure the planner relies on lives in this file so it can be checked
 * and updated in one place when governments publish new numbers.
 *
 * Singapore: resident income tax rates from YA2024 onward, CPF rates and
 * ceilings effective 1 Jan 2026.
 * United States: 2026 federal figures (post-OBBBA, IRS Rev. Proc. 2025-32).
 * Philippines: TRAIN rates from 2023 onward; SSS 2025 schedule (15%, MSC
 * ceiling P35,000), PhilHealth 5% (P10k-P100k), Pag-IBIG 2% on up to P10,000;
 * PERA (RA 9505, as amended by CMEPA RA 12214).
 *
 * Verify against IRAS / CPF Board / IRS before relying on the output for a
 * filing. Brackets are [upperBound, rate] pairs applied progressively.
 */
(function (FP) {
  'use strict';

  FP.RULES = {
    SG: {
      label: 'Singapore',
      currency: 'SGD',
      symbol: 'S$',
      taxYearLabel: 'YA2027 (income earned in 2026)',
      brackets: [
        [20000, 0], [30000, 0.02], [40000, 0.035], [80000, 0.07],
        [120000, 0.115], [160000, 0.15], [200000, 0.18], [240000, 0.19],
        [280000, 0.195], [320000, 0.2], [500000, 0.22], [1000000, 0.23],
        [Infinity, 0.24]
      ],
      reliefCap: 80000,
      earnedIncomeRelief: [ // [minAge, amount]
        [0, 1000], [55, 6000], [60, 8000]
      ],
      srsCap: { local: 15300, foreigner: 35700 },
      srsAccessAge: 63,          // statutory retirement age for SRS withdrawals
      srsEarlyPenalty: 0.05,
      cpfTopUpReliefCap: 8000,   // cash top-up to own SA/RA (family: another 8,000)
      cpf: {
        owCeilingMonthly: 8000,
        annualCeiling: 102000,
        // Contribution and allocation rates as a share of wages.
        // oa/sa/ma are allocations of the total (employee + employer).
        // From 55 the "sa" column is the Retirement Account.
        bands: [
          { maxAge: 35, employee: 0.20, employer: 0.17, oa: 0.23, sa: 0.06, ma: 0.08 },
          { maxAge: 45, employee: 0.20, employer: 0.17, oa: 0.21, sa: 0.07, ma: 0.09 },
          { maxAge: 50, employee: 0.20, employer: 0.17, oa: 0.19, sa: 0.08, ma: 0.10 },
          { maxAge: 55, employee: 0.20, employer: 0.17, oa: 0.15, sa: 0.115, ma: 0.105 },
          { maxAge: 60, employee: 0.18, employer: 0.16, oa: 0.12, sa: 0.115, ma: 0.105 },
          { maxAge: 65, employee: 0.125, employer: 0.125, oa: 0.035, sa: 0.11, ma: 0.105 },
          { maxAge: 70, employee: 0.075, employer: 0.09, oa: 0.01, sa: 0.055, ma: 0.10 },
          { maxAge: Infinity, employee: 0.05, employer: 0.075, oa: 0.01, sa: 0.015, ma: 0.10 }
        ],
        nominalRate: 0.035,      // blended OA 2.5% / SA-MA 4%
        lifeStartAge: 65,
        lifePayoutRate: 0.06,    // approx. annual CPF LIFE payout per dollar at 65 (real terms)
        fullRetirementSum: 220400,     // 2026 cohort
        enhancedRetirementSum: 440800, // most that can go into CPF LIFE
        basicHealthcareSum: 79000      // MediSave kept for healthcare, not spendable
      },
      dividendDrag: 0.0023,      // 1.5% yield x 15% withholding on Irish-domiciled ETFs
      taxableWithdrawalTax: 0,   // no capital gains tax for individuals
      deadline: { month: 11, day: 31, label: '31 Dec', what: 'SRS contributions and CPF cash top-ups for next year\'s relief' }
    },

    US: {
      label: 'United States',
      currency: 'USD',
      symbol: '$',
      taxYearLabel: 'Tax year 2026',
      brackets: {
        single: [
          [12400, 0.10], [50400, 0.12], [105700, 0.22], [201775, 0.24],
          [256225, 0.32], [640600, 0.35], [Infinity, 0.37]
        ],
        mfj: [
          [24800, 0.10], [100800, 0.12], [211400, 0.22], [403550, 0.24],
          [512450, 0.32], [768700, 0.35], [Infinity, 0.37]
        ]
      },
      standardDeduction: { single: 16100, mfj: 32200 },
      ltcgZeroUpTo: { single: 49450, mfj: 98900 },
      ltcgFifteenUpTo: { single: 545500, mfj: 613700 },
      fica: {
        ssRate: 0.062, ssWageBase: 184500,
        medicareRate: 0.0145, addlMedicareRate: 0.009,
        addlMedicareThreshold: { single: 200000, mfj: 250000 }
      },
      k401: { limit: 24500, catchUp50: 8000, catchUp60to63: 11250 },
      ira: { limit: 7500, catchUp50: 1100 },
      hsa: { self: 4400, family: 8750, catchUp55: 1000 },
      // Traditional IRA deduction phase-out when covered by a workplace plan
      iraDeductPhaseout: { single: [81000, 91000], mfj: [129000, 149000] },
      rothPhaseout: { single: [153000, 168000], mfj: [242000, 252000] },
      deferredAccessAge: 59.5,
      earlyPenalty: 0.10,
      ssBendPoints: [1286, 7749],  // 2026 PIA formula bend points (monthly AIME)
      dividendDrag: 0.0025,        // 1.5% yield taxed at 15% qualified rate + state
      taxableWithdrawalTax: 0.075, // ~50% of a withdrawal is gain, taxed at 15%
      deadline: { month: 11, day: 31, label: '31 Dec', what: '401(k) payroll contributions (IRA and HSA run to 15 Apr)' }
    }
  };

  FP.RULES.PH = {
    label: 'Philippines',
    currency: 'PHP',
    symbol: '₱',
    taxYearLabel: 'Tax year 2026 (TRAIN rates)',
    brackets: [
      [250000, 0], [400000, 0.15], [800000, 0.20], [2000000, 0.25],
      [8000000, 0.30], [Infinity, 0.35]
    ],
    bonusExempt: 90000,          // 13th month pay and other benefits
    // Freelance / business income (taxcalculator.com.ph 8% vs graduated guide, NIRC Sec. 24, 116)
    business: {
      eightPct: 0.08, eightPctCap: 3000000,   // 8% of gross, only up to ₱3M gross a year
      pureExemption: 250000,                  // purely self-employed only, never for mixed-income earners
      osd: 0.40,                              // optional standard deduction on gross
      percentageTax: 0.03                     // graduated route, non-VAT (3% since July 2023)
    },
    // References: taxcalculatorphilippines.com (SSS, PhilHealth, Pag-IBIG tables 2026)
    // and taxcalculator.com.ph (income tax and take-home method).
    sss: {
      employee: 0.05, employer: 0.10,      // of the Monthly Salary Credit (MSC)
      mscMin: 5000, mscMax: 35000, mscStep: 500,
      ofwMscMin: 8000, kasambahayMscMin: 1000,
      regularMscCap: 20000,                // MSC above this goes to the MPF (WISP)
      ec: { low: 10, high: 30, threshold: 15000 },   // employer-paid Employees' Compensation
      kasambahayExemptBelow: 5000          // household employer pays everything below this
    },
    philhealth: { rate: 0.05, floor: 10000, ceiling: 100000, ofwAnnual: 2400, kasambahayExemptBelow: 5000 },
    pagibig: { employee: 0.02, employeeLow: 0.01, lowThreshold: 1500, employer: 0.02, fundSalaryCap: 10000, nominalRate: 0.065, accessAge: 60 },
    // Member types and who pays what (see FP.phContributions)
    memberTypes: {
      employed: 'Employee',
      kasambahay: 'Kasambahay (household worker)',
      self: 'Self-employed / freelancer',
      voluntary: 'Voluntary member',
      ofw: 'OFW (land-based)'
    },
    pera: { cap: 100000, capOfw: 200000, credit: 0.05, accessAge: 55, earlyPenalty: 0.10 },
    mp2: { label: 'Pag-IBIG MP2', recentDividend: 0.071 },
    sssPension: { startWorkAge: 22 },
    dividendDrag: 0.003,         // ~3% yield x 10% final tax on local cash dividends
    taxableWithdrawalTax: 0.001, // 0.1% stock transaction tax (CMEPA) on sales
    deadline: { month: 11, day: 31, label: '31 Dec', what: 'PERA contributions that count toward this year\'s 5% tax credit' }
  };

  FP.jur = p => (p && FP.RULES[p.jurisdiction] ? p.jurisdiction : 'SG');

  FP.RISK = {
    conservative: { label: 'Conservative', nominal: 0.05, vol: 0.07, base: 100 },
    balanced: { label: 'Balanced', nominal: 0.065, vol: 0.11, base: 115 },
    growth: { label: 'Growth', nominal: 0.075, vol: 0.15, base: 125 }
  };

  FP.ACCOUNT_KINDS = {
    cash:      { label: 'Cash / checking',         bucket: 'cash',     j: ['SG', 'US', 'PH'] },
    emergency: { label: 'Emergency / high-yield savings', bucket: 'cash', j: ['SG', 'US', 'PH'] },
    brokerage: { label: 'Brokerage (taxable)',     bucket: 'taxable',  j: ['SG', 'US', 'PH'] },
    srs:       { label: 'SRS',                     bucket: 'deferred', j: ['SG'] },
    cpf_oa:    { label: 'CPF Ordinary (OA)',       bucket: 'cpf',      j: ['SG'] },
    cpf_sa:    { label: 'CPF Special / Retirement',bucket: 'cpf',      j: ['SG'] },
    cpf_ma:    { label: 'CPF MediSave (MA)',       bucket: 'cpf',      j: ['SG'] },
    pera:      { label: 'PERA',                    bucket: 'taxFree',  j: ['PH'] },
    mp2:       { label: 'Pag-IBIG MP2',            bucket: 'taxable',  j: ['PH'] },
    pagibig:   { label: 'Pag-IBIG regular savings',bucket: 'cpf',      j: ['PH'] },
    k401:      { label: '401(k) / 403(b)',         bucket: 'deferred', j: ['US'] },
    trad_ira:  { label: 'Traditional IRA',         bucket: 'deferred', j: ['US'] },
    roth:      { label: 'Roth IRA / Roth 401(k)',  bucket: 'taxFree',  j: ['US'] },
    hsa:       { label: 'HSA',                     bucket: 'taxFree',  j: ['US'] },
    property:  { label: 'Property / other asset',  bucket: 'other',    j: ['SG', 'US', 'PH'] },
    debt:      { label: 'Debt (loan, card)',       bucket: 'debt',     j: ['SG', 'US', 'PH'] }
  };

  FP.EXPENSE_TYPES = {
    essential: { label: 'Essential', hint: 'Housing, food, insurance, transport, family support. Never trimmed.' },
    lifestyle: { label: 'Protected lifestyle', hint: 'The things that make life yours. The plan never trims these.' },
    flexible:  { label: 'Flexible', hint: 'Spending you would not miss much. The plan can trim these by the % you choose.' }
  };
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
