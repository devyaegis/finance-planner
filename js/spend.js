/*
 * Spending log: quick-entry parsing, receipt text parsing, categorising,
 * month summaries against the plan, and merging logs from several devices
 * (the app, the Discord bot). Pure functions, shared by the browser and Node.
 */
(function (FP) {
  'use strict';

  const DAY = 86400000;
  const round2 = x => Math.round((+x || 0) * 100) / 100;
  const pad = n => String(n).padStart(2, '0');

  /* ---------- dates (timezone-aware without a library) ---------- */

  function localParts(date = new Date(), timeZone) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short'
    });
    const p = {};
    for (const { type, value } of fmt.formatToParts(date)) p[type] = value;
    const y = +p.year, m = +p.month, d = +p.day;
    const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    return { y, m, d, h: +p.hour % 24, min: +p.minute, dow, date: `${y}-${pad(m)}-${pad(d)}`, month: `${y}-${pad(m)}` };
  }

  const daysInMonth = month => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
  function shiftDate(iso, days) {
    const t = Date.parse(iso + 'T12:00:00Z') + days * DAY;
    return new Date(t).toISOString().slice(0, 10);
  }
  // ISO week key, e.g. 2026-W47
  function weekKey(iso) {
    const d = new Date(iso + 'T12:00:00Z');
    const day = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - day + 3);
    const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    const week = 1 + Math.round(((d - firstThu) / DAY - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
    return `${d.getUTCFullYear()}-W${pad(week)}`;
  }

  /* ---------- categorising ---------- */

  // Merchant and word cues -> words that tend to appear in budget item names.
  const CUES = [
    { cue: ['fairprice', 'ntuc', 'giant', 'cold storage', 'sheng siong', 'supermarket', 'grocer', 'market', 'safeway', 'walmart', 'costco', 'trader joe', 'whole foods', 'kroger', 'aldi', 'puregold', 'sm hypermarket', 'sm supermarket', 'savemore', 'palengke', 'wet market', 'alfamart', 'all day', 'robinsons supermarket', 'landmark', 'redmart', 'groceries'], names: ['grocer', 'market', 'food at home', 'supermarket'] },
    { cue: ['foodpanda', 'grabfood', 'grab food', 'deliveroo', 'doordash', 'ubereats', 'uber eats', 'delivery'], names: ['delivery'] },
    { cue: ['restaurant', 'cafe', 'café', 'coffee', 'starbucks', 'mcdonald', 'kfc', 'jollibee', 'bistro', 'kopitiam', 'hawker', 'bar ', 'grill', 'dining', 'eatery', 'food court', 'toast box', 'ya kun', 'chowking', 'mang inasal', 'greenwich', 'max\'s', 'samgyup', 'milk tea', 'chipotle', 'lunch', 'dinner', 'brunch', 'breakfast', 'drinks'], names: ['dining', 'eat', 'restaurant', 'dates', 'food out', 'meals'] },
    { cue: ['grab', 'gojek', 'uber', 'lyft', 'taxi', 'cab', 'mrt', 'lrt', 'bus', 'ez-link', 'simplygo', 'shell', 'esso', 'caltex', 'petron', 'chevron', 'parking', 'toll', 'erp', 'comfortdelgro', 'tada', 'angkas', 'joyride', 'jeep', 'tricycle', 'move it', 'beep card', 'autosweep', 'easytrip', 'fuel', 'petrol', 'gas station', 'train', 'metro'], names: ['transport', 'transit', 'car', 'commute', 'ride', 'fuel', 'petrol'] },
    { cue: ['singtel', 'starhub', 'sp group', 'meralco', 'pldt', 'globe', 'converge', 'maynilad', 'manila water', 'sky fiber', 'dito', 'load', 'verizon', 'at&t', 'comcast', 'electric', 'water bill', 'internet', 'utility', 'utilities', 'phone bill'], names: ['utilit', 'electric', 'phone', 'internet', 'water'] },
    { cue: ['netflix', 'spotify', 'disney', 'youtube', 'apple.com', 'icloud', 'google one', 'prime video', 'subscription', 'hbo', 'chatgpt', 'claude'], names: ['subscription', 'streaming'] },
    { cue: ['shopee', 'lazada', 'amazon', 'uniqlo', 'zara', 'h&m', 'ikea', 'target', 'mall', 'shopping', 'clothes', 'shoes'], names: ['shopping', 'clothes'] },
    { cue: ['pharmacy', 'guardian', 'watsons', 'clinic', 'hospital', 'dental', 'mercury drug', 'cvs', 'walgreens', 'doctor', 'medicine'], names: ['health', 'medical', 'hmo', 'pharmacy'] },
    { cue: ['cinema', 'movie', 'golden village', 'shaw', 'concert', 'steam', 'playstation', 'nintendo', 'ticket', 'karaoke', 'museum'], names: ['entertainment', 'fun', 'leisure'] },
    { cue: ['gym', 'fitness', 'yoga', 'pilates', 'classpass', 'climbing', 'dance', 'run club', 'race entry', 'swim'], names: ['gym', 'fitness', 'pilates', 'climbing', 'dance', 'running', 'yoga', 'sport'] },
    { cue: ['airline', 'airways', 'hotel', 'airbnb', 'booking.com', 'agoda', 'expedia', 'scoot', 'cebu pacific', 'flight', 'klook'], names: ['travel', 'holiday', 'trip'] },
    { cue: ['rent', 'mortgage', 'hdb', 'landlord', 'town council', 'condo dues', 'association dues'], names: ['rent', 'mortgage', 'hdb', 'housing', 'condo', 'home loan'] },
    { cue: ['insurance', 'aia', 'prudential', 'great eastern', 'premium', 'sun life', 'manulife'], names: ['insurance', 'premium'] },
    { cue: ['allowance', 'parents', 'family', 'mom', 'dad', 'padala'], names: ['parent', 'family', 'allowance', 'support'] }
  ];

  const words = s => String(s || '').toLowerCase().replace(/[^a-z0-9&.\s-]/g, ' ').split(/\s+/).filter(w => w.length >= 3);

  // Pick the budget item that best matches free text (a note, a merchant name).
  function categorize(text, expenses) {
    const t = ' ' + String(text || '').toLowerCase() + ' ';
    const tw = new Set(words(t));
    let best = null, bestScore = 0;
    for (const e of expenses || []) {
      const name = String(e.name || '').toLowerCase();
      let score = 0;
      for (const w of words(name)) {
        if (tw.has(w)) score += 4;
        else if ([...tw].some(x => x.length >= 4 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))))) score += 2;
      }
      for (const c of CUES) {
        if (c.cue.some(k => t.includes(k)) && c.names.some(n => name.includes(n))) score += 3;
      }
      if (score > bestScore) { best = e; bestScore = score; }
    }
    return best ? { id: best.id, score: bestScore } : null;
  }

  /* ---------- quick entry ---------- */

  const AMOUNT = /(?:s\$|us\$|\$|₱|php|sgd|usd|p(?=\d))?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(\s*k\b)?/i;

  /**
   * "12.50 grab home", "grab 18", "₱1,250 groceries", "45 dinner @sam yesterday"
   * -> { amount, expenseId, by, date, note }
   */
  function parseQuick(input, { expenses = [], names = [], by = 'a', today } = {}) {
    let text = String(input || '').trim();
    const out = { amount: 0, expenseId: null, by, date: today || localParts().date, note: '' };
    const m = text.match(AMOUNT);
    if (m) {
      out.amount = round2(parseFloat(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1));
      text = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).trim();
    }
    if (/\b(yesterday|kahapon)\b/i.test(text)) { out.date = shiftDate(out.date, -1); text = text.replace(/\b(yesterday|kahapon)\b/i, ''); }
    text = text.replace(/\btoday\b/i, '');
    const iso = text.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
    if (iso) { out.date = iso[0]; text = text.replace(iso[0], ''); }
    names.forEach((n, i) => {
      if (!n) return;
      const re = new RegExp(`(^|\\s)@?${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'i');
      if (re.test(text)) { out.by = i ? 'b' : 'a'; text = text.replace(re, ' '); }
    });
    out.note = text.replace(/\s+/g, ' ').replace(/^(on|for|at)\s+/i, '').trim();
    const c = categorize(out.note, expenses);
    if (c) out.expenseId = c.id;
    return out;
  }

  /* ---------- receipts ---------- */

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const money = s => parseFloat(String(s).replace(/[^\d.]/g, ''));

  // Pull merchant, total and date out of OCR text.
  // dayFirst: 11/05 means 11 May (Singapore, Philippines); false for US receipts.
  function parseReceiptText(text, { dayFirst = true } = {}) {
    // Clean up common OCR slips: "T0TAL", "1 245.50", "245 .50", "1, 245.50"
    const lines = String(text || '').split(/\r?\n/).map(l => l.trim()
      .replace(/\bt[o0]ta[l1i|]\b/gi, 'TOTAL').replace(/\bam[o0]unt\b/gi, 'AMOUNT')
      .replace(/(\d)\s+\.(\d{2})\b/g, '$1.$2').replace(/(\d),\s+(\d{3})/g, '$1,$2').replace(/(\d)\s(\d{3}\.\d{2})\b/g, '$1,$2')
    ).filter(Boolean);
    const amountsIn = l => (l.match(/\d{1,3}(?:,\d{3})*\.\d{2}\b|\d+\.\d{2}\b/g) || []).map(money);
    let total = null;
    let totalSource = null;
    for (let i = lines.length - 1; i >= 0 && total === null; i--) {
      const l = lines[i].toLowerCase();
      // Philippine receipts also print VATable sales, VAT amount, VAT-exempt and SC/PWD discount lines.
      if (/sub\s*-?\s*total|total\s*(items|qty|savings|discount)|change|cash\s*tendered|rounding|vatable|vat\s*amount|vat[- ]?exempt|zero[- ]rated|less\s*vat|sc\s*\/\s*pwd|discount/.test(l)) continue;
      if (/(grand\s*total|total\s*(due|amount|payable)?|amount\s*due|balance\s*due|nett?\s*total|amount\s*paid|^total)/.test(l)) {
        const a = amountsIn(lines[i]);
        if (a.length) total = a[a.length - 1];
        else if (lines[i + 1] && amountsIn(lines[i + 1]).length) total = amountsIn(lines[i + 1])[0];
        if (total !== null) totalSource = 'label';
      }
    }
    if (total === null) {
      const all = lines.flatMap(amountsIn).filter(x => x < 1e6);
      if (all.length) { total = Math.max(...all); totalSource = 'largest'; }
    }
    let date = null;
    const joined = lines.join(' ');
    let d = joined.match(/\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/);
    if (d) date = `${d[1]}-${pad(+d[2])}-${pad(+d[3])}`;
    if (!date && (d = joined.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d|\d\d)\b/))) {
      const y = d[3].length === 2 ? 2000 + +d[3] : +d[3];
      let a = +d[1], b = +d[2];
      if ((b > 12 && a <= 12) || (!dayFirst && a <= 12 && b <= 31)) [a, b] = [b, a];  // m/d/y
      if (b <= 12 && a <= 31) date = `${y}-${pad(b)}-${pad(a)}`;
    }
    if (!date && (d = joined.match(/\b(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*,?\s*(20\d\d)\b/i))) {
      date = `${d[3]}-${pad(MONTHS[d[2].toLowerCase()])}-${pad(+d[1])}`;
    }
    if (!date && (d = joined.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2}),?\s*(20\d\d)\b/i))) {
      date = `${d[3]}-${pad(MONTHS[d[1].toLowerCase()])}-${pad(+d[2])}`;
    }
    const merchant = (lines.find(l => /[a-z]{3,}/i.test(l) &&
      !/receipt|tax invoice|invoice|tel|phone|www|http|gst|vat|reg\b|uen|tin\b|address|cashier|table/i.test(l)) || '').slice(0, 60);
    // confidence: 'high' when the total sat on a TOTAL / AMOUNT DUE line and a date was found
    const confidence = totalSource === 'label' ? (date ? 'high' : 'medium') : total !== null ? 'low' : 'none';
    return { merchant, total: total === null ? null : round2(total), date, totalSource, confidence };
  }

  // The prompt used when Claude reads a receipt image (app and bot share it).
  function receiptPrompt(expenses, currency) {
    const items = (expenses || []).map(e => `${e.id}: ${e.name}`).join('\n');
    return `This image is a shopping receipt or bill. Read it and reply with only a JSON object:
{"merchant": string, "date": "YYYY-MM-DD" or null, "total": number (the final amount paid, in ${currency || 'the receipt currency'}), "currency": string or null, "expenseId": string or null, "items": [{"name": string, "amount": number}] (at most 8)}
For expenseId pick the best matching budget item id from this list, or null if none fits:
${items || '(no budget items)'}
If the image is not a receipt, reply {"merchant": null, "total": null}.`;
  }

  /* ---------- the log ---------- */

  function newTx(fields) {
    const id = `tx${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    return Object.assign({ id, date: localParts().date, amount: 0, expenseId: null, by: 'a', note: '', source: 'quick', createdAt: new Date().toISOString() }, fields);
  }

  function addTransaction(state, fields) {
    if (!Array.isArray(state.transactions)) state.transactions = [];
    const tx = newTx(fields);
    tx.amount = round2(tx.amount);
    state.transactions.push(tx);
    state.updatedAt = new Date().toISOString();
    return tx;
  }

  function removeTransaction(state, id) {
    const before = (state.transactions || []).length;
    state.transactions = (state.transactions || []).filter(t => t.id !== id);
    if (state.transactions.length !== before) {
      state.deletedTx = (state.deletedTx || []).concat(id).slice(-1000);
      state.updatedAt = new Date().toISOString();
      return true;
    }
    return false;
  }

  // Combine two copies of the household (e.g. phone and Discord bot).
  // Everything but the log comes from the newer copy; logs are unioned.
  function mergeStates(a, b) {
    if (!a) return b; if (!b) return a;
    const ta = Date.parse(a.updatedAt || 0) || 0, tb = Date.parse(b.updatedAt || 0) || 0;
    const newer = tb > ta ? b : a;
    const out = JSON.parse(JSON.stringify(newer));
    const deleted = new Set([...(a.deletedTx || []), ...(b.deletedTx || [])]);
    // Ledgers (spending, money added to goals) are unioned; deletes win.
    for (const key of ['transactions', 'goalTx']) {
      const byId = new Map();
      for (const t of [...(a[key] || []), ...(b[key] || [])]) if (t && t.id && !deleted.has(t.id)) byId.set(t.id, t);
      out[key] = [...byId.values()].sort((x, y) => (x.date + (x.createdAt || '')).localeCompare(y.date + (y.createdAt || '')));
    }
    // Payslips: unioned too; an edited copy (confirmed, moved to the other person) wins by its own stamp.
    const slips = new Map();
    for (const p of [...(a.payslips || []), ...(b.payslips || [])]) {
      if (!p || !p.id || deleted.has(p.id)) continue;
      const had = slips.get(p.id);
      if (!had || (Date.parse(p.updatedAt || 0) || 0) >= (Date.parse(had.updatedAt || 0) || 0)) slips.set(p.id, p);
    }
    out.payslips = [...slips.values()].sort((x, y) => (x.payDate || '').localeCompare(y.payDate || ''));
    // Statements: the same, so a review on the phone and one in Discord both count.
    const stmts = new Map();
    for (const st of [...(a.statements || []), ...(b.statements || [])]) {
      if (!st || !st.id || deleted.has(st.id)) continue;
      const had = stmts.get(st.id);
      if (!had || (Date.parse(st.updatedAt || 0) || 0) >= (Date.parse(had.updatedAt || 0) || 0)) stmts.set(st.id, st);
    }
    out.statements = [...stmts.values()].sort((x, y) => String(x.periodEnd || '').localeCompare(String(y.periodEnd || '')));
    // Plans published by Jarvis: the latest publish wins, whichever copy is newer otherwise.
    const pub = x => Date.parse((x && x.jarvisPlans && x.jarvisPlans.publishedAt) || 0) || 0;
    if (a.jarvisPlans || b.jarvisPlans) out.jarvisPlans = JSON.parse(JSON.stringify(pub(a) >= pub(b) ? a.jarvisPlans : b.jarvisPlans));
    out.deletedTx = [...deleted].slice(-1000);
    out.updatedAt = new Date(Math.max(ta, tb, 0)).toISOString();
    return out;
  }

  /* ---------- this month against the plan ---------- */

  // Monthly target per budget item: flexible items carry the plan's trim.
  function targets(state) {
    const trim = Math.max(0, Math.min(1, (state.settings || {}).flexTrimPct || 0));
    return (state.expenses || []).map(e => ({
      id: e.id, name: e.name, type: e.type, owner: e.owner || 'joint',
      budget: Math.max(0, +e.monthly || 0),
      target: Math.max(0, +e.monthly || 0) * (e.type === 'flexible' ? 1 - trim : 1)
    }));
  }

  // A bill paid exactly (rent, a subscription) is on target, not over it.
  const status = (spent, target) => {
    if (target <= 0) return spent > 0 ? 'critical' : 'good';
    if (Math.abs(spent - target) <= Math.max(0.5, target * 0.005)) return 'good';
    return spent > target ? 'critical' : spent >= 0.8 * target ? 'warning' : 'good';
  };

  // Spending per day of a month, by type, with the daily budget and a running total
  // against an even pace through the month. Days after today are left empty.
  function dailySpending(state, month, today) {
    today = today || localParts().date;
    month = month || today.slice(0, 7);
    const n = daysInMonth(month);
    const sm = monthSummary(state, month, today);
    const typeOf = new Map(targets(state).map(x => [x.id, x.type]));
    const days = Array.from({ length: n }, (_, i) => {
      const date = `${month}-${String(i + 1).padStart(2, '0')}`;
      return { date, day: i + 1, total: 0, byType: { essential: 0, lifestyle: 0, flexible: 0 }, count: 0, future: date > today };
    });
    for (const t of state.transactions || []) {
      if (!String(t.date).startsWith(month)) continue;
      const d = days[+t.date.slice(8, 10) - 1];
      if (!d) continue;
      const amt = +t.amount || 0;
      d.total += amt; d.count++;
      d.byType[typeOf.get(t.expenseId) || 'flexible'] += amt;
    }
    let run = 0;
    for (const d of days) { run += d.total; d.cumulative = d.future ? null : Math.round(run * 100) / 100; d.pace = Math.round(sm.target * d.day / n); }
    const past = days.filter(d => !d.future);
    const top = past.slice().sort((a, b) => b.total - a.total)[0];
    return { month, days, perDay: sm.target / n, target: sm.target, spent: sm.spent, average: past.length ? sm.spent / past.length : 0,
      noSpendDays: past.filter(d => d.total === 0).length, overDays: past.filter(d => d.total > sm.target / n * 1.05).length, biggest: top && top.total > 0 ? top : null };
  }

  function monthSummary(state, month, today) {
    today = today || localParts().date;
    month = month || today.slice(0, 7);
    const tx = (state.transactions || []).filter(t => String(t.date).startsWith(month));
    const items = targets(state).map(x => Object.assign(x, { spent: 0, count: 0 }));
    const byId = new Map(items.map(x => [x.id, x]));
    const other = { id: null, name: 'Uncategorised', type: 'flexible', owner: 'joint', budget: 0, target: 0, spent: 0, count: 0 };
    const byType = { essential: 0, lifestyle: 0, flexible: 0 };
    const byPerson = { a: 0, b: 0 };
    const byDay = {};
    for (const t of tx) {
      const it = byId.get(t.expenseId) || other;
      it.spent += +t.amount || 0; it.count++;
      byType[it.type] = (byType[it.type] || 0) + (+t.amount || 0);
      byPerson[t.by === 'b' ? 'b' : 'a'] += +t.amount || 0;
      byDay[t.date] = (byDay[t.date] || 0) + (+t.amount || 0);
    }
    const all = other.count ? items.concat(other) : items;
    all.forEach(x => { x.spent = round2(x.spent); x.pct = x.target ? x.spent / x.target : (x.spent ? Infinity : 0); x.status = status(x.spent, x.target); });
    const target = items.reduce((s, x) => s + x.target, 0);
    const spent = round2(all.reduce((s, x) => s + x.spent, 0));
    const dim = daysInMonth(month);
    const isCurrent = today.slice(0, 7) === month;
    const day = isCurrent ? +today.slice(8, 10) : (month < today.slice(0, 7) ? dim : 0);
    const elapsed = day / dim;
    const daysLeft = isCurrent ? dim - day + 1 : 0;
    return {
      month, items: all, spent, target: round2(target), left: round2(target - spent),
      pace: elapsed, expectedByNow: round2(target * elapsed),
      projected: elapsed > 0 ? round2(spent / elapsed) : 0,
      perDayLeft: daysLeft ? round2(Math.max(0, target - spent) / daysLeft) : 0,
      daysLeft, byType, byPerson, byDay, count: tx.length,
      status: spent > target ? 'critical' : spent > target * Math.max(elapsed, 0.05) * 1.1 ? 'warning' : 'good'
    };
  }

  // Which alert thresholds (80%, 100%) a new entry pushed an item past.
  function crossedThresholds(beforeSpent, afterSpent, target) {
    if (!(target > 0)) return [];
    // A bill paid in full in one go is not an alert; a jump past 100% reports only the 100%.
    if (Math.abs(afterSpent - target) <= Math.max(0.5, target * 0.005)) return [];
    const hit = [0.8, 1].filter(t => beforeSpent < t * target && afterSpent >= t * target);
    return hit.includes(1) ? [1] : hit;
  }

  // Consecutive days (ending today, or yesterday if nothing yet today) with an entry.
  function streak(state, today) {
    today = today || localParts().date;
    const days = new Set((state.transactions || []).map(t => t.date));
    let d = days.has(today) ? today : shiftDate(today, -1);
    let n = 0;
    while (days.has(d)) { n++; d = shiftDate(d, -1); }
    return n;
  }

  /* ---------- paydays: any one or two days of the month ---------- */

  // "15,30" -> [15, 30]. 31 (or a day the month doesn't have) means the month's last day.
  function paydayList(value) {
    const days = [...new Set(String(value == null ? '' : value).split(/[^0-9]+/).map(Number).filter(d => d >= 1 && d <= 31))].sort((a, b) => a - b).slice(0, 2);
    return days.length ? days : [31];
  }

  function paydayLabel(d) {
    if (d >= 31) return 'last day';
    const suffix = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
    return `${d}${suffix}`;
  }

  function paydaysText(value) {
    return paydayList(value).map(paydayLabel).join(' and ');
  }

  // Set one or two paydays; returns the stored string, or null if the input is invalid.
  function setPaydays(state, first, second) {
    const a = Math.round(+first), b = second == null || second === '' || +second === 0 ? null : Math.round(+second);
    if (!(a >= 1 && a <= 31) || (b != null && !(b >= 1 && b <= 31))) return null;
    const value = paydayList(b == null ? `${a}` : `${a},${b}`).join(',');
    state.settings = Object.assign({}, state.settings, { paydays: value });
    state.updatedAt = new Date().toISOString();
    return value;
  }

  // Next payday on or after today.
  function nextPayday(value, today) {
    today = today || localParts().date;
    for (let k = 0; k < 3; k++) {
      const [y, m] = today.slice(0, 7).split('-').map(Number);
      const t = y * 12 + (m - 1) + k;
      const month = `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
      for (const d of paydayList(value)) {
        const date = `${month}-${pad(Math.min(d, daysInMonth(month)))}`;
        if (date >= today) return { date, day: d, days: Math.round((Date.parse(date) - Date.parse(today)) / DAY) };
      }
    }
    return null;
  }

  // BIR due dates for freelancers: 1701Q (15 May, Aug, Nov), annual 1701 (15 Apr),
  // and 2551Q percentage tax (25 days after each quarter) on the graduated route.
  function freelanceDeadlines(today, method) {
    today = today || localParts().date;
    const y = +today.slice(0, 4);
    const out = [];
    for (const yr of [y, y + 1]) {
      out.push({ date: `${yr}-04-15`, form: '1701', what: `annual income tax return for ${yr - 1}` });
      out.push({ date: `${yr}-05-15`, form: '1701Q', what: `Q1 ${yr} income tax` });
      out.push({ date: `${yr}-08-15`, form: '1701Q', what: `Q2 ${yr} income tax` });
      out.push({ date: `${yr}-11-15`, form: '1701Q', what: `Q3 ${yr} income tax` });
      if (method === 'graduated') {
        out.push({ date: `${yr}-01-25`, form: '2551Q', what: `Q4 ${yr - 1} percentage tax` });
        out.push({ date: `${yr}-04-25`, form: '2551Q', what: `Q1 ${yr} percentage tax` });
        out.push({ date: `${yr}-07-25`, form: '2551Q', what: `Q2 ${yr} percentage tax` });
        out.push({ date: `${yr}-10-25`, form: '2551Q', what: `Q3 ${yr} percentage tax` });
      }
    }
    return out.filter(x => x.date >= today).sort((a, b) => a.date.localeCompare(b.date))
      .map(x => Object.assign(x, { days: Math.round((Date.parse(x.date) - Date.parse(today)) / DAY) }));
  }

  Object.assign(FP, { dailySpending,
    nextPayday, freelanceDeadlines,
    paydayList, paydayLabel, paydaysText, setPaydays,
    localParts, daysInMonth, shiftDate, weekKey, categorize, parseQuick, parseReceiptText, receiptPrompt,
    newTx, addTransaction, removeTransaction, mergeStates, targets, monthSummary, crossedThresholds, streak
  });
})(typeof globalThis.FP === 'object' ? globalThis.FP : (globalThis.FP = {}));

if (typeof module !== 'undefined') module.exports = globalThis.FP;
