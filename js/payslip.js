/*
 * Payslips: read what was actually paid, and check it against the plan.
 *
 * parsePayslipText() turns a payslip's text (from a PDF or OCR) into a record:
 * pay date, period, basic pay, other earnings, SSS / PhilHealth / Pag-IBIG,
 * withholding tax, loans and other deductions, and net pay. It never guesses
 * silently: the arithmetic is checked and doubts are listed in `notes`.
 *
 * Records live in state.payslips (unioned across devices, like the spending log).
 * payslipMonth() and salaryCheck() compare them with what Surplus expects from the
 * salary on the Income page (phPayslip), so the bot and Jarvis report the same thing.
 */
(function (FP) {
  'use strict';

  const r2 = x => Math.round((+x || 0) * 100) / 100;
  const sum = (xs, f = x => x) => r2(xs.reduce((t, x) => t + (+f(x) || 0), 0));
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => (y > 1999 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
  const year4 = y => (+y < 100 ? 2000 + +y : +y);

  /* ---------- amounts ---------- */

  // Money on a payslip always has two decimals: 15,000.00 · (250.00) · -250.00 · ₱1,234.50
  const AMOUNT = /(?:₱|PHP|Php)?\s?(\(?-?\d{1,3}(?:,\d{3})+\.\d{2}\)?|\(?-?\d+\.\d{2}\)?)(?![\d])/g;
  const toNum = t => {
    const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
    const v = parseFloat(t.replace(/[(),\-]/g, ''));
    return neg ? -v : v;
  };

  /* ---------- what a line is ---------- */

  const TIME_BASED = /overtime|\bot\b|night|holiday|rest\s*day|late|tard|absen|undertime|lwop|hours?|hrs|days?/i;
  function classify(label) {
    const l = label.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!l || /year[- ]?to[- ]?date|\bytd\b/.test(l)) return 'ignore';
    if (/employer|\ber\b|company share|\bec\b/.test(l)) return 'ignore';                 // employer's share: not yours
    if (/taxable|exempt/.test(l) && !/allowance|non[- ]?taxable (?:benefit|pay)/.test(l)) return 'ignore';
    if (/\brate\b|per day|daily|hourly/.test(l)) return 'rate';
    if (/net\s*(?:pay|salary|amount|income|earnings|take)|take[- ]?home|amount\s+(?:due|credited|received|to be credited)|^net$/.test(l)) return 'net';
    if (/total\s+deductions?|deductions?\s+total|^deductions$/.test(l)) return 'totalDeductions';
    if (/gross|total\s+(?:earnings|pay|income|compensation|salary)/.test(l)) return 'gross';
    if (/loan|salary\s+advance|cash\s+advance|\bca\b/.test(l)) return 'loan';
    if (/\bsss\b|social\s+security|\bwisp\b|\bmpf\b/.test(l)) return 'sss';
    if (/phil\s*health|\bphic\b|\bphc\b/.test(l)) return 'philhealth';
    if (/pag[- ]?ibig|\bhdmf\b/.test(l)) return /mp2/.test(l) ? 'deduction' : 'pagibig';
    if (/refund/.test(l)) return 'earning';
    if (/withholding|\bw\/?\s?h?\s?tax|\bwtax\b|income\s+tax|\btax\b/.test(l)) return 'tax';
    if (/absen|tard|\blate\b|undertime|lwop|leave without/.test(l)) return 'reduction';   // less pay for time not worked
    if (/basic|regular\s+(?:pay|salary|hours)|semi[- ]?monthly\s+(?:pay|salary)|^salary$|^pay$/.test(l)) return 'basic';
    if (/overtime|\bot\b|night|holiday|rest\s*day|allowance|de\s*minimis|rice|transport|meal|incentive|commission|bonus|13th|adjust|differential|premium|\bcola\b|clothing|laundry|medical|communication|internet|\bload\b|reimburse|earning/.test(l)) return 'earning';
    if (/deduct|insurance|union|dues|coop|health\s*card|\bhmo\b|canteen|uniform|charge|penalt/.test(l)) return 'deduction';
    return 'unknown';
  }

  // Split a line into (label, amounts…) pieces: "Basic Pay 15,000.00 180,000.00  SSS 750.00"
  function pieces(line) {
    const out = [];
    let last = 0, cur = null, m;
    AMOUNT.lastIndex = 0;
    while ((m = AMOUNT.exec(line))) {
      const between = line.slice(last, m.index).replace(/[:|₱]|PHP|Php/g, ' ').replace(/\s+/g, ' ').trim();
      if (/[A-Za-z]{2,}/.test(between) || !cur) {
        cur = { label: between.replace(/^[^A-Za-z(]+|[^A-Za-z0-9)%]+$/g, ''), amounts: [] };
        out.push(cur);
      }
      cur.amounts.push(toNum(m[1]));
      last = m.index + m[0].length;
    }
    return out.filter(p => p.label);
  }

  // The current-period figure out of a piece's columns: usually the first; for
  // time-based lines ("Overtime 8.00 1,234.56") the hours come first.
  function current(p) {
    const a = p.amounts;
    if (a.length >= 2 && TIME_BASED.test(p.label) && Math.abs(a[0]) <= 400 && Math.abs(a[1]) > Math.abs(a[0])) return a[1];
    return a[0];
  }

  /* ---------- dates ---------- */

  const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?';
  const RE_RANGE_SAME_MONTH = new RegExp(`\\b${MON}\\s+(\\d{1,2})\\s*(?:-|–|to)\\s*(\\d{1,2}),?\\s+(\\d{4})`, 'i');
  const RE_RANGE_TWO_MONTHS = new RegExp(`\\b${MON}\\s+(\\d{1,2})\\s*(?:-|–|to)\\s*${MON}\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'i');
  const RE_DATES = [
    [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, m => iso(+m[1], +m[2], +m[3])],
    [/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g, m => (+m[1] > 12 ? iso(year4(m[3]), +m[2], +m[1]) : iso(year4(m[3]), +m[1], +m[2]))],
    [new RegExp(`\\b${MON}\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'gi'), m => iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2])],
    [new RegExp(`\\b(\\d{1,2})[\\s-]+${MON}[\\s,-]+(\\d{4})`, 'gi'), m => iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1])]
  ];
  function datesIn(line) {
    const found = [];
    for (const [re, f] of RE_DATES) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) { const d = f(m); if (d) found.push({ at: m.index, date: d }); }
    }
    return found.sort((a, b) => a.at - b.at).map(x => x.date);
  }
  function rangeIn(line) {
    let m = RE_RANGE_TWO_MONTHS.exec(line);
    if (m) return [iso(+m[5], MONTHS[m[1].toLowerCase()], +m[2]), iso(+m[5], MONTHS[m[3].toLowerCase()], +m[4])];
    m = RE_RANGE_SAME_MONTH.exec(line);
    if (m) { const mo = MONTHS[m[1].toLowerCase()]; return [iso(+m[4], mo, +m[2]), iso(+m[4], mo, +m[3])]; }
    const d = datesIn(line);
    return d.length >= 2 ? [d[0], d[1]] : null;
  }

  /* ---------- the whole payslip ---------- */

  // A quick test: is this text a payslip (and not a receipt)?
  function looksLikePayslip(text) {
    const t = String(text || '').toLowerCase();
    let hits = 0;
    for (const re of [/net\s*(pay|salary|amount)|take[- ]?home/, /\bsss\b|social security/, /phil\s*health|\bphic\b/, /pag[- ]?ibig|\bhdmf\b/, /withholding|w\/?\s?tax|income tax/, /basic\s*(pay|salary)/, /gross\s*(pay|income|earnings)/, /pay\s*(period|date|slip)|payslip|cut[- ]?off/]) if (re.test(t)) hits++;
    return hits >= 3;
  }

  function parsePayslipText(text) {
    const lines = String(text || '').split(/\r?\n/).map(l => l.replace(/\t/g, '  ').trim()).filter(Boolean);
    const out = {
      payDate: null, periodStart: null, periodEnd: null, employer: '', employee: '',
      basic: 0, gross: null, net: null, sss: 0, philhealth: 0, pagibig: 0, tax: 0,
      earnings: [], deductions: [], notes: [], confidence: 'none'
    };
    let section = null, statedDeductions = null;
    const seen = new Set();

    for (const line of lines) {
      const low = line.toLowerCase();
      // dates
      if (!out.payDate && /pay(?:ment)?\s*(?:date|day)|date\s+(?:paid|of\s+payment|credited|released)|pay[- ]?out|release\s+date|credit\s+date/.test(low)) {
        const d = datesIn(line.replace(/.*?(?:date|day|out)\s*[:\-]?/i, ''));
        if (d.length) out.payDate = d[0];
      }
      if (!out.periodStart && /period|cut[- ]?off|covered|coverage|\bfrom\b/.test(low)) {
        const r = rangeIn(line);
        if (r && r[0] && r[1]) [out.periodStart, out.periodEnd] = r[0] <= r[1] ? r : [r[1], r[0]];
      }
      // who
      if (!out.employee) {
        const m = /(?:employee(?:'s)?\s*name|employee|name)\s*[:\-]\s*([A-Za-zÑñ][A-Za-zÑñ ,.'-]{2,60}?)(?=\s{2,}|\s+(?:employee|emp|id|no\.?|tin|position|designation|dept|department|pay|date|period|status)\b|$)/i.exec(line);
        if (m) out.employee = m[1].replace(/\s+/g, ' ').trim();
      }
      if (!out.employer && /\b(inc|corp|corporation|company|co|ltd|llc|incorporated|enterprises?|holdings|group)\b\.?/i.test(line) && !/\d\.\d{2}/.test(line)) out.employer = line.replace(/\s{2,}.*/, '').slice(0, 80);
      // section headers steer unknown lines
      if (/^(?:earnings|income|compensation|additions?)\b/i.test(line) && !/\d/.test(line)) section = 'earning';
      if (/^(?:deductions?|less)\b/i.test(line) && !/\d/.test(line)) section = 'deduction';

      for (const p of pieces(line)) {
        let kind = classify(p.label);
        if (kind === 'ignore' || kind === 'rate') continue;
        const amount = current(p);
        if (kind === 'unknown') { if (!section) continue; kind = section; }
        const key = `${kind}|${p.label.toLowerCase()}`;
        if (seen.has(key)) continue;   // the same figure printed twice (summary and detail)
        seen.add(key);
        const v = Math.abs(amount);
        switch (kind) {
          case 'net': if (out.net == null) out.net = r2(v); break;
          case 'gross': if (out.gross == null) out.gross = r2(v); break;
          case 'totalDeductions': if (statedDeductions == null) statedDeductions = r2(v); break;
          case 'basic': out.basic = r2(out.basic + v); break;
          case 'sss': out.sss = r2(out.sss + v); break;
          case 'philhealth': out.philhealth = r2(out.philhealth + v); break;
          case 'pagibig': out.pagibig = r2(out.pagibig + v); break;
          case 'tax': out.tax = r2(out.tax + v); break;
          case 'reduction': out.earnings.push({ label: p.label, amount: -r2(v), kind: 'reduction' }); break;
          case 'earning': out.earnings.push({ label: p.label, amount: amount < 0 ? -r2(v) : r2(v), kind: 'earning' }); break;
          case 'loan': out.deductions.push({ label: p.label, amount: r2(v), kind: 'loan' }); break;
          case 'deduction': out.deductions.push({ label: p.label, amount: r2(v), kind: 'other' }); break;
        }
      }
    }

    // fill gaps from the arithmetic, then check it
    const earned = r2(out.basic + sum(out.earnings, e => e.amount));
    const government = r2(out.sss + out.philhealth + out.pagibig);
    const deducted = r2(government + out.tax + sum(out.deductions, d => d.amount));
    if (out.gross == null && earned > 0) out.gross = earned;
    if (out.net == null && out.gross != null && (deducted > 0 || statedDeductions != null)) {
      out.net = r2(out.gross - (statedDeductions != null ? statedDeductions : deducted));
      out.notes.push('Net pay not found on the payslip: worked out as gross less deductions.');
    }
    if (out.gross != null && out.basic === 0 && !out.earnings.length) out.basic = out.gross;
    const checks = [];
    if (out.gross != null && out.net != null) {
      const ded = statedDeductions != null ? statedDeductions : deducted;
      checks.push(Math.abs(out.gross - ded - out.net) <= 1);
      if (statedDeductions != null && Math.abs(statedDeductions - deducted) > 1) out.notes.push(`Deductions listed add up to ${deducted.toFixed(2)}, but the payslip's total is ${statedDeductions.toFixed(2)}; some may be missing.`);
    }
    if (out.gross != null && earned > 0) checks.push(Math.abs(out.gross - earned) <= 1);
    // OCR misreads a digit now and then (3 → 8). When the payslip's own total deductions match
    // the itemised ones and gross matches the earnings, net pay can only be gross less deductions.
    if (out.gross != null && out.net != null && statedDeductions != null && Math.abs(statedDeductions - deducted) <= 1 &&
        (earned === 0 || Math.abs(out.gross - earned) <= 1) && Math.abs(out.gross - statedDeductions - out.net) > 1) {
      const fixed = r2(out.gross - statedDeductions);
      out.notes.push(`Net pay read as ${out.net.toFixed(2)}, but gross less deductions is ${fixed.toFixed(2)}; used ${fixed.toFixed(2)} (likely a misread digit).`);
      out.net = fixed;
      checks.length = 0;
      checks.push(true, false);   // consistent now, but say it was corrected: medium
    }
    if (checks.length && checks.some(x => !x) && !out.notes.some(n => /misread/.test(n))) out.notes.push('The figures read don\'t add up exactly; check them.');
    if (!out.payDate) out.payDate = out.periodEnd || null;
    if (!out.payDate) out.notes.push('No pay date found.');

    out.confidence = out.net == null ? 'none'
      : checks.length && checks.every(Boolean) && out.payDate ? 'high'
      : checks.some(Boolean) ? 'medium' : 'low';
    return out;
  }

  /* ---------- records ---------- */

  const slipId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const normName = n => String(n || '').toLowerCase().replace(/[^a-zñ ]/g, ' ').replace(/\s+/g, ' ').trim();

  // Whose payslip: a name on it that matches a household name, a name seen on an earlier
  // payslip you confirmed, else the person who sent it.
  function guessPerson(state, employee, fallback = 'a') {
    const emp = normName(employee);
    if (emp) {
      const earlier = (state.payslips || []).find(p => p.confirmed && normName(p.employee) === emp);
      if (earlier) return earlier.who;
      const names = ((state.household && state.household.names) || []).map(normName);
      const words = new Set(emp.split(' '));
      const hit = names.findIndex(n => n && n.split(' ').every(w => words.has(w)));
      if (hit === 0 || (hit === 1 && state.household && state.household.couple)) return hit ? 'b' : 'a';
    }
    return fallback === 'b' && state.household && state.household.couple ? 'b' : 'a';
  }

  // A new record from parsed figures. Not added to the state: see addPayslip.
  function newPayslip(state, read, { who, source = 'upload', file = '', today } = {}) {
    const now = new Date().toISOString();
    const payDate = read.payDate && (!today || read.payDate <= today) ? read.payDate : (read.payDate || today || now.slice(0, 10));
    return {
      id: slipId(), who: who || guessPerson(state, read.employee),
      payDate, periodStart: read.periodStart || null, periodEnd: read.periodEnd || null,
      employer: read.employer || '', employee: read.employee || '',
      basic: r2(read.basic), gross: read.gross == null ? null : r2(read.gross), net: read.net == null ? null : r2(read.net),
      sss: r2(read.sss), philhealth: r2(read.philhealth), pagibig: r2(read.pagibig), tax: r2(read.tax),
      earnings: (read.earnings || []).slice(0, 30), deductions: (read.deductions || []).slice(0, 30),
      notes: (read.notes || []).slice(0, 5), confidence: read.confidence || 'none',
      source, file: String(file || '').slice(0, 200), confirmed: false, createdAt: now, updatedAt: now
    };
  }

  // The same payslip sent twice (same person, pay date and net pay).
  function findDuplicate(state, slip) {
    return (state.payslips || []).find(p => p.id !== slip.id && p.who === slip.who && p.payDate === slip.payDate && Math.abs((p.net || 0) - (slip.net || 0)) < 0.01) || null;
  }

  function addPayslip(state, slip) {
    state.payslips = Array.isArray(state.payslips) ? state.payslips : [];
    const dup = findDuplicate(state, slip);
    if (dup) return { duplicate: dup };
    state.payslips.push(slip);
    state.payslips.sort((a, b) => (a.payDate || '').localeCompare(b.payDate || ''));
    state.updatedAt = new Date().toISOString();
    return { slip };
  }

  function updatePayslip(state, id, changes) {
    const p = (state.payslips || []).find(x => x.id === id);
    if (!p) return null;
    Object.assign(p, changes, { updatedAt: new Date().toISOString() });
    state.updatedAt = p.updatedAt;
    return p;
  }

  function removePayslip(state, id) {
    const before = (state.payslips || []).length;
    state.payslips = (state.payslips || []).filter(p => p.id !== id);
    if (state.payslips.length === before) return false;
    state.deletedTx = (state.deletedTx || []).concat(id).slice(-1000);   // deletes win when copies merge
    state.updatedAt = new Date().toISOString();
    return true;
  }

  /* ---------- checking against the plan ---------- */

  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;

  // How often this person is paid, from their payslips: 'semi' (twice a month) or 'monthly'.
  function payCycle(state, who) {
    const slips = (state.payslips || []).filter(p => p.who === who);
    const lengths = slips.filter(p => p.periodStart && p.periodEnd).map(p => days(p.periodStart, p.periodEnd)).sort((a, b) => a - b);
    if (lengths.length) return lengths[Math.floor(lengths.length / 2)] <= 17 ? 'semi' : 'monthly';
    const perMonth = {};
    for (const p of slips) perMonth[(p.payDate || '').slice(0, 7)] = (perMonth[(p.payDate || '').slice(0, 7)] || 0) + 1;
    return Object.values(perMonth).some(n => n >= 2) ? 'semi' : 'monthly';
  }

  // The payslip Surplus expects from the Income page, per month.
  function expectedMonthly(state, who) {
    if (!FP.buildPlan || !FP.phPayslip) return null;
    const p = FP.buildPlan(state).person;
    const person = who === 'b' ? FP.partnerPerson(p) : p;
    if (!(+person.salary > 0)) return null;
    const e = FP.phPayslip(person);
    return { basic: r2(e.basic), allowances: r2(e.allowances), sss: r2(e.sss), philhealth: r2(e.philhealth), pagibig: r2(e.pagibig), tax: r2(e.withholding), net: r2(e.net) };
  }

  const monthOf = p => (p.payDate || p.periodEnd || '').slice(0, 7);

  // One person's month: what was paid, against what Surplus expects, and why they differ.
  // Reasons are the effect on take-home, largest first, and always add up to the difference:
  // whatever the payslip lines don't explain is said so, not hidden. opts.fmt formats money.
  const ALLOWANCE = /allowance|de\s*minimis|rice|meal|transport|clothing|laundry|\bcola\b|communication|internet|\bload\b/i;
  function payslipMonth(state, who, month, opts = {}) {
    const fmt = opts.fmt || (x => x.toFixed(2));
    const slips = (state.payslips || []).filter(p => p.who === who && monthOf(p) === month);
    const cycle = payCycle(state, who);
    const want = cycle === 'semi' ? 2 : 1;
    const extras = [], reductions = [], loans = [], others = [];
    for (const p of slips) {
      for (const e of p.earnings || []) (e.amount < 0 ? reductions : extras).push(e);
      for (const d of p.deductions || []) (d.kind === 'loan' ? loans : others).push(d);
    }
    const actual = {
      basic: sum(slips, p => p.basic), gross: sum(slips, p => p.gross), net: sum(slips, p => p.net),
      sss: sum(slips, p => p.sss), philhealth: sum(slips, p => p.philhealth), pagibig: sum(slips, p => p.pagibig), tax: sum(slips, p => p.tax),
      extras: sum(extras, e => e.amount), reductions: sum(reductions, e => e.amount), loans: sum(loans, d => d.amount), other: sum(others, d => d.amount)
    };
    const expected = expectedMonthly(state, who);
    const complete = slips.length >= want;
    const diff = expected && complete ? r2(actual.net - expected.net) : null;
    const parts = [];
    if (diff != null) {
      const add = (amount, text) => { if (Math.abs(amount) > 1) parts.push({ amount: r2(amount), text }); };
      const byLabel = (xs, sign) => {
        const by = {};
        for (const x of xs) by[x.label] = r2((by[x.label] || 0) + Math.abs(x.amount));
        for (const [l, v] of Object.entries(by)) add(sign * v, l);
      };
      add(actual.basic - expected.basic, 'basic pay vs the salary in Surplus');
      const allow = extras.filter(e => ALLOWANCE.test(e.label));
      if (expected.allowances > 0) add(sum(allow, e => e.amount) - expected.allowances, `allowances vs the ${fmt(expected.allowances)} in Surplus`);
      byLabel(expected.allowances > 0 ? extras.filter(e => !ALLOWANCE.test(e.label)) : extras, 1);
      byLabel(reductions, -1); byLabel(loans, -1); byLabel(others, -1);
      const gov = r2(actual.sss + actual.philhealth + actual.pagibig), govE = r2(expected.sss + expected.philhealth + expected.pagibig);
      add(govE - gov, 'SSS/PhilHealth/Pag-IBIG vs expected');
      add(expected.tax - actual.tax, 'tax withheld vs expected');
      add(diff - sum(parts, x => x.amount), 'not explained by the payslip lines (check the figures)');
      parts.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    }
    const reasons = parts.map(x => `${x.amount > 0 ? '+' : '−'}${fmt(Math.abs(x.amount))} ${x.text}`);
    return {
      who, month, cycle, slips, count: slips.length, want, complete, unconfirmed: slips.filter(p => !p.confirmed).length,
      actual, expected, diff, reasons, parts
    };
  }

  // Does the basic pay on the latest payslips match the salary on the Income page?
  function salaryCheck(state, who) {
    const slips = (state.payslips || []).filter(p => p.who === who && p.basic > 0).sort((a, b) => (a.payDate || '').localeCompare(b.payDate || ''));
    if (!slips.length) return null;
    const last = slips[slips.length - 1];
    const cycle = payCycle(state, who);
    const fromSlip = r2(last.basic * (cycle === 'semi' ? 2 : 1));
    const person = who === 'b' ? state.partner : state.income;
    const inSurplus = r2((+(person || {}).salary || 0) / 12);
    const off = Math.abs(fromSlip - inSurplus) > Math.max(1, inSurplus * 0.005);
    return { who, cycle, fromSlip, inSurplus, off, payDate: last.payDate, id: last.id };
  }

  // Pay periods with no payslip, from the first payslip up to today.
  function missingPayslips(state, who, today) {
    const slips = (state.payslips || []).filter(p => p.who === who);
    if (!slips.length || !today) return [];
    const first = slips.map(monthOf).filter(Boolean).sort()[0];
    const cycle = payCycle(state, who);
    const out = [];
    let [y, m] = first.split('-').map(Number);
    const endMonth = today.slice(0, 7), day = +today.slice(8, 10);
    for (let guard = 0; guard < 36; guard++) {
      const mo = `${y}-${pad(m)}`;
      if (mo > endMonth) break;
      const have = slips.filter(p => monthOf(p) === mo).length;
      // a pay period counts as due once its usual pay day (15th / last day) is 2 days past
      const due = mo < endMonth ? (cycle === 'semi' ? 2 : 1) : (cycle === 'semi' ? (day >= 17 ? 1 : 0) : 0);
      if (have < due) out.push({ month: mo, have, want: due });
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }

  // Year to date (by pay date): what to check the BIR 2316 against.
  function payslipYear(state, who, year) {
    const slips = (state.payslips || []).filter(p => p.who === who && (p.payDate || '').startsWith(String(year)));
    return {
      count: slips.length, gross: sum(slips, p => p.gross), net: sum(slips, p => p.net), tax: sum(slips, p => p.tax),
      contributions: sum(slips, p => p.sss + p.philhealth + p.pagibig)
    };
  }

  Object.assign(FP, {
    looksLikePayslip, parsePayslipText, guessPerson, newPayslip, addPayslip, updatePayslip, removePayslip, findDuplicate,
    payCycle, expectedMonthly, payslipMonth, salaryCheck, missingPayslips, payslipYear
  });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
