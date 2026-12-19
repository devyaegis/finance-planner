// Payslips: read one (a PDF's own text, or OCR for a photo), save it as a record, and show
// it in Discord with Confirm / Edit / Delete. Payslips dropped into a folder on this PC are
// read the same way. Everything runs here: no AI, nothing leaves the machine.
const fs = require('fs');
const path = require('path');
const FP = require('./engine');
const msg = require('./messages');
const ocr = require('./ocr');

const IMAGE = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i;
const isPdf = (buffer, { mediaType = '', name = '' } = {}) =>
  /pdf/i.test(mediaType) || /\.pdf$/i.test(name) || (buffer && buffer.slice(0, 5).toString() === '%PDF-');

class ReadError extends Error {}

// A PDF's text, line by line in reading order (pdf.js gives positioned pieces).
// password: to open a locked PDF; maxPages: payslips are short, statements can be long.
// A locked PDF without the right password throws a ReadError with .locked = true.
async function pdfText(buffer, { password, maxPages = 4 } = {}) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument(Object.assign({ data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true, verbosity: 0 }, password ? { password } : {})).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw Object.assign(new ReadError('That PDF is password-protected. Open it, save or print a copy without the password, and send that (or a screenshot).'), { locked: true });
    throw new ReadError('That PDF could not be opened.');
  }
  const out = [];
  for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const x = it.transform[4], y = it.transform[5];
      let row = rows.find(r => Math.abs(r.y - y) <= 3);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x, end: x + (it.width || 0), str: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.parts.sort((a, b) => a.x - b.x);
      let line = '', end = null;
      for (const p of r.parts) {
        const gap = end == null ? 0 : p.x - end;
        line += end == null ? '' : gap > 12 ? '    ' : gap > 1 ? ' ' : '';
        line += p.str;
        end = p.end;
      }
      out.push(line.trim());
    }
  }
  await doc.destroy().catch(() => {});
  return out.join('\n');
}

// The text of a payslip file, whatever it is.
async function readText(buffer, opts = {}) {
  if (isPdf(buffer, opts)) {
    const text = await pdfText(buffer);
    if (text.replace(/\s/g, '').length < 40) throw new ReadError('That PDF is a scan with no text in it. Send a photo or screenshot of it instead, and I\'ll read it with OCR.');
    return { text, via: 'pdf' };
  }
  return { text: await (opts.ocr || ocr.ocrText)(buffer), via: 'ocr' };
}

const today = store => FP.localParts(new Date(), store.meta.timezone).date;
const names = s => (s.household && s.household.names) || ['You', 'Partner'];
const couple = s => !!(s.household && s.household.couple);
const nameOf = (s, who) => names(s)[who === 'b' ? 1 : 0];

// Keep a copy of the file next to your data: <Payslips>/Read/<year>/<pay date> <name> <file>
function archive(dir, slip, s, buffer, name) {
  if (!dir || !buffer) return null;
  try {
    const to = path.join(dir, 'Read', (slip.payDate || '').slice(0, 4) || 'undated');
    fs.mkdirSync(to, { recursive: true });
    const safe = String(name || 'payslip').replace(/[^\w.\- ]+/g, '_').slice(0, 80);
    const file = path.join(to, `${slip.payDate || 'undated'} ${nameOf(s, slip.who)} ${safe}`);
    fs.writeFileSync(file, buffer, { mode: 0o600 });
    return file;
  } catch (e) { console.error('payslip archive:', e.message); return null; }
}

/**
 * Read a payslip and save it (unconfirmed). Returns { slip } or { duplicate } or { error }.
 * opts: { mediaType, name, by: 'a'|'b', who, source, dir, text }
 */
async function ingest(store, buffer, opts = {}) {
  let text = opts.text, via = opts.text ? 'ocr' : null;
  try {
    if (text == null) ({ text, via } = await readText(buffer, opts));
  } catch (e) {
    return { error: e instanceof ReadError ? e.message : `Could not read that file (${e.message}).` };
  }
  const read = FP.parsePayslipText(text);
  if (read.net == null && read.gross == null) return { error: 'I couldn\'t find pay figures (gross or net pay) on that. If it\'s a photo, try a sharper, straight-on one; or send the PDF.' };
  const s = store.state;
  const who = opts.who || FP.guessPerson(s, read.employee, opts.by || 'a');
  const slip = FP.newPayslip(s, read, { who, source: opts.source || 'discord', file: opts.name, today: today(store) });
  slip.via = via;
  const r = FP.addPayslip(s, slip);
  if (r.duplicate) return { duplicate: r.duplicate };
  store.save();
  archive(opts.dir, slip, s, buffer, opts.name);
  return { slip };
}

/* ---------- the Discord card ---------- */

const fmtDay = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : '');
const fmtPeriod = p => {
  if (!p.periodStart || !p.periodEnd) return '';
  const a = p.periodStart, b = p.periodEnd;
  return a.slice(0, 7) === b.slice(0, 7) ? `${fmtDay(a)}–${+b.slice(8)}, ${b.slice(0, 4)}` : `${fmtDay(a)} – ${fmtDay(b)}, ${b.slice(0, 4)}`;
};
const monthLong = m => new Date(`${m}-15T12:00:00`).toLocaleDateString('en', { month: 'long' });

function card(store, id) {
  const s = store.state;
  const p = (s.payslips || []).find(x => x.id === id);
  if (!p) return { content: 'This payslip was deleted.', components: [] };
  const m = (x, d = 0) => msg.money(s, x, d);
  const who = nameOf(s, p.who);
  const head = `💼 **Payslip${couple(s) ? ` · ${who}` : ''}**${fmtPeriod(p) ? ` · ${fmtPeriod(p)}` : ''} · paid ${fmtDay(p.payDate)}${p.confirmed ? ' · ✅ confirmed' : ''}`;
  const earn = [p.basic ? `Basic ${m(p.basic)}` : null, ...(p.earnings || []).map(e => `${e.label} ${e.amount < 0 ? '−' : ''}${m(Math.abs(e.amount))}`)].filter(Boolean);
  const ded = [['SSS', p.sss], ['PhilHealth', p.philhealth], ['Pag-IBIG', p.pagibig], ['Tax', p.tax]].filter(x => x[1] > 0).map(([l, v]) => `${l} ${m(v)}`)
    .concat((p.deductions || []).map(d => `${d.label} ${m(d.amount)}`));
  const lines = [head];
  if (earn.length) lines.push(`${earn.join(' · ')}${p.gross != null ? ` → gross **${m(p.gross)}**` : ''}`);
  if (ded.length) lines.push(`Less ${ded.join(' · ')}`);
  lines.push(`**Net pay ${p.net != null ? m(p.net, 2) : 'not found'}**`);

  // against the plan
  const mo = (p.payDate || '').slice(0, 7);
  const month = mo ? FP.payslipMonth(s, p.who, mo, { fmt: x => m(x) }) : null;
  if (month && month.expected) {
    if (month.complete) {
      const d = month.diff;
      lines.push(`${monthLong(mo)} so far: ${m(month.actual.net)} take-home vs ${m(month.expected.net)} expected` +
        (Math.abs(d) < 1 ? ' — on target.' : ` (${d > 0 ? '+' : '−'}${m(Math.abs(d))}${month.reasons.length ? ': ' + month.reasons.slice(0, 4).join(', ') : ''}).`));
    } else {
      lines.push(`Payslip ${month.count} of ${month.want} for ${monthLong(mo)}; the month is checked against Surplus when the rest arrive.`);
    }
  }
  const check = FP.salaryCheck(s, p.who);
  const salaryOff = check && check.off && check.id === p.id;
  if (salaryOff) lines.push(`⚠️ Basic pay works out to **${m(check.fromSlip)} a month**${check.cycle === 'semi' ? ' (twice this payslip)' : ''}; Surplus has **${m(check.inSurplus)}**.`);
  const how = p.via === 'pdf' ? 'Read from the PDF' : 'Read with OCR';
  const conf = { high: 'the figures add up', medium: 'some figures couldn\'t be cross-checked', low: 'the figures don\'t add up', none: 'net pay not found' }[p.confidence];
  lines.push(`_${how}, no AI: ${conf}.${(p.notes || []).length ? ' ' + p.notes.join(' ') : ''}${p.confirmed ? '' : ' Check it, then confirm.'}_`);

  const row = [
    { type: 2, style: 3, label: p.confirmed ? 'Confirmed' : 'Confirm', custom_id: `slip:ok:${id}`, disabled: !!p.confirmed || p.net == null },
    { type: 2, style: 2, label: 'Edit', custom_id: `slip:edit:${id}` }
  ];
  if (couple(s)) row.push({ type: 2, style: 2, label: `It's ${nameOf(s, p.who === 'a' ? 'b' : 'a')}'s`, custom_id: `slip:who:${id}` });
  row.push({ type: 2, style: 4, label: 'Delete', custom_id: `slip:del:${id}` });
  const components = [{ type: 1, components: row }];
  if (salaryOff) components.push({ type: 1, components: [{ type: 2, style: 1, label: `Update salary in Surplus to ${m(check.fromSlip)}`, custom_id: `slip:salary:${id}` }] });
  return { content: lines.join('\n').slice(0, 1990), components };
}

function editModal(store, id) {
  const p = (store.state.payslips || []).find(x => x.id === id) || {};
  const row = (cid, label, value, max = 20) => ({ type: 1, components: [Object.assign({ type: 4, custom_id: cid, label, style: 1, required: cid === 'net' || cid === 'payDate', max_length: max }, value != null && value !== '' ? { value: String(value) } : {})] });
  return {
    custom_id: `slipmodal:${id}`, title: 'Check the payslip',
    components: [
      row('payDate', 'Pay date (YYYY-MM-DD)', p.payDate, 10),
      row('basic', 'Basic pay this payslip (₱)', p.basic || ''),
      row('gross', 'Gross pay (₱)', p.gross),
      row('tax', 'Withholding tax (₱)', p.tax || ''),
      row('net', 'Net pay (₱)', p.net)
    ]
  };
}

// Button presses and the Edit form. Returns { update } (new card) or { reply } (a short answer).
function act(store, action, id, fields) {
  const s = store.state;
  const p = (s.payslips || []).find(x => x.id === id);
  if (!p) return { reply: 'This payslip was already deleted.' };
  if (action === 'ok') { FP.updatePayslip(s, id, { confirmed: true }); store.save(); return { update: card(store, id) }; }
  if (action === 'who') { FP.updatePayslip(s, id, { who: p.who === 'a' ? 'b' : 'a' }); store.save(); return { update: card(store, id) }; }
  if (action === 'del') { FP.removePayslip(s, id); store.save(); return { update: { content: '💼 Payslip deleted.', components: [] } }; }
  if (action === 'salary') {
    const c = FP.salaryCheck(s, p.who);
    if (!c || !c.off) return { update: card(store, id) };
    const target = p.who === 'b' ? s.partner : s.income;
    target.salary = Math.round(c.fromSlip * 12 * 100) / 100;
    s.updatedAt = new Date().toISOString();
    store.save();
    const view = card(store, id);
    view.content += `\n✅ Surplus now uses a basic salary of ${msg.money(s, c.fromSlip)} a month${couple(s) ? ` for ${nameOf(s, p.who)}` : ''} (was ${msg.money(s, c.inSurplus)}). The 13th month on the Income page wasn't changed.`;
    return { update: view };
  }
  if (action === 'save') {
    const num = v => { const x = parseFloat(String(v || '').replace(/[₱,\s]/g, '')); return isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : null; };
    const changes = { confirmed: true };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fields.payDate || '').trim())) return { reply: 'The pay date should look like 2026-11-30.' };
    changes.payDate = fields.payDate.trim();
    const net = num(fields.net);
    if (net == null) return { reply: 'Net pay should be a number, like 14255.25.' };
    changes.net = net;
    for (const k of ['basic', 'gross', 'tax']) { const v = num(fields[k]); if (v != null) changes[k] = v; else if (!String(fields[k] || '').trim()) changes[k] = k === 'gross' ? null : 0; }
    FP.updatePayslip(s, id, changes);
    store.save();
    return { update: card(store, id) };
  }
  return { reply: 'Unknown action.' };
}

/* ---------- the drop folder ---------- */
// Drop payslips (PDF or photo) into the folder; a subfolder named after one of you
// (Payslips/Maria/) says whose they are. Read ones move to Read/<year>/, unreadable
// ones to Unreadable/ (with a note why).

function folderFor(dataFile, env = process.env) {
  if (String(env.PAYSLIP_DIR || '').toLowerCase() === 'off') return null;
  return env.PAYSLIP_DIR || path.join(path.dirname(dataFile), 'Payslips');
}

function waiting(dir, s) {
  const out = [];
  const skip = new Set(['read', 'unreadable']);
  const add = (folder, who) => {
    for (const f of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, f.name);
      if (f.isFile() && (IMAGE.test(f.name) || /\.pdf$/i.test(f.name))) out.push({ file: full, name: f.name, who });
      else if (f.isDirectory() && !who && !skip.has(f.name.toLowerCase())) {
        const i = names(s).findIndex(n => n.toLowerCase() === f.name.toLowerCase());
        if (i === 0 || (i === 1 && couple(s))) add(full, i ? 'b' : 'a');
      }
    }
  };
  add(dir, null);
  return out;
}

function moveTo(dir, sub, file, note) {
  try {
    const to = path.join(dir, sub);
    fs.mkdirSync(to, { recursive: true });
    const dest = path.join(to, path.basename(file));
    fs.renameSync(file, dest);
    if (note) fs.writeFileSync(dest + '.txt', note + '\n');
  } catch (e) { console.error('payslip move:', e.message); }
}

let scanning = false;
async function scanFolder(store, dir, { onSlip = () => {}, now = Date.now() } = {}) {
  if (scanning || !dir) return 0;
  scanning = true;
  let n = 0;
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of waiting(dir, store.state)) {
      const st = fs.statSync(f.file);
      if (now - st.mtimeMs < 10000) continue;   // still being copied in
      if (st.size > 20 * 1024 * 1024) { moveTo(dir, 'Unreadable', f.file, 'Over 20 MB.'); continue; }
      const buffer = fs.readFileSync(f.file);
      const r = await ingest(store, buffer, { name: f.name, who: f.who, source: 'folder', dir: null });
      if (r.error) { moveTo(dir, 'Unreadable', f.file, r.error); await onSlip({ error: r.error, name: f.name }); continue; }
      if (r.duplicate) { moveTo(dir, path.join('Read', 'duplicates'), f.file); continue; }
      archive(dir, r.slip, store.state, buffer, f.name);
      fs.rmSync(f.file, { force: true });
      n++;
      await onSlip({ slip: r.slip, name: f.name });
    }
  } catch (e) {
    console.error('payslip folder:', e.message);
  } finally { scanning = false; }
  return n;
}

module.exports = { pdfText, readText, ingest, card, editModal, act, folderFor, scanFolder, isPdf, ReadError };
