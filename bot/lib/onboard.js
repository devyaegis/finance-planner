// First-run setup as a plain chat in the channel: the bot asks one question at a
// time and fills in the household from the answers (no forms, no AI). Pure functions
// over the store: start(), answer(); the Discord side just relays messages.
const FP = require('./engine');
const msg = require('./messages');
const charts = require('./charts');

const STEPS = ['who', 'names', 'ages', 'income_a', 'income_b', 'paydays', 'expenses', 'accounts', 'goals'];

const num = t => { const m = String(t).replace(/[₱,]/g, '').match(/(\d+(?:\.\d+)?)\s*(k|m)?\b/i); return m ? parseFloat(m[1]) * (m[2] ? (m[2].toLowerCase() === 'k' ? 1e3 : 1e6) : 1) : null; };
const isSkip = t => /^(skip|none|wala|no|n\/a|-|later)$/i.test(String(t).trim());
const words = t => String(t).toLowerCase();

// Budget lines: "rent 18000", "18000 rent", "groceries 12k @Lea"
const TYPE_WORDS = [
  ['essential', /rent|mortgage|amortization|condo|apartment|house|groceries|grocery|palengke|market|food|electric|meralco|water|internet|wifi|pldt|globe|converge|phone|load|postpaid|transport|jeep|grab|gas|fuel|commute|insurance|hmo|medical|medicine|tuition|school|family|parents|allowance|padala|baby|child|kids|loan|debt|utang|association|dues|helper|yaya|kasambahay|laundry/],
  ['lifestyle', /dining|dinner|restaurant|eat out|date|travel|trip|vacation|gym|fitness|yoga|pilates|dance|hobby|church|tithe|donation|gift|pet|coffee|salon|haircut|spa|massage/],
  ['flexible', /shopping|clothes|shoes|delivery|foodpanda|grabfood|subscription|netflix|spotify|disney|youtube|games|gaming|entertainment|movie|concert|alcohol|drinks|bar|online|shopee|lazada|gadget|misc|others?/]
];
function classify(name) {
  const n = words(name);
  for (const [type, re] of TYPE_WORDS) if (re.test(n)) return type;
  return 'flexible';
}

const reEsc = x => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function ownerIn(text, s) {
  const t = words(text);
  const [a, b] = FP.person(s).names.map(x => reEsc(x.toLowerCase()));
  if (s.household && s.household.couple) {
    if (new RegExp(`(@|\\bfor |\\()${b}\\b`).test(t)) return 'b';
    if (new RegExp(`(@|\\bfor |\\()${a}\\b`).test(t)) return 'a';
  }
  return 'joint';
}
const stripOwner = (text, s) => FP.person(s).names.reduce((t, n) => t.replace(new RegExp(`(@|\\bfor\\s+|\\()${reEsc(n)}\\)?`, 'ig'), ''), text).replace(/\b(for )?(both|us|shared|together)\b/ig, '').trim();

function lines(text) {
  return String(text || '').split(/\r?\n|;|,(?![0-9]{3})/).map(l => l.trim()).filter(Boolean);
}

// "rent 18000" -> { name: 'rent', amount: 18000 }
function nameAmount(line) {
  // The amount is a standalone number ("MP2" or "3pcs" don't count); "12k" means 12,000.
  const clean = line.replace(/₱/g, ' ');
  const re = /(^|[^\p{L}\d.,])(\d[\d,]*(?:\.\d+)?)(\s*[km])?(?![\p{L}\d])/giu;
  const m = re.exec(clean);
  if (!m) return null;
  const unit = (m[3] || '').trim().toLowerCase();
  const amount = parseFloat(m[2].replace(/,/g, '')) * (unit === 'k' ? 1e3 : unit === 'm' ? 1e6 : 1);
  const start = m.index + m[1].length;
  const name = `${clean.slice(0, start)} ${clean.slice(start + m[2].length + (m[3] || '').length)}`.replace(/\s+/g, ' ').trim();
  return name && amount > 0 ? { name, amount } : null;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function goalDate(text, today) {
  const t = words(text);
  let m = t.match(/\b(20\d\d)-(\d\d)\b/);
  if (m) return `${m[1]}-${m[2]}`;
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(20\d\d)\b/);
  if (m) return `${m[2]}-${String(MONTHS[m[1]]).padStart(2, '0')}`;
  m = t.match(/\bin\s+(\d+)\s*(months?|years?|yrs?)\b/);
  if (m) return FP.addMonths(today, (+m[1]) * (/y/.test(m[2]) ? 12 : 1));
  m = t.match(/\b(?:by|end of|year)\s+(20\d\d)\b/);
  if (m) return `${m[1]}-12`;
  return null;
}
const stripDate = t => t.replace(/\b(by|in|end of)\s+.*$/i, '').replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*20\d\d\b/ig, '').replace(/\b20\d\d-\d\d\b/g, '').trim();

/* ---------- questions ---------- */

function question(step, s) {
  const n = FP.person(s).names;
  const couple = !!(s.household && s.household.couple);
  switch (step) {
    case 'who': return '👋 **Hi! I\'m Surplus.** I\'ll help you track spending, plan savings and reach your goals. Let\'s set things up. It takes about 3 minutes; reply in this channel, and type `skip` to skip anything.\n\n**Is this just for you, or for the two of you?** Reply `just me` or `couple`.';
    case 'names': return couple ? '**What are your names?** e.g. `Rico and Lea` (you first).' : '**What\'s your name?**';
    case 'ages': return couple ? `**How old are you?** e.g. \`31 and 29\` (${n[0]} first). Used for retirement planning.` : '**How old are you?** Used for retirement planning.';
    case 'income_a':
    case 'income_b': {
      const who = step === 'income_a' ? n[0] : n[1];
      return `**What's ${couple ? `${who}'s` : 'your'} monthly basic salary?** e.g. \`60000\`. If ${couple ? 'they also freelance' : 'you also freelance'}, add it: \`60000 freelance 25000\`. For other work types say so: \`self-employed 40000\`, \`ofw 80000\`, \`minimum wage 15000\`. (13th month is assumed to be one month's salary.)`;
    }
    case 'paydays': return '**When do you get paid?** e.g. `15 and 30`, `10 and 25`, or `30` if once a month (`last` = last day).';
    case 'expenses': return '**What do you spend each month?** One per line, name and amount:\n```\nrent 18000\ngroceries 12000\nelectricity and internet 5000\ntransport 4000\ndining out 5000\nshopping 3000\n```\nI\'ll sort them into essential, lifestyle and flexible.' + (couple ? ` Add \`@${n[1]}\` for something only one of you pays for.` : '') + ' You can paste a few now and add more later.';
    case 'accounts': return '**What savings and debts do you have?** One per line, e.g.\n```\nBDO savings 50000\nGCash 3000\nPag-IBIG MP2 20000\ncredit card 12000 owed\n```\n(`skip` if you\'d rather add these later.)';
    case 'goals': return `**What are you saving for?** One per line, with a target and when: e.g.\n\`\`\`\nJapan trip 150000 by Dec 2027\n${couple ? `laptop 60000 for ${n[0]} in 10 months\n` : 'laptop 60000 in 10 months\n'}emergency fund 100000 by 2027\n\`\`\`${couple ? ' Goals are shared unless you add `for <name>`.' : ''}`;
    default: return '';
  }
}

function nextStep(step, s) {
  let i = STEPS.indexOf(step) + 1;
  if (STEPS[i] === 'income_b' && !(s.household && s.household.couple)) i++;
  return STEPS[i] || 'done';
}

/* ---------- applying answers ---------- */

function start(store, { userId, restart = false, confirmed = false } = {}) {
  if (restart && store.hasPlan() && !confirmed) {
    store.meta.onboard = { step: 'confirm', by: userId };
    store.save();
    return { content: '⚠️ Setting up again replaces your budget, accounts and goals (your spending log is kept). Type `yes` to start over, or `no` to keep everything.' };
  }
  const s = FP.blank('PH');
  s.updatedAt = new Date().toISOString();
  s.household.couple = false;
  s.isExample = false;
  if (restart) { s.transactions = store.state.transactions || []; s.goalTx = []; }
  store.state = s;
  store.meta.onboard = { step: 'who', by: userId };
  store.save();
  return { content: question('who', store.state) };
}

const active = store => !!(store.meta.onboard && store.meta.onboard.step && store.meta.onboard.step !== 'done');

function answer(store, text, { userId, now = new Date() } = {}) {
  const ob = store.meta.onboard;
  if (!ob) return null;
  const s = store.state;
  const t = String(text || '').trim();
  const today = FP.localParts(now, store.meta.timezone).date;
  const skip = isSkip(t);
  const say = (lead, step) => {
    ob.step = step;
    s.updatedAt = new Date().toISOString();
    store.save();
    if (step === 'done') return finish(store, lead, today);
    return { content: `${lead ? lead + '\n\n' : ''}${question(step, s)}` };
  };
  const again = hint => ({ content: `${hint}\n\n${question(ob.step, s)}` });

  switch (ob.step) {
    case 'confirm':
      if (/^(y|yes|oo|sige)$/i.test(t)) return start(store, { userId, restart: true, confirmed: true });
      ob.step = 'done'; store.save();
      return { content: 'OK, nothing changed.' };
    case 'who': {
      const couple = /couple|two|both|partner|wife|husband|gf|bf|kami|tayo|us\b|we\b/i.test(t);
      const single = /just me|me\b|solo|alone|myself|ako|single|^1$/i.test(t);
      if (!couple && !single && !skip) return again('Reply `just me` or `couple`.');
      s.household.couple = couple;
      return say(couple ? '💑 Great, planning for the two of you.' : '👍 Planning for you.', 'names');
    }
    case 'names': {
      if (skip) return say('', nextStep('names', s));
      const parts = t.split(/\s*(?:\band\b|&|,|\bat\b|\/)\s*/i).map(x => x.replace(/[^\p{L}\p{N} .'-]/gu, '').trim()).filter(Boolean);
      if (!parts.length) return again('I didn\'t catch a name.');
      s.household.names = [parts[0].slice(0, 24), (parts[1] || s.household.names[1] || 'Partner').slice(0, 24)];
      if (s.household.couple && !parts[1]) return again(`Got ${parts[0]}. What's your partner's name? Reply with both, e.g. \`${parts[0]} and Lea\`.`);
      // the person answering is partner A unless they've already said otherwise
      if (userId && !store.meta.people[userId]) store.meta.people[userId] = 'a';
      return say(`Nice to meet you, ${s.household.couple ? `${s.household.names[0]} and ${s.household.names[1]}` : s.household.names[0]}!`, 'ages');
    }
    case 'ages': {
      if (!skip) {
        const ages = (t.match(/\d{2}/g) || []).map(Number).filter(a => a >= 16 && a < 100);
        if (!ages.length) return again('Ages as numbers, please (or `skip`).');
        s.profile.age = ages[0];
        if (s.household.couple && ages[1]) s.partner.age = ages[1];
      }
      return say('', 'income_a');
    }
    case 'income_a':
    case 'income_b': {
      const target = ob.step === 'income_b' ? s.partner : null;
      if (!skip) {
        const tl = words(t);
        const freelance = (tl.match(/(?:freelance|sideline|raket|side ?job|business)\D*(\d[\d,]*(?:\.\d+)?\s*k?)/) || [])[1];
        const main = num(tl.replace(/(?:freelance|sideline|raket|side ?job|business)\D*\d[\d,]*(?:\.\d+)?\s*k?/, ''));
        if (main == null && freelance == null) return again('A monthly amount, please, e.g. `60000` or `60000 freelance 25000`.');
        const type = /self|freelancer only|business owner/.test(tl) ? 'self' : /\bofw\b|abroad|overseas/.test(tl) ? 'ofw' : /kasambahay|helper/.test(tl) ? 'kasambahay' : /voluntary/.test(tl) ? 'voluntary' : 'employed';
        const set = (k, v) => { if (target) target[k] = v; else if (['salary', 'bonus', 'freelanceGross'].includes(k)) s.income[k] = v; else s.profile[k] = v; };
        const monthly = main || 0;
        set('salary', Math.round(monthly * 12));
        set('bonus', type === 'employed' || type === 'kasambahay' ? Math.round(monthly) : 0);   // 13th month
        set('freelanceGross', freelance ? Math.round(num(freelance) * 12) : 0);
        set('residency', type);
        set('minimumWage', /minimum/.test(tl));
        if (target) target.nonTaxableMonthly = 0; else s.income.nonTaxableMonthly = 0;   // allowances: set later on the website
        if (target) { target.freelanceMethod = 'auto'; } else s.income.freelanceMethod = 'auto';
        const who = FP.members(FP.person(s))[ob.step === 'income_b' ? 1 : 0];
        const slip = FP.phPayslip(who.person);
        const extra = slip.freelance ? `, plus freelance ${msg.money(s, slip.freelance.monthly)}/month (set aside ${msg.money(s, slip.freelance.setAsideMonthly)}/month for BIR)` : '';
        const c = x => '₱' + (Math.round(x * 100) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });   // to the centavo, like the reference calculators
        return say(`💼 ${s.household.couple ? who.name + ': ' : ''}take-home pay **${c(slip.net)}/month** after SSS ${c(slip.sss)}, PhilHealth ${c(slip.philhealth)}, Pag-IBIG ${c(slip.pagibig)} and tax ${c(slip.withholding)}${extra}.`, nextStep(ob.step, s));
      }
      return say('', nextStep(ob.step, s));
    }
    case 'paydays': {
      if (!skip) {
        const days = (t.toLowerCase().replace(/last|end/g, '31').match(/\d{1,2}/g) || []).map(Number).filter(d => d >= 1 && d <= 31);
        if (!days.length) return again('Days of the month, e.g. `15 and 30` or `30`.');
        FP.setPaydays(s, days[0], days[1] || 0);
      }
      return say(`📅 Paydays: ${FP.paydaysText(s.settings.paydays)}.`, 'expenses');
    }
    case 'expenses': {
      if (!skip) {
        const added = [];
        for (const l of lines(t)) {
          const na = nameAmount(l);
          if (!na) continue;
          const owner = ownerIn(l, s);
          const name = stripOwner(na.name, s).replace(/^\w/, c => c.toUpperCase()) || 'Other';
          s.expenses.push({ id: FP.newId(), name, monthly: Math.round(na.amount), type: classify(name), owner });
          added.push(name);
        }
        if (!added.length) return again('One per line, a name and an amount, e.g. `rent 18000`.');
        const sp = FP.spending(s.expenses, 0);
        return say(`📋 Added ${added.length} item${added.length === 1 ? '' : 's'}: **${msg.money(s, sp.total / 12)}/month** (essential ${msg.money(s, sp.essential / 12)}, lifestyle ${msg.money(s, sp.lifestyle / 12)}, flexible ${msg.money(s, sp.flexible / 12)}).`, 'accounts');
      }
      return say('', 'accounts');
    }
    case 'accounts': {
      if (!skip) {
        const added = [];
        for (const l of lines(t)) {
          const na = nameAmount(l);
          if (!na) continue;
          const n = words(na.name);
          const debt = /card|loan|owe|owed|utang|debt|credit|due|bnpl|atome|billease|spaylater/.test(n);
          const kind = debt ? 'debt' : /mp2/.test(n) ? 'mp2' : /pera\b/.test(n) ? 'pera' : /pag-?ibig/.test(n) ? 'pagibig'
            : /uitf|stock|col\b|fund|invest|etf|crypto|bonds?|rtb/.test(n) ? 'brokerage' : /emergency|digital|maya|tonik|seabank|gotyme|cimb|high.?yield/.test(n) ? 'emergency' : 'cash';
          const name = na.name.replace(/\b(owed|owe|due)\b/ig, '').replace(/\s+/g, ' ').trim().replace(/^\w/, c => c.toUpperCase());
          const rate = debt ? (/card|credit/.test(n) ? 0.36 : 0.12) : 0;
          s.accounts.push({ id: FP.newId(), name, kind, balance: Math.round(na.amount), rate, owner: ownerIn(l, s) });
          added.push(name);
        }
        if (!added.length) return again('One per line, e.g. `BDO savings 50000` or `credit card 12000 owed`.');
        const b = FP.balances(s);
        return say(`🏦 Added ${added.join(', ')}. Net worth **${msg.money(s, b.netWorth)}**.`, 'goals');
      }
      return say('', 'goals');
    }
    case 'goals': {
      if (!skip) {
        const added = [];
        for (const l of lines(t)) {
          const na = nameAmount(stripDate(l) + ' ') || nameAmount(l);
          if (!na) continue;
          const owner = ownerIn(l, s);
          const name = stripOwner(stripDate(na.name), s).replace(/^\w/, c => c.toUpperCase()) || 'Goal';
          FP.addGoal(s, { name, target: Math.round(na.amount), date: goalDate(l, today) || FP.addMonths(today, 12), owner });
          added.push(name);
        }
        if (!added.length) return again('One per line, e.g. `Japan trip 150000 by Dec 2027`.');
        return say(`🎯 Goals: ${added.join(', ')}.`, 'done');
      }
      return say('', 'done');
    }
    default:
      return null;
  }
}

// Wrap-up: what the plan looks like now, with a chart, and what to do next.
function finish(store, lead, today) {
  const s = store.state;
  store.meta.onboard = { step: 'done' };
  store.save();
  const plan = FP.buildPlan(s);
  const invested = plan.taxPlan.voluntaryTotal + plan.allocs.reduce((a, x) => a + x.amount, 0);
  const goals = FP.goalsSummary(s, plan, today).goals;
  const couple = !!(s.household && s.household.couple);
  const lines2 = [
    lead,
    '✅ **All set.** Here\'s your plan:',
    plan.deficit > 0
      ? `• Spending is **${msg.money(s, plan.deficit / 12)}/month more** than take-home pay. Let's look for flexible items to trim.`
      : `• **${msg.money(s, invested / 12)}/month** can go to savings and goals while keeping essentials and lifestyle as they are, with ${msg.money(s, plan.buffer / 12)}/month left as guilt-free money.`,
    goals.length ? `• Goals: ${goals.map(g => `${g.name} ${g.onTrack ? 'on track' : 'needs ' + msg.money(s, g.requiredMonthly) + '/month'}`).join(', ')}` : '',
    '',
    '**What would you like to do now?**',
    '• Log spending: just type `jeep 13` or `lunch 120` here, or post a receipt photo',
    '• Add to a goal: `/goal`; see everything: `/today`, `/budget`, `/goals`',
    '• Change anything: `/entry` (income, budget, balances, goals, plan settings)',
    couple ? `• ${FP.person(s).names[1]}: run \`/iam\` once so your entries are yours` : '',
    '• Open the website: `/link` (only you see it)'
  ].filter(x => x !== '');
  const payload = { content: lines2.join('\n') };
  const img = charts.setup(s, today);
  if (img) payload.files = [img];
  return payload;
}

module.exports = { start, answer, active, question, classify, nameAmount, goalDate, STEPS };
