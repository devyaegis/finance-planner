// Checks the Philippine numbers against the reference calculators' published figures:
//   SSS, PhilHealth, Pag-IBIG: taxcalculatorphilippines.com contribution tables (2026)
//   Income tax and take-home:  taxcalculator.com.ph "Tax on common monthly salaries (2026)"
const test = require('node:test');
const assert = require('node:assert/strict');
for (const f of ['rules', 'tax', 'planner']) require(`../js/${f}.js`);
const FP = globalThis.FP;

const eq = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg}: got ${a}, expected ${b}`);

test('SSS: salary credit brackets, employee/employer shares, EC, MPF', () => {
  // salary -> [MSC, employee, employer incl. EC, total]
  const rows = [
    [4000, 5000, 250, 510, 760],
    [5250, 5500, 275, 560, 835],
    [5749.99, 5500, 275, 560, 835],
    [10000, 10000, 500, 1010, 1510],
    [14749.99, 14500, 725, 1460, 2185],
    [15000, 15000, 750, 1530, 2280],
    [20250, 20500, 1025, 2080, 3105],
    [30000, 30000, 1500, 3030, 4530],
    [34800, 35000, 1750, 3530, 5280],
    [50000, 35000, 1750, 3530, 5280]
  ];
  for (const [salary, msc, ee, er, total] of rows) {
    const k = FP.phContributions(salary, 'employed');
    eq(k.msc, msc, `MSC @${salary}`);
    eq(k.sss.ee, ee, `SSS employee @${salary}`);
    eq(k.sss.er, er, `SSS employer @${salary}`);
    eq(k.sss.ee + k.sss.er, total, `SSS total @${salary}`);
  }
  const k = FP.phContributions(20250, 'employed');
  eq(k.sss.regularEe, 1000, 'regular SS part'); eq(k.sss.mpfEe, 25, 'MPF part');
});

test('SSS: self-employed, voluntary, OFW, kasambahay', () => {
  eq(FP.phContributions(4000, 'self').sss.ee, 760, 'self-employed pays all incl. EC');
  eq(FP.phContributions(50000, 'self').sss.ee, 5280, 'self-employed max');
  eq(FP.phContributions(4000, 'voluntary').sss.ee, 750, 'voluntary min, no EC');
  eq(FP.phContributions(50000, 'voluntary').sss.ee, 5250, 'voluntary max');
  const ofw = FP.phContributions(6000, 'ofw');
  eq(ofw.msc, 8000, 'OFW min MSC'); eq(ofw.sss.ee, 1200, 'OFW min');
  const kb = FP.phContributions(1200, 'kasambahay');
  eq(kb.msc, 1000, 'kasambahay MSC'); eq(kb.sss.ee, 0, 'kasambahay below 5,000 pays nothing'); eq(kb.sss.er, 160, 'household employer pays all');
  const kb2 = FP.phContributions(6000, 'kasambahay');
  eq(kb2.sss.ee, 300, 'kasambahay 5,000+ shares like an employee');
});

test('PhilHealth: 5%, floor ₱10,000, ceiling ₱100,000, split 50/50', () => {
  const rows = [[8000, 250], [10000, 250], [15000, 375], [20000, 500], [25000, 625], [60000, 1500], [100000, 2500], [150000, 2500]];
  for (const [salary, ee] of rows) {
    const k = FP.phContributions(salary, 'employed');
    eq(k.philhealth.ee, ee, `employee @${salary}`);
    eq(k.philhealth.er, ee, `employer @${salary}`);
  }
  eq(FP.phContributions(25000, 'self').philhealth.ee, 1250, 'self-employed pays the full 5%');
  eq(FP.phContributions(50000, 'ofw').philhealth.ee * 12, 2400, 'land-based OFW ₱2,400 a year');
  eq(FP.phContributions(4000, 'kasambahay').philhealth.ee, 0, 'kasambahay below ₱5,000');
});

test('Pag-IBIG: 1%/2% employee, 2% employer, ₱10,000 cap', () => {
  const rows = [[1200, 12, 24], [1500, 15, 30], [5000, 100, 100], [10000, 200, 200], [25000, 200, 200], [100000, 200, 200]];
  for (const [salary, ee, er] of rows) {
    const k = FP.phContributions(salary, 'employed');
    eq(k.pagibig.ee, ee, `employee @${salary}`);
    eq(k.pagibig.er, er, `employer @${salary}`);
  }
  eq(FP.phContributions(25000, 'self').pagibig.ee, 400, 'self-employed pays both shares');
});

test('Income tax and take-home match taxcalculator.com.ph', () => {
  // monthly basic -> [contributions, withholding, net pay]
  const rows = [
    [20000, 1700, 0, 18300],
    [30000, 2450, 1007.5, 26542.5],
    [35000, 2825, 1701.25, 30473.75],
    [60000, 3450, 6518.33, 50031.67],
    [100000, 4450, 15762.5, 79787.5],
    [250000, 4450, 57206.67, 188343.33]
  ];
  for (const [basic, contrib, wht, net] of rows) {
    const s = FP.phPayslip({ jurisdiction: 'PH', salary: basic * 12, bonus: 0 });
    eq(s.contributions, contrib, `contributions @${basic}`);
    eq(s.withholding, wht, `withholding @${basic}`);
    eq(s.net, net, `net pay @${basic}`);
  }
});

test('13th month above ₱90,000 is taxed; minimum wage and de minimis are not', () => {
  const p = { jurisdiction: 'PH', salary: 35000 * 12 };
  const a = FP.computePH(Object.assign({}, p, { bonus: 90000 }), {});
  const b = FP.computePH(Object.assign({}, p, { bonus: 100000 }), {});
  eq(b.taxable - a.taxable, 10000, 'only the excess over ₱90,000');
  const mwe = FP.computePH({ jurisdiction: 'PH', salary: 15000 * 12, minimumWage: true, bonus: 15000 }, {});
  eq(mwe.incomeTax, 0, 'minimum wage earner');
  const dm = FP.computePH({ jurisdiction: 'PH', salary: 35000 * 12, nonTaxableMonthly: 2000 }, {});
  eq(dm.taxable, FP.computePH(p, {}).taxable, 'de minimis not taxed');
  eq(dm.takeHome - FP.computePH(p, {}).takeHome, 24000, 'de minimis adds to take-home');
});

test('Freelance tax: taxcalculator.com.ph 8% vs graduated examples', () => {
  // purely self-employed (no compensation)
  let b = FP.businessTax(1000000, 0, 0, false, 'auto');
  eq(b.options.eight, 60000, '₱1M, 8%');
  eq(b.options.graduated, 92500, '₱1M, graduated OSD + 3%');
  assert.equal(b.method, 'eight');
  b = FP.businessTax(1200000, 200000, 0, false, 'auto');
  eq(b.options.eight, 76000, '₱1.2M, 8%');
  eq(b.options.graduated, 122500, '₱1.2M, OSD beats ₱200k expenses');
  b = FP.businessTax(1200000, 900000, 0, false, 'auto');
  eq(b.options.graduated, 43500, 'printing shop, itemized');
  assert.equal(b.method, 'graduated');
  b = FP.businessTax(1800000, 800000, 0, false, 'eight');
  eq(b.options.eight, 124000, 'Maria, 8%');
  eq(b.options.graduated, 206500, 'Maria, graduated itemized');
  // mixed-income earner: no ₱250,000 deduction on the business part
  b = FP.businessTax(1000000, 0, 600000, true, 'eight');
  eq(b.extra, 80000, 'mixed, ₱1M at 8%');
  assert.equal(FP.businessTax(3500000, 0, 0, false, 'eight').method, 'graduated', 'over ₱3M: no 8%');
});

test('Full-time job plus freelancing', () => {
  const p = { jurisdiction: 'PH', residency: 'employed', salary: 60000 * 12, freelanceGross: 25000 * 12, freelanceMethod: 'auto' };
  const t = FP.computePH(p, {});
  const job = FP.computePH(Object.assign({}, p, { freelanceGross: 0 }), {});
  eq(t.compTax, job.taxBefore, 'job tax unchanged');
  eq(t.business.options.eight, 300000 * 0.08, '8% on all freelance gross');
  assert.equal(t.business.method, 'eight');
  eq(t.totalTax - job.totalTax, 24000, 'freelance adds ₱24,000');
  eq(t.takeHome - job.takeHome, 300000 - 24000, 'take-home');
  const slip = FP.phPayslip(p);
  eq(slip.withholding, FP.phPayslip(Object.assign({}, p, { freelanceGross: 0 })).withholding, 'employer withholds on salary only');
  eq(slip.freelance.setAsideMonthly, 2000, 'set aside ₱2,000 a month');
  eq(slip.freelance.quarterly, 6000, '₱6,000 per quarter (1701Q)');
});
