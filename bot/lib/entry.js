// Entry forms for Discord: /entry opens a pre-filled form (a Discord modal) for any
// part of the plan; submitting it updates the household file, and the website picks
// the change up on its next sync. Pure functions: (store, input) -> modal / result.
const FP = require('./engine');
const msg = require('./messages');

const MODES = {
  spend: { label: 'Spending', emoji: '🧾' },
  goal: { label: 'Add to a goal', emoji: '🎯' },
  newgoal: { label: 'New goal', emoji: '➕' },
  editgoal: { label: 'Edit a goal', emoji: '✏️' },
  income: { label: 'Income', emoji: '💼' },
  budget: { label: 'Budget', emoji: '📋' },
  balances: { label: 'Balances / check-in', emoji: '🏦' },
  plan: { label: 'Plan settings', emoji: '⚙️' },
  about: { label: 'About us', emoji: '👥' }
};

const TYPES = { e: 'essential', essential: 'essential', l: 'lifestyle', lifestyle: 'lifestyle', protected: 'lifestyle', f: 'flexible', flexible: 'flexible' };
const WORK = { employed: 'employed', employee: 'employed', self: 'self', 'self-employed': 'self', freelancer: 'self', voluntary: 'voluntary', ofw: 'ofw', kasambahay: 'kasambahay' };

const peso = x => Math.round((+x || 0) * 100) / 100;
const fmt = x => (Math.round((+x || 0) * 100) / 100).toString();
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const names = s => FP.person(s).names;
const isCouple = s => !!(s.household && s.household.couple);

// "₱25,000", "25k", "25000.50" -> number; null if not a number
function num(text) {
  const t = String(text == null ? '' : text).trim().toLowerCase().replace(/[₱,\s]|php|p(?=\d)/g, '');
  if (!t) return null;
  const m = t.match(/^(-?\d+(?:\.\d+)?)(k)?$/);
  return m ? parseFloat(m[1]) * (m[2] ? 1000 : 1) : null;
}

function ownerFrom(text, s) {
  const t = String(text || '').trim().toLowerCase();
  if (!t || /^(shared|joint|both|ours?|together|us|me)$/.test(t)) return 'joint';
  const [a, b] = names(s).map(n => n.toLowerCase());
  if (t === 'a' || t === a) return 'a';
  if (t === 'b' || t === b) return 'b';
  return null;
}
const ownerName = (o, s) => (o === 'a' ? names(s)[0] : o === 'b' ? names(s)[1] : 'shared');

// One text input row. style 1 = short, 2 = paragraph.
function input(id, label, { value, placeholder, style = 1, required = false, max = 100 } = {}) {
  const c = { type: 4, custom_id: id, label: clip(label, 45), style, required, max_length: max };
  if (value != null && value !== '') c.value = clip(value, max);
  if (placeholder) c.placeholder = clip(placeholder, 100);
  return { type: 1, components: [c] };
}

/* ---------- templates (the editable "pretext") ---------- */

function budgetTemplate(s) {
  const lines = (s.expenses || []).map(e => `${e.name} | ${fmt(e.monthly)} | ${e.type} | ${ownerName(e.owner || 'joint', s)}`);
  return lines.join('\n');
}

// Grouped under headings for a couple: shared accounts, then each partner's own money.
// A new account typed under a heading belongs to that owner.
function balancesTemplate(s) {
  const line = a => `${a.name}: ${fmt(a.balance)}`;
  if (!isCouple(s)) return (s.accounts || []).map(line).join('\n');
  const [na, nb] = names(s);
  return [['joint', '# Shared'], ['a', `# ${na}'s own`], ['b', `# ${nb}'s own`]]
    .map(([o, h]) => [h, ...(s.accounts || []).filter(a => (a.owner || 'joint') === o).map(line)].join('\n')).join('\n');
}

// "Name | amount | type | whose" per line. Amount 0 or "remove" removes the item.
function parseBudget(text, s) {
  const out = { add: [], update: [], remove: [], errors: [] };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split('|').map(x => x.trim());
    const name = parts[0];
    if (!name) continue;
    const existing = (s.expenses || []).find(e => e.name.toLowerCase() === name.toLowerCase());
    if (/^(remove|delete|x)$/i.test(parts[1] || '') || num(parts[1]) === 0) {
      if (existing) out.remove.push(existing);
      continue;
    }
    const amount = num(parts[1]);
    if (amount == null || amount < 0) { out.errors.push(`"${line}": the amount isn't a number`); continue; }
    const type = parts[2] ? TYPES[parts[2].toLowerCase()] : (existing ? existing.type : 'flexible');
    if (!type) { out.errors.push(`"${line}": type should be essential, lifestyle or flexible`); continue; }
    const owner = parts[3] ? ownerFrom(parts[3], s) : (existing ? existing.owner || 'joint' : 'joint');
    if (!owner) { out.errors.push(`"${line}": whose should be shared, ${names(s).join(' or ')}`); continue; }
    const item = { name, monthly: peso(amount), type, owner };
    if (existing) {
      if (existing.monthly !== item.monthly || existing.type !== type || (existing.owner || 'joint') !== owner) out.update.push(Object.assign({ id: existing.id }, item));
    } else out.add.push(item);
  }
  return out;
}

// "Account name: balance" per line.
function parseBalances(text, s) {
  const out = { update: [], add: [], errors: [] };
  const [na, nb] = names(s).map(x => String(x).toLowerCase());
  let owner = 'joint';
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#')) {
      const h = line.slice(1).trim().toLowerCase();
      owner = nb && h.startsWith(nb) ? 'b' : na && h.startsWith(na) ? 'a' : 'joint';
      continue;
    }
    if (!line) continue;
    const i = line.lastIndexOf(':');
    if (i < 1) { out.errors.push(`"${line}": use "Account name: balance"`); continue; }
    const name = line.slice(0, i).trim();
    const amount = num(line.slice(i + 1));
    if (amount == null || amount < 0) { out.errors.push(`"${line}": the balance isn't a number`); continue; }
    const existing = (s.accounts || []).find(a => a.name.toLowerCase() === name.toLowerCase());
    if (existing) { if (existing.balance !== amount) out.update.push({ id: existing.id, name: existing.name, from: existing.balance, to: peso(amount) }); }
    else out.add.push({ name, balance: peso(amount), owner });
  }
  return out;
}

/* ---------- modals ---------- */

function personFields(s, who) {
  return who === 'b' ? Object.assign({}, s.partner || {}) : Object.assign({}, s.profile, s.income);
}

function buildModal(mode, store, { who = 'a', today } = {}) {
  const s = store.state;
  today = today || FP.localParts(new Date(), store.meta.timezone).date;
  const id = `entry:${mode}:${who}`;
  const n = names(s);
  const goalNames = FP.sortedGoals(s).map(g => g.name);
  const itemsHint = (s.expenses || []).slice(0, 6).map(e => e.name).join(', ');
  switch (mode) {
    case 'spend':
      return { custom_id: id, title: 'Log spending', components: [
        input('amount', 'Amount (₱)', { required: true, placeholder: '120', max: 20 }),
        input('note', 'What was it', { placeholder: 'Jollibee lunch', max: 80 }),
        input('item', 'Budget item (blank = guess from "what")', { placeholder: itemsHint || 'Groceries', max: 80 }),
        input('date', 'Date (YYYY-MM-DD)', { value: today, max: 10, required: true }),
        input('by', isCouple(s) ? `Paid by (${n.join(' or ')})` : 'Paid by', { value: n[who === 'b' ? 1 : 0], max: 40 })
      ] };
    case 'goal':
      return { custom_id: id, title: 'Add money to a goal', components: [
        input('goal', 'Goal', { value: goalNames[0] || '', placeholder: goalNames.join(', ') || 'Japan trip', required: true, max: 60 }),
        input('amount', 'Amount (₱, negative to take out)', { required: true, placeholder: '2000', max: 20 }),
        input('date', 'Date (YYYY-MM-DD)', { value: today, max: 10, required: true })
      ] };
    case 'editgoal': {   // normally a goal is picked first (goalPicker); this opens the top one
      const g = FP.sortedGoals(s)[0];
      return g ? editGoalModal(store, g.id) : null;
    }
    case 'newgoal':
      return { custom_id: id, title: 'New savings goal', components: [
        input('name', 'What for', { required: true, placeholder: 'Japan trip', max: 40 }),
        input('target', 'Target (₱)', { required: true, placeholder: '150000', max: 20 }),
        input('date', 'By (YYYY-MM)', { value: FP.addMonths(today, 12), max: 7 }),
        input('saved', 'Already saved (₱)', { value: '0', max: 20 }),
        input('owner', isCouple(s) ? `For (both, ${n.join(', ')})` : 'For', { value: isCouple(s) ? 'both' : 'me', max: 40 })
      ] };
    case 'income': {
      const p = personFields(s, who);
      const work = (p.residency === 'local' || !p.residency ? 'employed' : p.residency) + (p.minimumWage ? ', minimum wage' : '');
      return { custom_id: id, title: clip(`Income: ${n[who === 'b' ? 1 : 0]}`, 45), components: [
        input('salary', 'Monthly basic salary (₱)', { value: fmt((+p.salary || 0) / 12), required: true, max: 20 }),
        input('allow', 'Non-taxable allowances per month (₱)', { value: fmt(p.nonTaxableMonthly), max: 20 }),
        input('bonus', '13th month and bonuses per year (₱)', { value: fmt(p.bonus), max: 20 }),
        input('other', 'Other taxable income per year (₱)', { value: fmt(p.otherIncome), max: 20 }),
        input('work', 'Work type', { value: work, placeholder: 'employed / self / voluntary / ofw / kasambahay, + "minimum wage"', max: 60 })
      ] };
    }
    case 'budget':
      return { custom_id: id, title: 'Budget (edit the lines)', components: [
        input('lines', 'Name | ₱ per month | type | whose', {
          style: 2, max: 4000, required: true,
          value: budgetTemplate(s) || `Condo rent | 25000 | essential | shared\nGroceries | 12000 | essential | shared\nDining out | 6000 | lifestyle | shared`,
          placeholder: 'Type: essential, lifestyle or flexible. Amount 0 removes a line.'
        })
      ] };
    case 'balances':
      return { custom_id: id, title: 'Balances (monthly check-in)', components: [
        input('lines', 'Account: balance (₱, debts as amount owed)', {
          style: 2, max: 4000, required: true,
          value: balancesTemplate(s) || 'Digital bank savings: 0\nPayroll account: 0\nCredit card: 0',
          placeholder: 'One account per line. New names are added as cash accounts, under the heading they\'re typed below.'
        }),
        input('month', 'Check-in month (YYYY-MM)', { value: today.slice(0, 7), max: 7, required: true })
      ] };
    case 'plan': {
      const st = s.settings || {};
      return { custom_id: id, title: 'Plan settings', components: [
        input('trim', 'Trim flexible spending by (%)', { value: fmt(Math.round((st.flexTrimPct || 0) * 100)), max: 5 }),
        input('buffer', 'Keep as guilt-free money (% of surplus)', { value: fmt(Math.round((st.bufferPct || 0) * 100)), max: 5 }),
        input('ef', 'Emergency fund (months of spending)', { value: fmt(st.emergencyMonths || 6), max: 4 }),
        input('raise', 'Save this share of future raises (%)', { value: fmt(Math.round((st.raiseSavePct || 0) * 100)), max: 5 }),
        input('goals', 'Fund goals before PERA (yes/no)', { value: st.goalsFirst === false ? 'no' : 'yes', max: 3 })
      ] };
    }
    case 'about':
      return { custom_id: id, title: 'About us', components: [
        input('name1', 'Your name', { value: n[0], max: 24, required: true }),
        input('age1', 'Your age', { value: fmt(s.profile.age), max: 3 }),
        input('name2', 'Partner\'s name (blank if planning alone)', { value: isCouple(s) ? n[1] : '', max: 24 }),
        input('age2', 'Partner\'s age', { value: isCouple(s) ? fmt((s.partner || {}).age) : '', max: 3 }),
        input('retire', 'Retire when you are (age)', { value: fmt(s.profile.retireAge), max: 3 })
      ] };
    default:
      return null;
  }
}

// The panel /entry posts: one button per mode.
// Edit a goal: first pick which one (a dropdown), then a form filled in with it.
function goalPicker(store) {
  const s = store.state;
  const goals = FP.sortedGoals(s);
  if (!goals.length) return { content: 'No goals yet. Use **New goal** to add one.', ephemeral: true };
  return {
    content: '**Which goal do you want to change?**',
    ephemeral: true,
    components: [{ type: 1, components: [{
      type: 3, custom_id: 'editgoal', placeholder: 'Pick a goal',
      options: goals.slice(0, 25).map(g => ({ label: clip(g.name, 100), value: g.id, description: clip(`${msg.money(s, g.target)}${g.date ? ` by ${g.date}` : ''} · ${ownerName(g.owner || 'joint', s)}`, 100) }))
    }] }]
  };
}

function editGoalModal(store, goalId) {
  const s = store.state;
  const g = (s.goals || []).find(x => x.id === goalId);
  if (!g) return null;
  const n = names(s);
  return { custom_id: `entry:editgoal:${g.id}`, title: clip(`Edit goal: ${g.name}`, 45), components: [
    input('name', 'Name', { value: g.name, required: true, max: 40 }),
    input('target', 'Target (₱)', { value: fmt(g.target), required: true, max: 20 }),
    input('date', 'By (YYYY-MM, blank = no date)', { value: g.date || '', max: 7 }),
    input('saved', 'Saved before tracking (₱)', { value: fmt(g.startSaved || 0), max: 20 }),
    input('owner', isCouple(s) ? `For (both, ${n.join(', ')}), or type DELETE` : 'Type DELETE to remove this goal', { value: isCouple(s) ? ownerName(g.owner || 'joint', s).replace('shared', 'both') : '', max: 40 })
  ] };
}

function panel() {
  const buttons = Object.entries(MODES).map(([k, m]) => ({ type: 2, style: k === 'spend' ? 1 : 2, label: m.label, emoji: { name: m.emoji }, custom_id: `entrybtn:${k}` }));
  return {
    content: '**What do you want to enter?** Each button opens a form filled in with your current numbers. Edit and submit; the website updates within about 20 seconds.',
    components: [{ type: 1, components: buttons.slice(0, 4) }, { type: 1, components: buttons.slice(4) }]
  };
}

/* ---------- applying a submitted form ---------- */

function applyModal(mode, f, store, ctx) {
  const s = store.state;
  const today = FP.localParts(ctx.now, store.meta.timezone).date;
  const who = ctx.who === 'b' ? 'b' : 'a';
  const bad = text => ({ reply: { content: text, ephemeral: true } });
  const done = (content, extra = {}) => {
    s.updatedAt = new Date().toISOString();
    store.save();
    return Object.assign({ reply: { content: content + '\n_Saved. The website updates within about 20 seconds._', ephemeral: extra.ephemeral !== false } }, extra.broadcast ? { broadcast: extra.broadcast } : {});
  };

  switch (mode) {
    case 'spend': {
      const amount = num(f.amount);
      if (!(amount > 0)) return bad('The amount should be a number above zero, like 120.');
      const date = /^\d{4}-\d{2}-\d{2}$/.test((f.date || '').trim()) && f.date.trim() <= today ? f.date.trim() : null;
      if (!date) return bad('Use a date like 2026-11-23, not in the future.');
      let expenseId = null;
      if (f.item && f.item.trim()) {
        const e = s.expenses.find(x => x.name.toLowerCase() === f.item.trim().toLowerCase()) || s.expenses.find(x => x.name.toLowerCase().includes(f.item.trim().toLowerCase()));
        expenseId = e ? e.id : ((FP.categorize(f.item, s.expenses) || {}).id || null);
      }
      if (!expenseId && f.note) expenseId = (FP.categorize(f.note, s.expenses) || {}).id || null;
      const by = ownerFrom(f.by, s);
      const { logEntry } = require('./commands');
      const r = logEntry(store, { amount, expenseId, note: (f.note || '').trim(), by: by === 'b' ? 'b' : by === 'a' ? 'a' : who, date, source: 'discord' }, ctx);
      r.reply.content += '\n_The website updates within about 20 seconds._';
      return r;
    }
    case 'goal': {
      const g = FP.findGoal(s, f.goal);
      if (!g) return bad(`No goal called "${f.goal}". Your goals: ${FP.sortedGoals(s).map(x => x.name).join(', ') || 'none yet (use New goal)'}.`);
      const amount = num(f.amount);
      if (!amount) return bad('The amount should be a number, like 2000 (or -500 to take money out).');
      const date = /^\d{4}-\d{2}-\d{2}$/.test((f.date || '').trim()) && f.date.trim() <= today ? f.date.trim() : today;
      const r = FP.addToGoal(s, g.id, amount, { by: who, date, source: 'discord' });
      store.meta.sent[`seen:${r.tx.id}`] = new Date().toISOString();
      return done(msg.goalAdded(s, g, r, today), { ephemeral: false, broadcast: r.milestones.map(m => msg.goalMilestone(s, g, m)) });
    }
    case 'newgoal': {
      const name = (f.name || '').trim();
      const target = num(f.target);
      if (!name || !(target > 0)) return bad('Give the goal a name and a target above zero.');
      const date = (f.date || '').trim();
      if (date && !/^\d{4}-\d{2}$/.test(date)) return bad('"By" should look like 2027-12.');
      const owner = ownerFrom(f.owner, s) || 'joint';
      const g = FP.addGoal(s, { name, target: peso(target), date: date || null, startSaved: Math.max(0, num(f.saved) || 0), owner });
      const st = FP.goalStatus(s, g, today, 0);
      return done(`🎯 New goal **${name}**: ${msg.money(s, target)}${date ? ` by ${date}` : ''}. ${st.requiredMonthly ? `That needs about **${msg.money(s, st.requiredMonthly)}/month**; the plan sets it aside in priority order.` : ''}`, { ephemeral: false });
    }
    case 'editgoal': {
      const g = (s.goals || []).find(x => x.id === ctx.who);   // the goal id rides in the form's id
      if (!g) return bad('That goal no longer exists.');
      if (/^\s*delete\s*$/i.test(f.owner || '')) {
        FP.removeGoal(s, g.id);
        return done(`🗑️ Deleted the goal **${g.name}**.`, { ephemeral: false });
      }
      const name = (f.name || '').trim();
      const target = num(f.target);
      if (!name || !(target > 0)) return bad('Give the goal a name and a target above zero.');
      const date = (f.date || '').trim();
      if (date && !/^\d{4}-\d{2}$/.test(date)) return bad('"By" should look like 2027-12, or leave it blank.');
      const saved = num(f.saved);
      if (f.saved && f.saved.trim() && (saved == null || saved < 0)) return bad('"Saved before tracking" should be a number, like 5000.');
      let owner = g.owner || 'joint';
      if (isCouple(s) && (f.owner || '').trim()) {
        owner = ownerFrom(f.owner, s);
        if (!owner) return bad(`"For" should be both, ${names(s).join(' or ')}, or DELETE.`);
      }
      const before = { name: g.name, target: g.target, date: g.date || null, owner: g.owner || 'joint' };
      Object.assign(g, { name, target: peso(target), date: date || null, startSaved: Math.max(0, saved || 0), owner });
      const changes = [];
      if (before.name !== g.name) changes.push(`renamed from ${before.name}`);
      if (before.target !== g.target) changes.push(`target ${msg.money(s, before.target)} → ${msg.money(s, g.target)}`);
      if (before.date !== g.date) changes.push(g.date ? `by ${g.date}` : 'no target date');
      if (before.owner !== g.owner) changes.push(`now for ${ownerName(g.owner, s)}`);
      const st = FP.goalStatus(s, g, today, 0);
      return done(`✏️ **${g.name}** updated${changes.length ? `: ${changes.join(', ')}` : ''}. ${st.requiredMonthly ? `It needs about **${msg.money(s, st.requiredMonthly)}/month**.` : ''}`, { ephemeral: false });
    }
    case 'income': {
      const salary = num(f.salary);
      if (salary == null || salary < 0) return bad('Monthly basic salary should be a number, like 60000.');
      const allow = num(f.allow) || 0, bonus = num(f.bonus) || 0, other = num(f.other) || 0;
      const workText = String(f.work || '').toLowerCase();
      const typeKey = Object.keys(WORK).find(k => workText.includes(k));
      const target = who === 'b' ? (s.partner = s.partner || {}) : null;
      const set = (k, v) => { if (target) target[k] = v; else if (['salary', 'bonus', 'otherIncome', 'nonTaxableMonthly'].includes(k)) s.income[k] = v; else s.profile[k] = v; };
      set('salary', peso(salary * 12)); set('nonTaxableMonthly', peso(allow)); set('bonus', peso(bonus)); set('otherIncome', peso(other));
      if (typeKey) set('residency', WORK[typeKey]);
      set('minimumWage', /minimum/.test(workText));
      const slip = FP.phPayslip(FP.members(FP.person(s))[who === 'b' ? 1 : 0].person);
      return done(`💼 Income updated for **${names(s)[who === 'b' ? 1 : 0]}**. Monthly payslip: basic ${msg.money(s, slip.basic, 2)}, SSS ${msg.money(s, slip.sss, 2)}, PhilHealth ${msg.money(s, slip.philhealth, 2)}, Pag-IBIG ${msg.money(s, slip.pagibig, 2)}, tax ${msg.money(s, slip.withholding, 2)}, **net ${msg.money(s, slip.net, 2)}**.`);
    }
    case 'budget': {
      const r = parseBudget(f.lines, s);
      if (r.errors.length && !r.add.length && !r.update.length && !r.remove.length) return bad(`Nothing changed:\n• ${r.errors.slice(0, 5).join('\n• ')}`);
      for (const u of r.update) Object.assign(s.expenses.find(e => e.id === u.id), u);
      for (const a of r.add) s.expenses.push(Object.assign({ id: FP.newId() }, a));
      const removed = new Set(r.remove.map(e => e.id));
      s.expenses = s.expenses.filter(e => !removed.has(e.id));
      const total = s.expenses.reduce((a, e) => a + (+e.monthly || 0), 0);
      const parts = [];
      if (r.add.length) parts.push(`added ${r.add.map(x => x.name).join(', ')}`);
      if (r.update.length) parts.push(`updated ${r.update.map(x => x.name).join(', ')}`);
      if (r.remove.length) parts.push(`removed ${r.remove.map(x => x.name).join(', ')}`);
      return done(`📋 Budget ${parts.join('; ') || 'unchanged'}. Total **${msg.money(s, total)}/month**.${r.errors.length ? `\nSkipped:\n• ${r.errors.slice(0, 5).join('\n• ')}` : ''}`);
    }
    case 'balances': {
      const month = (f.month || '').trim();
      if (!/^\d{4}-\d{2}$/.test(month)) return bad('Check-in month should look like 2026-11.');
      const r = parseBalances(f.lines, s);
      if (r.errors.length && !r.update.length && !r.add.length) return bad(`Nothing changed:\n• ${r.errors.slice(0, 5).join('\n• ')}`);
      const before = FP.balances(s).netWorth;
      for (const u of r.update) s.accounts.find(a => a.id === u.id).balance = u.to;
      for (const a of r.add) s.accounts.push({ id: FP.newId(), name: a.name, kind: 'cash', balance: a.balance, rate: 0, owner: a.owner || 'joint' });
      const b = FP.balances(s);
      const sm = FP.monthSummary(s, month, today);
      s.snapshots = (s.snapshots || []).filter(x => x.date !== month);
      const snap = FP.snapshotFor(s, month, Object.assign({ essential: 0, lifestyle: 0, flexible: 0 }, sm.count ? sm.byType : {}));
      s.snapshots.push(snap);
      s.snapshots.sort((x, y) => x.date.localeCompare(y.date));
      const diff = b.netWorth - before;
      const split = isCouple(s) ? `\nShared ${msg.money(s, snap.byOwner.joint)} · ${names(s)[0]} ${msg.money(s, snap.byOwner.a)} · ${names(s)[1]} ${msg.money(s, snap.byOwner.b)}` : '';
      return done(`🏦 Check-in for ${month} saved. Net worth **${msg.money(s, b.netWorth)}** (${diff >= 0 ? '+' : ''}${msg.money(s, diff)} from the balances before).${split}${r.add.length ? ` New accounts: ${r.add.map(a => a.name).join(', ')} (as cash; change the type on the website).` : ''}${r.errors.length ? `\nSkipped:\n• ${r.errors.slice(0, 5).join('\n• ')}` : ''}`, { ephemeral: false });
    }
    case 'plan': {
      const st = s.settings = s.settings || {};
      const pct = (v, lo, hi) => { const x = num(v); return x == null ? null : Math.max(lo, Math.min(hi, x)) / 100; };
      const trim = pct(f.trim, 0, 50), buffer = pct(f.buffer, 0, 50), raise = pct(f.raise, 0, 100), ef = num(f.ef);
      if (trim != null) st.flexTrimPct = trim;
      if (buffer != null) st.bufferPct = buffer;
      if (raise != null) st.raiseSavePct = raise;
      if (ef != null) st.emergencyMonths = Math.max(0, Math.min(24, Math.round(ef)));
      if (f.goals) st.goalsFirst = !/^n/i.test(f.goals.trim());
      const plan = FP.buildPlan(s);
      const invested = plan.taxPlan.voluntaryTotal + plan.allocs.reduce((a, x) => a + x.amount, 0);
      return done(`⚙️ Plan updated: trim flexible ${Math.round(st.flexTrimPct * 100)}%, guilt-free ${Math.round(st.bufferPct * 100)}%, ${st.emergencyMonths} months emergency fund, save ${Math.round(st.raiseSavePct * 100)}% of raises, goals ${st.goalsFirst === false ? 'after' : 'before'} PERA. The plan now puts **${msg.money(s, invested / 12)}/month** to work.`);
    }
    case 'about': {
      const n1 = (f.name1 || '').trim(), n2 = (f.name2 || '').trim();
      if (!n1) return bad('Your name is needed.');
      s.household = s.household || { names: ['You', 'Partner'], split: 'leftover' };
      s.household.names = [n1.slice(0, 24), (n2 || s.household.names[1] || 'Partner').slice(0, 24)];
      s.household.couple = !!n2;
      const a1 = num(f.age1), a2 = num(f.age2), ra = num(f.retire);
      if (a1 > 0 && a1 < 100) s.profile.age = Math.round(a1);
      if (n2 && a2 > 0 && a2 < 100) { s.partner = s.partner || FP.partnerDefaults('PH'); s.partner.age = Math.round(a2); }
      if (ra > 0 && ra < 90) s.profile.retireAge = Math.round(ra);
      return done(`👥 Saved: ${n2 ? `${n1} (${s.profile.age}) and ${n2} (${s.partner.age})` : `${n1} (${s.profile.age}), planning alone`}, retiring at ${s.profile.retireAge}.`);
    }
    default:
      return bad('Unknown form.');
  }
}

module.exports = { MODES, buildModal, applyModal, panel, parseBudget, parseBalances, budgetTemplate, balancesTemplate, num, goalPicker, editGoalModal };
