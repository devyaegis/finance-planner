/*
 * Bank and e-wallet statements: any bank, no per-bank templates.
 *
 * parseStatementText() reads a statement's text (PDF or OCR) and parseStatementCsv()
 * a CSV export. A transaction is a line that starts with a date and has money on it.
 * Whether it's money in or out comes from the running balance when there is one (the
 * balance going down by the amount = money out), otherwise from signs, DR/CR marks or
 * words like "received". The result is checked: opening + in − out = closing.
 *
 * matchStatement() then sorts every transaction:
 *   logged   - spending you already logged (same amount, within 3 days): not added again
 *   transfer - moving your own money (cash in, top up, to your other account): not spending
 *   income   - money in; "salary" when it matches a payslip's net pay
 *   new      - spending not logged yet, with a suggested budget item, waiting for review
 * Statements live in state.statements, unioned across devices like payslips.
 */
(function (FP) {
  'use strict';

  const r2 = x => Math.round((+x || 0) * 100) / 100;
  const pad = n => String(n).padStart(2, '0');
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const iso = (y, m, d) => (y > 1999 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
  const y4 = y => (+y < 100 ? 2000 + +y : +y);

  const BANKS = [
    ['GCash', /\bg-?cash\b/i], ['Maya', /\b(pay)?maya\b/i], ['MariBank', /\bmari\s?bank\b|\bseabank\b/i], ['GoTyme', /\bgo\s?tyme\b/i],
    ['BDO', /\bbdo\b|banco de oro/i], ['BPI', /\bbpi\b|bank of the philippine islands/i], ['UnionBank', /union\s?bank/i], ['Metrobank', /metrobank|metropolitan bank/i],
    ['Security Bank', /security bank/i], ['RCBC', /\brcbc\b|rizal commercial/i], ['PNB', /\bpnb\b|philippine national bank/i], ['Landbank', /land\s?bank/i],
    ['China Bank', /china\s?bank|china banking/i], ['EastWest', /east\s?west/i], ['PSBank', /\bpsbank\b|philippine savings bank/i], ['CIMB', /\bcimb\b/i],
    ['Tonik', /\btonik\b/i], ['UNO Digital Bank', /\buno digital|\buno bank/i], ['ShopeePay', /shopee\s?pay/i], ['GrabPay', /grab\s?pay/i],
    ['Coins.ph', /coins\.ph/i], ['Wise', /\bwise\b/i], ['Citi', /\bciti(bank)?\b/i], ['HSBC', /\bhsbc\b/i], ['AUB', /asia united bank|\baub\b/i], ['DBP', /\bdbp\b/i]
  ];

  /* ---------- money and dates ---------- */

  // 1,234.56 · -1,234.56 · (1,234.56) · 1,234.56- · 1,234.56 DR / CR · +500.00 · ₱ 1,234.56 · PHP1,234.56
  const AMOUNT = /(?<![\w.,])(?:₱|PHP|Php|P(?=\s?\d))?\s?([+-]?\(?\d{1,3}(?:,\d{3})+\.\d{2}\)?-?|[+-]?\(?\d+\.\d{2}\)?-?)(?:\s?(DR|CR|Dr|Cr)\b)?(?![\d])/g;
  function money(m) {
    const t = m[1], mark = (m[2] || '').toUpperCase();
    const v = parseFloat(t.replace(/[(),+\-]/g, ''));
    const sign = /^\(.*\)$/.test(t) || t.startsWith('-') || t.endsWith('-') || mark === 'DR' ? -1 : t.startsWith('+') || mark === 'CR' ? 1 : 0;
    return { v, sign, at: m.index, end: m.index + m[0].length };
  }
  const amountsIn = line => { AMOUNT.lastIndex = 0; const out = []; let m; while ((m = AMOUNT.exec(line))) out.push(money(m)); return out; };

  const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?';
  // dates at the start of a line (with an optional weekday), giving [iso, length]
  function leadingDate(line, ctx) {
    const s = line.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, '');
    const off = line.length - s.length;
    let m;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s))) return [iso(+m[1], +m[2], +m[3]), off + m[0].length];
    if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(s))) {
      const a = +m[1], b = +m[2], dayFirst = ctx.dayFirst || a > 12;
      return [dayFirst ? iso(y4(m[3]), b, a) : iso(y4(m[3]), a, b), off + m[0].length];
    }
    if ((m = new RegExp(`^${MON}\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, 'i').exec(s))) return [iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]), off + m[0].length];
    if ((m = new RegExp(`^(\\d{1,2})[\\s-]+${MON}[\\s,-]+(\\d{2,4})\\b`, 'i').exec(s))) return [iso(y4(m[3]), MONTHS[m[2].toLowerCase()], +m[1]), off + m[0].length];
    // no year: the statement period's year (a December line in a January statement is last year)
    if ((m = new RegExp(`^${MON}\\s+(\\d{1,2})\\b`, 'i').exec(s)) || (m = new RegExp(`^(\\d{1,2})\\s+${MON}\\b`, 'i').exec(s))) {
      const mo = MONTHS[(isNaN(+m[1]) ? m[1] : m[2]).toLowerCase()], d = +(isNaN(+m[1]) ? m[2] : m[1]);
      if (!ctx.year) return [null, 0];
      const y = ctx.endMonth && mo > ctx.endMonth + 1 ? ctx.year - 1 : ctx.year;
      return [iso(y, mo, d), off + m[0].length];
    }
    if ((m = /^(\d{1,2})\/(\d{1,2})\b(?!\/)/.exec(s)) && ctx.year) {
      const a = +m[1], b = +m[2], dayFirst = ctx.dayFirst || a > 12;
      const mo = dayFirst ? b : a;
      const y = ctx.endMonth && mo > ctx.endMonth + 1 ? ctx.year - 1 : ctx.year;
      return [dayFirst ? iso(y, b, a) : iso(y, a, b), off + m[0].length];
    }
    return [null, 0];
  }
  function anyDates(line, ctx) {
    const out = [];
    const re = new RegExp(`\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|${MON}\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}[\\s-]+${MON}[\\s,-]+\\d{2,4}`, 'gi');
    let m;
    while ((m = re.exec(line))) { const [d] = leadingDate(m[0], ctx); if (d) out.push(d); }
    return out;
  }

  /* ---------- the statement ---------- */

  const CREDIT_WORDS = /\b(received|receive|cash[- ]?in|deposit|credit(ed)?|interest (earned|credit)|refund|reversal|salary|payroll|incoming|transfer from|from\s|inward|money in|cashback|rebate)\b/i;
  const SKIP_LINE = /(opening|beginning|starting|previous|closing|ending|available|current|outstanding)\s+balance|balance (forward|brought|carried)|^total|^sub-?total|page \d+ of \d+|^date\b.*\b(description|details|particulars|transaction)/i;

  function looksLikeStatement(text) {
    const t = String(text || '').toLowerCase();
    let hits = 0;
    for (const re of [/statement|transaction history|account activity|soa\b/, /balance/, /(opening|beginning|ending|closing|available|running) balance/, /debit|credit|withdrawal|deposit|money (in|out)|amount/, /account (no|number|name)|card number|mobile number|gcash|maya/, /period|from .* to|as of/]) if (re.test(t)) hits++;
    const dated = String(text || '').split(/\r?\n/).filter(l => leadingDate(l.trim(), { year: 2026 })[0] && amountsIn(l).length).length;
    return hits >= 3 && dated >= 2;
  }

  function header(lines) {
    const all = lines.join('\n');
    const bank = (BANKS.find(([, re]) => re.test(all)) || [''])[0];
    const card = /credit card|card ?holder|minimum (amount )?due|payment due date|statement balance|credit limit/i.test(all);
    let last4 = '';
    const acct = /(?:account|acct|card|mobile)\s*(?:no\.?|number|#)?\s*[:\-]?\s*([\dX*•\- ]{4,25}\d{4})\b/i.exec(all) || /\b(09\d{2}[\s-]?\d{3}[\s-]?\d{4})\b/.exec(all);
    if (acct) last4 = acct[1].replace(/\D/g, '').slice(-4);
    let periodStart = null, periodEnd = null;
    for (const l of lines) {
      if (!/period|covered|coverage|statement date|from\b|as of|cut-?off/i.test(l)) continue;
      const d = anyDates(l, {});
      if (d.length >= 2) { [periodStart, periodEnd] = [d[0], d[1]].sort(); break; }
      if (d.length === 1 && !periodEnd) periodEnd = d[0];
    }
    const findBal = re => {
      let v = null;
      for (const l of lines) if (re.test(l)) { const a = amountsIn(l); if (a.length) v = a[a.length - 1].v * (a[a.length - 1].sign < 0 ? -1 : 1); if (v != null && re.source.includes('opening')) break; }
      return v;
    };
    const opening = findBal(/(opening|beginning|starting|previous)\s+balance|balance (forward|brought forward)/i);
    const closing = findBal(/(closing|ending|end of period|available|current|outstanding|new|statement)\s+balance|balance (carried forward|as of)/i);
    const dayFirst = lines.some(l => /\b(1[3-9]|2\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-]\d{2,4}\b/.test(l)) && !lines.some(l => /\b(0?[1-9]|1[0-2])[/.-](1[3-9]|2\d|3[01])[/.-]\d{2,4}\b/.test(l));
    return { bank, card, last4, periodStart, periodEnd, opening, closing, dayFirst };
  }

  // Rows as they appear: date, description, amounts.
  function rowsOf(lines, ctx) {
    const rows = [];
    let cur = null;
    for (const raw of lines) {
      const line = raw.replace(/\s+/g, ' ').trim();
      if (!line) continue;
      const [date, len] = leadingDate(line, ctx);
      const amts = amountsIn(line);
      if (date && amts.length && !SKIP_LINE.test(line)) {
        let rest = line.slice(len).replace(/^\s*\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)?/i, '');
        // a second date (posting date) right after the first
        const [, l2] = leadingDate(rest.trim(), ctx);
        if (l2) rest = rest.trim().slice(l2);
        const firstAmt = amountsIn(rest)[0];
        const desc = (firstAmt ? rest.slice(0, firstAmt.at) : rest).replace(/\s+/g, ' ').trim();
        const tail = firstAmt ? rest.slice(firstAmt.at) : '';
        cur = { date, desc, amounts: amountsIn(tail), text: line };
        rows.push(cur);
      } else if (cur && !amts.length && !date && !SKIP_LINE.test(line) && line.length < 80 && cur.desc.length < 120) {
        cur.desc = `${cur.desc} ${line}`.trim();   // a description on two lines
      } else if (!date) {
        cur = null;
      }
    }
    for (const r of rows) r.desc = r.desc.replace(/\b(ref(erence)?\.?\s*(no\.?)?\s*[:#]?\s*)?\d{9,}\b/gi, '').replace(/\s{2,}/g, ' ').replace(/[\s|:-]+$/, '').trim() || 'Transaction';
    return rows;
  }

  // Money in or out for each row. With a running balance, the change in balance says it.
  function signRows(rows, h) {
    const hasBal = rows.filter(r => r.amounts.length >= 2).length >= rows.length * 0.6;
    const tryOrder = list => {
      let prev = h.opening, hits = 0;
      const out = list.map(r => {
        const a = r.amounts;
        const bal = hasBal ? a[a.length - 1] : null;
        const nonBal = hasBal ? a.slice(0, -1) : a;
        const amt = nonBal.find(x => x.v > 0) || nonBal[0] || a[0];
        let sign = 0;
        const balV = bal ? bal.v * (bal.sign < 0 ? -1 : 1) : null;
        if (bal && prev != null) {
          const d = r2(balV - prev);
          if (Math.abs(Math.abs(d) - amt.v) < 0.011) { sign = d < 0 ? -1 : 1; hits++; }
        }
        if (!sign && nonBal.length === 2 && hasBal) sign = nonBal[0].v > 0 && nonBal[1].v === 0 ? -1 : nonBal[1].v > 0 && nonBal[0].v === 0 ? 1 : 0;   // debit | credit columns
        // no balance to go by: on a card a plain amount is a charge (what you owe goes up)
        if (!sign) sign = amt.sign || (h.card ? (/payment|refund|reversal|credit|thank you/i.test(r.desc) ? -1 : 1) : CREDIT_WORDS.test(r.desc) ? 1 : -1);
        if (bal) prev = balV;
        return { date: r.date, desc: r.desc, amount: r2(amt.v * sign), balance: balV };
      });
      return { out, hits };
    };
    const asIs = tryOrder(rows);
    if (!hasBal) return asIs.out;
    const rev = tryOrder(rows.slice().reverse());   // newest first: read it backwards
    return (rev.hits > asIs.hits ? rev.out.reverse() : asIs.out);
  }

  function finish(h, txns, notes) {
    if (h.card) for (const t of txns) t.amount = -t.amount;   // a card's balance is what you owe: it going up is spending
    txns.sort((a, b) => a.date.localeCompare(b.date));
    txns.forEach((t, i) => { t.n = i; });
    const moneyIn = r2(txns.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0));
    const moneyOut = r2(-txns.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0));
    const balances = txns.filter(t => t.balance != null);
    let opening = h.opening, closing = h.closing;
    if (closing == null && balances.length) closing = balances[balances.length - 1].balance;
    if (opening == null && balances.length) { const f = balances[0]; opening = r2(f.balance - (h.card ? -f.amount : f.amount)); }
    const net = h.card ? r2(moneyOut - moneyIn) : r2(moneyIn - moneyOut);
    const checks = opening != null && closing != null ? Math.abs(r2(opening + net) - closing) <= 1 : null;
    if (checks === false) notes.push(`Opening ${opening.toFixed(2)} ${h.card ? '+ spending − payments' : '+ money in − money out'} = ${r2(opening + net).toFixed(2)}, but the statement ends at ${closing.toFixed(2)}: some transactions may be missing or misread.`);
    if (!txns.length) notes.push('No transactions found.');
    const dates = txns.map(t => t.date);
    return {
      bank: h.bank, card: h.card, last4: h.last4, periodStart: h.periodStart || dates[0] || null, periodEnd: h.periodEnd || dates[dates.length - 1] || null,
      opening, closing, moneyIn, moneyOut, txns, notes,
      confidence: !txns.length ? 'none' : checks ? 'high' : checks === null ? 'medium' : 'low'
    };
  }

  function parseStatementText(text) {
    const lines = String(text || '').split(/\r?\n/).map(l => l.replace(/\t/g, '  ').trim()).filter(Boolean);
    const h = header(lines);
    const end = h.periodEnd || h.periodStart;
    const ctx = { dayFirst: h.dayFirst, year: end ? +end.slice(0, 4) : null, endMonth: end ? +end.slice(5, 7) : null };
    const rows = rowsOf(lines, ctx).filter(r => r.amounts.length);
    return finish(h, signRows(rows, h), []);
  }

  /* ---------- CSV exports ---------- */

  function csvRows(text) {
    const out = [];
    const sep = (String(text).split(/\r?\n/)[0].match(/;/g) || []).length > (String(text).split(/\r?\n/)[0].match(/,/g) || []).length ? ';' : ',';
    let row = [], cell = '', q = false;
    const s = String(text).replace(/^﻿/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
      if (c === '"') q = true;
      else if (c === sep) { row.push(cell.trim()); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell.trim()); if (row.some(Boolean)) out.push(row); row = []; cell = ''; }
      else cell += c;
    }
    row.push(cell.trim()); if (row.some(Boolean)) out.push(row);
    return out;
  }

  function parseStatementCsv(text, name = '') {
    const rows = csvRows(text);
    const hi = rows.findIndex(r => r.some(c => /date/i.test(c)) && r.some(c => /amount|debit|credit|withdraw|deposit|money|balance/i.test(c)));
    if (hi < 0) return finish(header([name]), [], ['No header row with a date and amounts.']);
    const head = rows[hi].map(c => c.toLowerCase());
    const col = re => head.findIndex(c => re.test(c));
    const c = {
      date: col(/date/), desc: col(/desc|detail|particular|remark|narration|merchant|transaction$|^type|note/),
      out: col(/debit|withdraw|money out|paid out|outflow|^out/), in: col(/credit|deposit|money in|paid in|inflow|^in$/),
      amt: col(/^amount|amount \(|transaction amount/), bal: col(/balance/)
    };
    const pre = rows.slice(0, hi).map(r => r.join(' '));
    const h = header(pre.concat([name]));
    const num = v => { const t = String(v || '').replace(/[₱,\s]|PHP/gi, ''); if (!t) return null; const neg = /^\(.*\)$|^-|-$/.test(t); const x = parseFloat(t.replace(/[()\-+]/g, '')); return isFinite(x) ? (neg ? -x : x) : null; };
    const ctx = { dayFirst: rows.slice(hi + 1).some(r => /^(1[3-9]|2\d|3[01])[/.-]/.test(r[c.date] || '')) };
    const txns = [];
    for (const r of rows.slice(hi + 1)) {
      const [date] = leadingDate(String(r[c.date] || '').trim(), ctx);
      if (!date) continue;
      let amount = null;
      if (c.out >= 0 || c.in >= 0) {
        const o = num(r[c.out]), i = num(r[c.in]);
        amount = (i ? Math.abs(i) : 0) - (o ? Math.abs(o) : 0);
        if (!o && !i) amount = null;
      }
      if (amount == null && c.amt >= 0) amount = num(r[c.amt]);
      if (amount == null || amount === 0) continue;
      const desc = (c.desc >= 0 ? r[c.desc] : r.filter((_, k) => ![c.date, c.out, c.in, c.amt, c.bal].includes(k)).join(' ')).replace(/\s+/g, ' ').trim() || 'Transaction';
      if (c.amt >= 0 && c.out < 0 && c.in < 0 && amount > 0 && !CREDIT_WORDS.test(desc) && rows.slice(hi + 1).every(x => (num(x[c.amt]) || 0) >= 0)) amount = -amount;   // all positive: money out unless it says otherwise
      txns.push({ date, desc, amount: r2(amount), balance: c.bal >= 0 ? num(r[c.bal]) : null });
    }
    if (txns.length >= 2 && txns[0].date > txns[txns.length - 1].date) txns.reverse();
    return finish(h, txns, []);
  }

  /* ---------- sorting the transactions ---------- */

  const TRANSFER = /\b(cash[- ]?out|cash[- ]?in|top[- ]?up|load(ed)? wallet|add money|fund transfer|own account|to (my|own)|transfer (to|from)\s+(gcash|maya|gotyme|maribank|bdo|bpi|unionbank|savings|checking)|atm withdrawal|withdrawal|withdraw|pesonet|move money|savings goal|pocket|vault|goal saving|interbank transfer to self|credit card payment|card payment|payment received|payment - thank you)\b/i;
  const norm = d => String(d || '').toLowerCase().replace(/\d+/g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ');
  const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

  function matchStatement(state, st) {
    const used = new Set();
    for (const s of state.statements || []) if (s.id !== st.id) for (const t of s.txns || []) if (t.txId) used.add(t.txId);
    const learned = new Map();   // merchant -> budget item, from earlier reviews
    for (const s of state.statements || []) for (const t of s.txns || []) if (t.status === 'added' && t.expenseId) learned.set(norm(t.desc), t.expenseId);
    for (const t of st.txns) {
      if (['added', 'skipped'].includes(t.status)) continue;   // already decided
      t.status = null; t.txId = null; t.payslipId = null;
      if (t.amount > 0) {
        const slip = (state.payslips || []).find(p => p.net && Math.abs(p.net - t.amount) <= 1 && days(p.payDate, t.date) <= 5);
        if (slip) { t.status = 'salary'; t.payslipId = slip.id; } else t.status = TRANSFER.test(t.desc) ? 'transfer' : 'income';
        continue;
      }
      const amt = -t.amount;
      const hit = (state.transactions || []).find(x => !used.has(x.id) && Math.abs((+x.amount || 0) - amt) <= 0.5 && days(x.date, t.date) <= 3);
      if (hit) { t.status = 'logged'; t.txId = hit.id; used.add(hit.id); continue; }
      if (TRANSFER.test(t.desc)) { t.status = 'transfer'; continue; }
      t.status = 'new';
      t.expenseId = learned.get(norm(t.desc)) || ((FP.categorize && FP.categorize(t.desc, state.expenses)) || {}).id || null;
    }
    return summarize(st);
  }

  function summarize(st) {
    const by = k => st.txns.filter(t => t.status === k);
    const total = xs => r2(xs.reduce((s, t) => s + Math.abs(t.amount), 0));
    const out = { logged: by('logged'), transfer: by('transfer'), income: by('income'), salary: by('salary'), fresh: by('new'), added: by('added'), skipped: by('skipped') };
    out.totals = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, total(v)]));
    return out;
  }

  /* ---------- records ---------- */

  const sid = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const linkKey = st => `${(st.bank || 'bank').toLowerCase()}|${st.last4 || ''}`;

  function newStatement(state, read, { source = 'upload', file = '', by = 'a' } = {}) {
    const now = new Date().toISOString();
    const st = Object.assign({ id: sid(), source, file: String(file).slice(0, 200), by, createdAt: now, updatedAt: now, accountId: null, balanceApplied: false }, read);
    st.txns = (read.txns || []).slice(0, 2000).map((t, i) => Object.assign({ id: `${st.id}-${i}` }, t));
    st.accountId = ((state.statementLinks || {})[linkKey(st)]) || null;
    return st;
  }

  // The same statement twice: same account, same period, same closing balance.
  const findDuplicate = (state, st) => (state.statements || []).find(x => x.id !== st.id && linkKey(x) === linkKey(st) &&
    x.periodEnd === st.periodEnd && x.periodStart === st.periodStart && Math.abs((x.closing || 0) - (st.closing || 0)) < 0.01) || null;

  function addStatement(state, st) {
    state.statements = Array.isArray(state.statements) ? state.statements : [];
    const dup = findDuplicate(state, st);
    if (dup) return { duplicate: dup };
    matchStatement(state, st);
    state.statements.push(st);
    state.statements.sort((a, b) => String(a.periodEnd || '').localeCompare(String(b.periodEnd || '')));
    state.updatedAt = new Date().toISOString();
    return { statement: st };
  }

  const touch = (state, st) => { st.updatedAt = new Date().toISOString(); state.updatedAt = st.updatedAt; };

  // Link the statement to a Surplus account (remembered for the next one), set the account's
  // balance to the closing balance if this is its latest statement, and save a check-in.
  function linkAccount(state, id, accountId, { newName, today } = {}) {
    const st = (state.statements || []).find(x => x.id === id);
    if (!st) return null;
    let acct = (state.accounts || []).find(a => a.id === accountId);
    if (!acct && newName) {
      acct = { id: FP.newId ? FP.newId() : 'a' + Date.now().toString(36), name: newName, kind: st.card ? 'debt' : 'cash', balance: 0, rate: st.card ? 0.36 : 0, owner: st.by === 'b' ? 'b' : 'a' };
      state.accounts.push(acct);
    }
    if (!acct) return null;
    st.accountId = acct.id;
    state.statementLinks = Object.assign({}, state.statementLinks, { [linkKey(st)]: acct.id });
    const later = (state.statements || []).some(x => x.id !== st.id && x.accountId === acct.id && String(x.periodEnd || '') > String(st.periodEnd || ''));
    let applied = false;
    if (!later && st.closing != null) {
      const was = +acct.balance || 0;
      acct.balance = r2(Math.abs(st.closing));
      st.balanceApplied = true;
      applied = { from: was, to: acct.balance };
      const month = String(st.periodEnd || today || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(month) && FP.snapshotFor) {
        const sm = FP.monthSummary ? FP.monthSummary(state, month, today || st.periodEnd) : null;
        state.snapshots = (state.snapshots || []).filter(x => x.date !== month);
        state.snapshots.push(FP.snapshotFor(state, month, Object.assign({ essential: 0, lifestyle: 0, flexible: 0 }, sm && sm.count ? sm.byType : {})));
        state.snapshots.sort((x, y) => x.date.localeCompare(y.date));
      }
    }
    touch(state, st);
    return { account: acct, applied, later };
  }

  // Add reviewed transactions to spending. ids: which (default: every new one); items: id -> budget item.
  function approve(state, id, { ids = null, items = {}, by } = {}) {
    const st = (state.statements || []).find(x => x.id === id);
    if (!st) return null;
    const acct = (state.accounts || []).find(a => a.id === st.accountId);
    const who = by || (acct && acct.owner === 'b' ? 'b' : st.by === 'b' ? 'b' : 'a');
    const added = [];
    for (const t of st.txns) {
      if (t.status !== 'new' || (ids && !ids.includes(t.id))) continue;
      const expenseId = items[t.id] !== undefined ? items[t.id] : t.expenseId;
      const tx = FP.addTransaction(state, { amount: Math.abs(t.amount), expenseId: expenseId || null, note: t.desc.slice(0, 80), date: t.date, by: who, source: 'statement' });
      Object.assign(t, { status: 'added', txId: tx.id, expenseId: expenseId || null });
      added.push(tx);
    }
    touch(state, st);
    return { added, total: r2(added.reduce((s, x) => s + x.amount, 0)) };
  }

  function setStatus(state, id, txnIds, status) {
    const st = (state.statements || []).find(x => x.id === id);
    if (!st) return 0;
    let n = 0;
    for (const t of st.txns) if (txnIds.includes(t.id) && ['new', 'skipped', 'transfer'].includes(t.status)) { t.status = status; n++; }
    touch(state, st);
    return n;
  }

  function setItem(state, id, txnId, expenseId) {
    const st = (state.statements || []).find(x => x.id === id);
    const t = st && st.txns.find(x => x.id === txnId);
    if (!t) return false;
    t.expenseId = expenseId || null;
    touch(state, st);
    return true;
  }

  function removeStatement(state, id) {
    const before = (state.statements || []).length;
    state.statements = (state.statements || []).filter(x => x.id !== id);
    if (state.statements.length === before) return false;
    state.deletedTx = (state.deletedTx || []).concat(id).slice(-1000);
    state.updatedAt = new Date().toISOString();
    return true;
  }

  // Spending by budget item from a statement (added, already logged, and still to review).
  function statementSpending(state, st) {
    const byTx = new Map((state.transactions || []).map(t => [t.id, t]));
    const out = new Map();
    for (const t of st.txns) {
      if (!['added', 'logged', 'new'].includes(t.status)) continue;
      const item = t.status === 'logged' ? (byTx.get(t.txId) || {}).expenseId : t.expenseId;
      const k = item || '';
      out.set(k, r2((out.get(k) || 0) + Math.abs(t.amount)));
    }
    return [...out.entries()].map(([expenseId, amount]) => ({ expenseId: expenseId || null, name: ((state.expenses || []).find(e => e.id === expenseId) || {}).name || 'Uncategorised', amount })).sort((a, b) => b.amount - a.amount);
  }

  Object.assign(FP, {
    looksLikeStatement, parseStatementText, parseStatementCsv, matchStatement, summarizeStatement: summarize, newStatement, addStatement,
    linkStatementAccount: linkAccount, approveStatement: approve, setStatementStatus: setStatus, setStatementItem: setItem, removeStatement,
    statementSpending, statementLinkKey: linkKey
  });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
