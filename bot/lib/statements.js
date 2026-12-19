// Bank and e-wallet statements, and the one door every uploaded document goes through.
// A PDF (locked ones are tried with every saved password), CSV or photo is read here, then
// sent on as a payslip or a statement depending on what it says. No AI: PDF text,
// CSV, or local OCR for photos. Locked files nobody has the password for wait in
// <data>/Statements/Locked/ and are opened as soon as the password is added on the PC.
const fs = require('fs');
const path = require('path');
const FP = require('./engine');
const msg = require('./messages');
const ocr = require('./ocr');
const payslips = require('./payslips');
const passwords = require('./passwords');

const isCsv = ({ mediaType = '', name = '' } = {}) => /csv|comma-separated/i.test(mediaType) || /\.csv$/i.test(name);
const DOC = /\.(pdf|csv|png|jpe?g|webp)$/i;

// The text of any document. Returns { text, via, kind } or { locked: true } or { error }.
async function readDocument(buffer, opts = {}) {
  if (isCsv(opts) || (!payslips.isPdf(buffer, opts) && /^[^\0]{0,400}(date|description|amount|balance)[^\0]*,/i.test(buffer.slice(0, 600).toString('utf8')) && !/^image\//.test(opts.mediaType || ''))) {
    return { text: buffer.toString('utf8'), via: 'csv' };
  }
  if (payslips.isPdf(buffer, opts)) {
    const tries = [null, ...(opts.password ? [opts.password] : []), ...passwords.load().map(x => x.password)];
    for (const password of tries) {
      try {
        const text = await payslips.pdfText(buffer, { password, maxPages: 40 });
        if (text.replace(/\s/g, '').length < 40) return { error: 'That PDF is a scan with no text in it. Send a screenshot of each page instead, or download the statement as CSV if your bank offers it.' };
        return { text, via: 'pdf', unlocked: !!password };
      } catch (e) {
        if (!e.locked) return { error: e.message };
      }
    }
    return { locked: true };
  }
  return { text: await (opts.ocr || ocr.ocrText)(buffer), via: 'ocr' };
}

const today = store => FP.localParts(new Date(), store.meta.timezone).date;
const accountName = st => `${st.bank || 'Bank'}${st.card ? ' card' : ''}${st.last4 ? ` ••${st.last4}` : ''}`;

function keep(dir, sub, name, buffer) {
  if (!dir || !buffer) return null;
  try {
    const to = path.join(dir, sub);
    fs.mkdirSync(to, { recursive: true });
    const file = path.join(to, String(name || 'statement').replace(/[^\w.\- ]+/g, '_').slice(0, 100));
    fs.writeFileSync(file, buffer, { mode: 0o600 });
    return file;
  } catch (e) { console.error('statement file:', e.message); return null; }
}

/**
 * Any uploaded document. Returns one of:
 *   { kind: 'payslip', r }      r as payslips.ingest returns
 *   { kind: 'statement', r }    r: { statement } | { duplicate } | { error }
 *   { locked: true, kept }      saved to Statements/Locked/ until the password is added
 *   { error }
 * opts: { mediaType, name, by, who, source, dir (Statements folder), payslipDir, text }
 */
async function handleDocument(store, buffer, opts = {}) {
  const doc = opts.text != null ? { text: opts.text, via: 'ocr' } : await readDocument(buffer, opts);
  if (doc.locked) return { locked: true, kept: opts.keepLocked === false ? null : keep(opts.dir, 'Locked', opts.name, buffer) };
  if (doc.error) return { error: doc.error };
  const text = doc.text;
  const asStatement = opts.want === 'statement' || doc.via === 'csv' || (opts.want !== 'payslip' && !FP.looksLikePayslip(text) && FP.looksLikeStatement(text));
  if (!asStatement) {
    if (opts.want !== 'payslip' && !FP.looksLikePayslip(text)) return { error: 'I couldn\'t tell what that is: it doesn\'t read like a payslip or a bank statement. For a statement, send the PDF or CSV from the bank or app.' };
    const r = await payslips.ingest(store, buffer, Object.assign({}, opts, { text, dir: opts.payslipDir }));
    if (r.slip) r.slip.via = doc.via;
    return { kind: 'payslip', r };
  }
  const read = doc.via === 'csv' ? FP.parseStatementCsv(text, opts.name) : FP.parseStatementText(text);
  if (!read.txns.length) return { error: 'That reads like a statement, but I couldn\'t find its transactions. If your bank or app offers a CSV download, send that instead.' };
  const s = store.state;
  const st = FP.newStatement(s, read, { source: opts.source || 'discord', file: opts.name, by: opts.by || 'a' });
  st.via = doc.via;
  const r = FP.addStatement(s, st);
  if (r.statement) {
    if (st.accountId) FP.linkStatementAccount(s, st.id, st.accountId, { today: today(store) });
    store.save();
    keep(opts.dir, path.join('Read', String(st.periodEnd || '').slice(0, 4) || 'undated'), `${st.periodEnd || 'undated'} ${accountName(st)} ${opts.name || ''}`.trim(), buffer);
  }
  return { kind: 'statement', r };
}

/* ---------- the Discord card ---------- */

const fmtDay = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : '?');

function card(store, id, { url } = {}) {
  const s = store.state;
  const st = (s.statements || []).find(x => x.id === id);
  if (!st) return { content: 'This statement was deleted.', components: [] };
  const m = (x, d = 0) => msg.money(s, x, d);
  const sum = FP.summarizeStatement(st);
  const t = sum.totals;
  const lines = [];
  lines.push(`🏦 **${accountName(st)}** · ${fmtDay(st.periodStart)} – ${fmtDay(st.periodEnd)}${st.periodEnd ? `, ${st.periodEnd.slice(0, 4)}` : ''} · ${st.confidence === 'high' ? '✅ balances check out' : st.confidence === 'medium' ? 'balances not cross-checked' : '⚠️ balances don\'t add up'}`);
  lines.push(`${st.opening != null ? `Opening ${m(st.opening)} → ` : ''}closing **${st.closing != null ? m(st.closing, 2) : 'not found'}** · ${st.card ? `spent ${m(st.moneyOut)} · paid ${m(st.moneyIn)}` : `in ${m(st.moneyIn)} · out ${m(st.moneyOut)}`} · ${st.txns.length} transactions`);
  const parts = [];
  if (sum.logged.length) parts.push(`✓ ${sum.logged.length} already logged (${m(t.logged)})`);
  if (sum.transfer.length) parts.push(`↔ ${sum.transfer.length} transfer${sum.transfer.length === 1 ? '' : 's'}, not counted (${m(t.transfer)})`);
  if (sum.salary.length) parts.push(`💰 pay ${m(t.salary)} (matches your payslip${sum.salary.length > 1 ? 's' : ''})`);
  if (sum.income.length) parts.push(`➕ other money in ${m(t.income)}`);
  if (parts.length) lines.push(parts.join(' · '));
  if (sum.fresh.length) {
    const byItem = new Map();
    for (const x of sum.fresh) { const n = ((s.expenses || []).find(e => e.id === x.expenseId) || {}).name || 'no item yet'; byItem.set(n, (byItem.get(n) || 0) + Math.abs(x.amount)); }
    const top = [...byItem.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, v]) => `${n} ${m(v)}`).join(' · ');
    lines.push(`🆕 **${sum.fresh.length} not logged yet, ${m(t.fresh)}**: ${top}`);
  } else if (sum.added.length) lines.push(`✅ ${sum.added.length} added to spending (${m(t.added)}).`);
  else lines.push('Nothing new to add: everything is logged already or isn\'t spending.');
  const acct = (s.accounts || []).find(a => a.id === st.accountId);
  if (acct) lines.push(st.balanceApplied ? `Account **${acct.name}**: balance set to ${m(acct.balance, 2)}, and the ${st.periodEnd ? new Date(`${st.periodEnd}T12:00:00`).toLocaleDateString('en', { month: 'long' }) : ''} net worth check-in saved.` : `Account **${acct.name}** (a newer statement already set its balance).`);
  else lines.push('Pick the Surplus account below, and its balance is set from this statement.');
  if ((st.notes || []).length) lines.push(`_${st.notes.join(' ')}_`);
  lines.push(`_Read from the ${st.via === 'csv' ? 'CSV' : st.via === 'pdf' ? 'PDF' : 'photo with OCR'}, no AI.${sum.fresh.length ? ' Add them all, or check them one by one in Surplus (Accounts).' : ''}_`);

  const components = [];
  if (!acct) {
    const options = (s.accounts || []).slice(0, 24).map(a => ({ label: a.name.slice(0, 100), value: a.id, description: `${(FP.ACCOUNT_KINDS[a.kind] || {}).label || a.kind} · ${m(+a.balance || 0)}`.slice(0, 100) }));
    options.unshift({ label: `New account: ${accountName(st)}`.slice(0, 100), value: 'new', description: st.card ? 'Added as a debt (credit card)' : 'Added as cash / checking' });
    components.push({ type: 1, components: [{ type: 3, custom_id: `stmt:acct:${id}`, placeholder: 'Which Surplus account is this?', options, min_values: 1, max_values: 1 }] });
  }
  const row = [];
  if (sum.fresh.length) {
    row.push({ type: 2, style: 3, label: `Add ${sum.fresh.length} to spending`, custom_id: `stmt:add:${id}` });
    row.push({ type: 2, style: 2, label: 'Not spending', custom_id: `stmt:skip:${id}` });
  }
  if (url) row.push({ type: 2, style: 5, label: 'Review in Surplus', url: `${url.replace(/\/+$/, '')}/#accounts` });
  row.push({ type: 2, style: 4, label: 'Delete', custom_id: `stmt:del:${id}` });
  components.push({ type: 1, components: row });
  return { content: lines.join('\n').slice(0, 1990), components };
}

function act(store, action, id, value, ctx = {}) {
  const s = store.state;
  const st = (s.statements || []).find(x => x.id === id);
  if (!st) return { reply: 'This statement was already deleted.' };
  if (action === 'acct') {
    FP.linkStatementAccount(s, id, value === 'new' ? null : value, { newName: value === 'new' ? accountName(st) : null, today: today(store) });
  } else if (action === 'add') {
    const r = FP.approveStatement(s, id, { by: ctx.by });
    store.save();
    const view = card(store, id, ctx);
    view.content += `\n✅ Added ${r.added.length} to spending (${msg.money(s, r.total)}).`;
    return { update: view };
  } else if (action === 'skip') {
    FP.setStatementStatus(s, id, st.txns.filter(t => t.status === 'new').map(t => t.id), 'skipped');
  } else if (action === 'del') {
    FP.removeStatement(s, id);
    store.save();
    return { update: { content: '🏦 Statement deleted (spending already added from it stays; undo those in Surplus if needed).', components: [] } };
  } else return { reply: 'Unknown action.' };
  store.save();
  return { update: card(store, id, ctx) };
}

/* ---------- the drop folder ---------- */
// <data>/Statements: PDFs and CSVs. Read ones move to Read/<year>/, locked ones to Locked/
// (retried whenever a password is added), unreadable ones to Unreadable/ with a note.

function folderFor(dataFile, env = process.env) {
  if (String(env.STATEMENT_DIR || '').toLowerCase() === 'off') return null;
  return env.STATEMENT_DIR || path.join(path.dirname(dataFile), 'Statements');
}

const RESERVED = new Set(['Read', 'Locked', 'Unreadable']);
const HOWTO = `Surplus reads bank and e-wallet statements dropped here (PDF, CSV, or a screenshot), about once a minute.

- Put files here, or in a subfolder you make (GCash/, Maya/, BPI/, Bepi/ ...). Subfolders are only for your own sorting.
- Each one shows up in Discord as a card: pick the Surplus account once (remembered per bank and card number),
  then Add to spending, or review them in the app under Accounts > Bank statements.
- Read files move to Read/<year>/. Password-protected PDFs wait in Locked/ until the password is saved on the PC:
    cd <finance-planner>/bot && node passwords.js add gcash
  Never put passwords in Discord or in this folder.
- Files Surplus can't read go to Unreadable/ with a .txt note saying why.
- The same statement twice is skipped (Read/duplicates/).
`;
function writeHowTo(dir) {
  const f = path.join(dir, 'README.txt');
  try { if (!fs.existsSync(f)) fs.writeFileSync(f, HOWTO); } catch (_) { /* read-only folder */ }
}

let scanning = false, lastPw = -1;
async function scanFolder(store, dir, { onDoc = () => {}, payslipDir = null, now = Date.now() } = {}) {
  if (scanning || !dir) return 0;
  scanning = true;
  let n = 0;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const pwAt = passwords.changedAt();
    writeHowTo(dir);
    // Files at the top, and one level of your own subfolders (GCash/, Maya/, Bepi/…): sorting is up to you.
    const files = [];
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (f.isFile() && DOC.test(f.name)) files.push(path.join(dir, f.name));
      else if (f.isDirectory() && !RESERVED.has(f.name) && !f.name.startsWith('.')) {
        try { for (const g of fs.readdirSync(path.join(dir, f.name), { withFileTypes: true })) if (g.isFile() && DOC.test(g.name)) files.push(path.join(dir, f.name, g.name)); }
        catch (_) { /* unreadable subfolder */ }
      }
    }
    if (pwAt !== lastPw) {   // passwords changed (or first run): try the locked ones again
      lastPw = pwAt;
      const locked = path.join(dir, 'Locked');
      if (fs.existsSync(locked)) files.push(...fs.readdirSync(locked).filter(f => DOC.test(f)).map(f => path.join(locked, f)));
    }
    for (const file of files) {
      const info = fs.statSync(file);
      const wasLocked = path.dirname(file) === path.join(dir, 'Locked');
      if (now - info.mtimeMs < 10000 && !wasLocked) continue;   // still being copied
      const sub = path.dirname(file) === dir || wasLocked ? '' : path.basename(path.dirname(file));
      const name = (sub ? `${sub} - ` : '') + path.basename(file);   // kept files say which subfolder they came from
      const r = await handleDocument(store, fs.readFileSync(file), { name, source: 'folder', dir: null, payslipDir });
      const move = (sub, note) => {
        const to = path.join(dir, sub); fs.mkdirSync(to, { recursive: true });
        const dest = path.join(to, name); fs.renameSync(file, dest);
        if (note) fs.writeFileSync(dest + '.txt', note + '\n');
      };
      if (r.locked) { if (!wasLocked) { move('Locked'); await onDoc({ locked: true, name }); } continue; }
      if (r.error) { move('Unreadable', r.error); await onDoc({ error: r.error, name }); continue; }
      const res = r.r;
      if (res.error) { move('Unreadable', res.error); await onDoc({ error: res.error, name }); continue; }
      if (res.duplicate) { move(path.join('Read', 'duplicates')); continue; }
      const st = res.statement;
      move(path.join('Read', st ? String(st.periodEnd || '').slice(0, 4) || 'undated' : 'payslips'));
      n++;
      await onDoc(Object.assign({ name, unlocked: wasLocked }, r.kind === 'statement' ? { statement: st } : { slip: res.slip }));
    }
  } catch (e) {
    console.error('statement folder:', e.message);
  } finally { scanning = false; }
  return n;
}

// The website's answer after reading an upload: what it was, where it now shows, or why it couldn't be read.
function webResult(r, { password, folder } = {}) {
  const peso = x => `₱${(+x || 0).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (r.locked) {
    return { ok: false, kind: 'locked', message: password ? 'That password didn\'t open it. Check it and try again.'
      : `It's password-protected. Type its password to open it this once${folder ? ', or save it on the PC (node passwords.js add <bank>) so it opens by itself next time' : ''}.` };
  }
  if (r.error) return { ok: false, kind: 'error', message: r.error };
  if (r.kind === 'payslip') {
    const x = r.r;
    if (x.error) return { ok: false, kind: 'error', message: x.error };
    const slip = x.slip || x.duplicate;
    return { ok: true, kind: 'payslip', duplicate: !!x.duplicate, id: slip.id, goTo: 'income',
      message: `${x.duplicate ? 'Already had this payslip' : 'Payslip added'}: ${slip.payDate || 'no date'}, take-home ${peso(slip.net)}${slip.confirmed ? '' : '. Confirm it on Income & tax.'}` };
  }
  const x = r.r;
  if (x.error) return { ok: false, kind: 'error', message: x.error };
  const st = x.statement || x.duplicate;
  const n = (st.txns || []).filter(t => t.status === 'new').length;
  return { ok: true, kind: 'statement', duplicate: !!x.duplicate, id: st.id, goTo: 'accounts',
    message: `${x.duplicate ? 'Already had this statement' : 'Statement added'}: ${st.bank || 'Bank'}${st.last4 ? ` ••${st.last4}` : ''}, ${st.periodStart || '?'} to ${st.periodEnd || '?'}, ${(st.txns || []).length} transactions${n ? `, ${n} to review` : ''}.` };
}

module.exports = { webResult, readDocument, handleDocument, card, act, folderFor, scanFolder, isCsv };
