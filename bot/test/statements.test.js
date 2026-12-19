const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-pw-'));
process.env.STATEMENT_PASSWORDS = path.join(tmp, 'passwords.json');

const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const statements = require('../lib/statements');
const passwords = require('../lib/passwords');

const LOCKED = fs.readFileSync(path.join(__dirname, 'fixtures', 'payslip-locked.pdf'));

// A one-page PDF with real text, like a statement downloaded from a bank or e-wallet app.
function pdfOf(lines) {
  const esc = s => s.replace(/[\\()]/g, m => '\\' + m);
  const stream = 'BT /F1 9 Tf 40 800 Td 12 TL\n' + lines.map(l => `(${esc(l)}) Tj T*`).join('\n') + '\nET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let out = '%PDF-1.4\n';
  const at = [];
  objs.forEach((o, i) => { at.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const GCASH = pdfOf([
  'GCash Transaction History',
  'Mobile Number: 0917 123 4567',
  'Period: 2026-11-01 to 2026-11-30',
  'Date and Time Description Reference No. Debit Credit Balance',
  'Starting Balance 5,000.00',
  '2026-11-02 08:15 AM Payment to JOLLIBEE FOODS 1002934811223 250.00 4,750.00',
  '2026-11-03 12:01 PM Received GCash from Juan D. 1002934811224 1,000.00 5,750.00',
  '2026-11-05 09:40 AM Buy Load 1002934811225 99.00 5,651.00',
  '2026-11-16 07:30 PM Payment to MERALCO 1002934811227 2,450.75 3,200.25',
  'Ending Balance 3,200.25'
]);

const CSV = Buffer.from([
  'Date,Description,Withdrawal,Deposit,Running Balance',
  '2026-11-01,Opening balance,,,10000.00',
  '2026-11-04,PUREGOLD QC,1250.50,,8749.50',
  '2026-11-10,INSTAPAY FROM JUAN,,500.00,9249.50',
  '2026-11-20,SHELL STATION,1500.00,,7749.50'
].join('\n'));

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-'));
  const st = new Store(path.join(dir, 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH');
  s.household.names = ['Juan', 'Maria'];
  s.income.salary = 30000 * 12;
  st.merge(s);
  return { st, dir };
}

test('a statement PDF is read, sorted, and shown with an account picker', async () => {
  const { st, dir } = store();
  const r = await statements.handleDocument(st, GCASH, { mediaType: 'application/pdf', name: 'gcash-nov.pdf', by: 'a', dir: path.join(dir, 'Statements') });
  assert.equal(r.kind, 'statement');
  const s = r.r.statement;
  assert.equal(s.closing, 3200.25);
  assert.equal(s.txns.length, 4);
  assert.equal(s.confidence, 'high');
  const c = statements.card(st, s.id, { url: 'https://surplus.example' });
  assert.match(c.content, /GCash/);
  assert.match(c.content, /3,200\.25/);
  const select = c.components[0].components[0];
  assert.equal(select.custom_id, `stmt:acct:${s.id}`);
  assert.equal(select.options[0].value, 'new');
  assert.ok(c.components[1].components.some(b => b.url === 'https://surplus.example/#accounts'));
  // archived under Read/<year>
  assert.ok(fs.readdirSync(path.join(dir, 'Statements', 'Read', '2026')).length === 1);
  // the same file again is a duplicate
  const again = await statements.handleDocument(st, GCASH, { mediaType: 'application/pdf', name: 'gcash-nov.pdf' });
  assert.ok(again.r.duplicate);
});

test('picking the account sets its balance, and adding puts the new spending in', async () => {
  const { st } = store();
  const r = await statements.handleDocument(st, GCASH, { mediaType: 'application/pdf', name: 'g.pdf', by: 'a' });
  const id = r.r.statement.id;
  const a = statements.act(st, 'acct', id, 'new', { by: 'a' });
  const acct = st.state.accounts.find(x => x.id === st.state.statements[0].accountId);
  assert.ok(acct);
  assert.equal(+acct.balance, 3200.25);
  assert.match(a.update.content, /balance set to/);
  assert.equal(a.update.components[0].components[0].type, 2);   // no picker any more
  const before = (st.state.transactions || []).length;
  const add = statements.act(st, 'add', id, null, { by: 'a' });
  assert.match(add.update.content, /Added 3 to spending/);
  assert.equal(st.state.transactions.length - before, 3);
  const del = statements.act(st, 'del', id);
  assert.equal(del.update.components.length, 0);
});

test('a CSV export is read by its header row', async () => {
  const { st } = store();
  const r = await statements.handleDocument(st, CSV, { mediaType: 'text/csv', name: 'maribank.csv' });
  assert.equal(r.kind, 'statement');
  assert.equal(r.r.statement.closing, 7749.5);
  assert.equal(r.r.statement.moneyOut, 2750.5);
});

test('a locked PDF waits until its password is saved on the PC, then opens', async () => {
  const { st, dir } = store();
  const folder = path.join(dir, 'Statements');
  const r = await statements.handleDocument(st, LOCKED, { mediaType: 'application/pdf', name: 'locked.pdf', dir: folder });
  assert.equal(r.locked, true);
  assert.ok(fs.existsSync(path.join(folder, 'Locked', 'locked.pdf')));

  const seen = [];
  await statements.scanFolder(st, folder, { onDoc: x => seen.push(x) });
  assert.equal(seen.length, 0);                                   // still locked, left where it is
  assert.ok(fs.existsSync(path.join(folder, 'Locked', 'locked.pdf')));

  passwords.add('payroll', '0101');
  assert.equal(JSON.parse(fs.readFileSync(process.env.STATEMENT_PASSWORDS, 'utf8'))[0].label, 'payroll');
  await statements.scanFolder(st, folder, { onDoc: x => seen.push(x) });
  assert.equal(seen.length, 1);
  assert.ok(seen[0].slip, 'the locked payslip was opened and read');
  assert.equal(seen[0].unlocked, true);
  assert.ok(!fs.existsSync(path.join(folder, 'Locked', 'locked.pdf')));
  // the password never lands in the data file
  assert.ok(!fs.readFileSync(st.file || path.join(dir, 's.json'), 'utf8').includes('"0101"'));
});

test('the folder reads dropped statements and sets aside ones it cannot read', async () => {
  const { st, dir } = store();
  const folder = path.join(dir, 'Statements');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'gcash.pdf'), GCASH);
  fs.writeFileSync(path.join(folder, 'notes.csv'), 'hello,world\n1,2\n');
  const seen = [];
  const n = await statements.scanFolder(st, folder, { onDoc: x => seen.push(x), now: Date.now() + 60000 });
  assert.equal(n, 1);
  assert.ok(seen.some(x => x.statement));
  assert.ok(seen.some(x => x.error));
  assert.ok(fs.existsSync(path.join(folder, 'Unreadable', 'notes.csv')));
  assert.ok(fs.existsSync(path.join(folder, 'Read', '2026', 'gcash.pdf')));
});

test('the folder also reads your own subfolders and explains itself', async () => {
  const { st, dir } = store();
  const folder = path.join(dir, 'Statements');
  fs.mkdirSync(path.join(folder, 'GCash'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'GCash', 'nov.pdf'), GCASH);
  const seen = [];
  const n = await statements.scanFolder(st, folder, { onDoc: x => seen.push(x), now: Date.now() + 60000 });
  assert.equal(n, 1);
  assert.ok(fs.existsSync(path.join(folder, 'Read', '2026', 'GCash - nov.pdf')));
  assert.ok(!fs.existsSync(path.join(folder, 'GCash', 'nov.pdf')));
  assert.match(fs.readFileSync(path.join(folder, 'README.txt'), 'utf8'), /subfolder/);
  // what was read is never read again from Read/
  assert.equal(await statements.scanFolder(st, folder, { onDoc: x => seen.push(x), now: Date.now() + 60000 }), 0);
});

test('something that is neither a payslip nor a statement gets a plain answer', async () => {
  const { st } = store();
  const r = await statements.handleDocument(st, pdfOf(['Hello there', 'This is a letter about nothing in particular at all.']), { mediaType: 'application/pdf', name: 'x.pdf' });
  assert.match(r.error, /doesn't read like a payslip or a bank statement/);
});
