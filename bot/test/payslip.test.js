const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const payslips = require('../lib/payslips');

const PDF = fs.readFileSync(path.join(__dirname, 'fixtures', 'payslip.pdf'));
const LOCKED = fs.readFileSync(path.join(__dirname, 'fixtures', 'payslip-locked.pdf'));

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-'));
  const st = new Store(path.join(dir, 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH');
  s.household.names = ['Juan', 'Maria'];
  s.income.salary = 30000 * 12;
  st.merge(s);
  return { st, dir };
}

test('a payroll PDF is read from its own text, in reading order', async () => {
  const { text, via } = await payslips.readText(PDF, { name: 'nov.pdf' });
  assert.equal(via, 'pdf');
  const r = FP.parsePayslipText(text);
  assert.equal(r.employee, 'Juan Dela Cruz');
  assert.equal(r.payDate, '2026-11-30');
  assert.equal(r.basic, 15000); assert.equal(r.net, 13653.17);
  assert.equal(r.confidence, 'high');
});

test('a locked PDF gets a clear answer, not a crash', async () => {
  const { st } = store();
  const r = await payslips.ingest(st, LOCKED, { name: 'locked.pdf' });
  assert.match(r.error, /password-protected/);
  assert.equal((st.state.payslips || []).length, 0);
});

test('ingest, card, confirm, switch person, salary update, duplicate, delete', async () => {
  const { st, dir } = store();
  const r = await payslips.ingest(st, PDF, { name: 'nov.pdf', by: 'b', dir });
  assert.ok(r.slip);
  assert.equal(r.slip.who, 'a');                                  // the name on it beats the sender
  assert.ok(fs.readdirSync(path.join(dir, 'Read', '2026')).some(f => /Juan nov\.pdf$/.test(f)));   // copy kept locally

  let c = payslips.card(st, r.slip.id);
  assert.match(c.content, /Payslip · Juan/);
  assert.match(c.content, /Net pay ₱13,653\.17/);
  assert.match(c.content, /Read from the PDF, no AI: the figures add up/);
  assert.match(c.content, /Payslip 1 of 2 for November/);       // a half-month period: twice a month
  assert.ok(!c.components.some(row => row.components.some(b => b.custom_id.startsWith('slip:salary'))));   // 15,000 × 2 = salary

  assert.ok((await payslips.ingest(st, PDF, { name: 'nov.pdf' })).duplicate);

  st.state.income.salary = 28000 * 12;
  c = payslips.card(st, r.slip.id);
  assert.match(c.content, /Basic pay works out to \*\*₱30,000 a month\*\* \(twice this payslip\); Surplus has \*\*₱28,000\*\*/);
  const u = payslips.act(st, 'salary', r.slip.id);
  assert.equal(st.state.income.salary, 360000);
  assert.match(u.update.content, /Surplus now uses a basic salary of ₱30,000/);

  payslips.act(st, 'ok', r.slip.id);
  assert.equal(st.state.payslips[0].confirmed, true);
  payslips.act(st, 'who', r.slip.id);
  assert.equal(st.state.payslips[0].who, 'b');
  assert.match(payslips.act(st, 'save', r.slip.id, { payDate: 'nope', net: '1' }).reply, /pay date/);
  payslips.act(st, 'save', r.slip.id, { payDate: '2026-11-30', net: '13,700', basic: '', gross: '16000', tax: '975.00' });
  assert.equal(st.state.payslips[0].net, 13700); assert.equal(st.state.payslips[0].tax, 975);
  payslips.act(st, 'del', r.slip.id);
  assert.equal(st.state.payslips.length, 0);
  assert.ok(st.state.deletedTx.includes(r.slip.id));
});

test('drop folder: read, filed by person subfolder, unreadable ones set aside', async () => {
  const { st, dir } = store();
  const drop = path.join(dir, 'Payslips');
  fs.mkdirSync(path.join(drop, 'Maria'), { recursive: true });
  fs.writeFileSync(path.join(drop, 'Maria', 'nov.pdf'), PDF);
  fs.writeFileSync(path.join(drop, 'locked.pdf'), LOCKED);
  const seen = [];
  const later = Date.now() + 60000;
  const n = await payslips.scanFolder(st, drop, { onSlip: r => seen.push(r), now: later });
  assert.equal(n, 1);
  assert.equal(st.state.payslips[0].who, 'b');                    // the Maria/ subfolder decides
  assert.equal(st.state.payslips[0].source, 'folder');
  assert.ok(!fs.existsSync(path.join(drop, 'Maria', 'nov.pdf')));
  assert.ok(fs.readdirSync(path.join(drop, 'Read', '2026')).length === 1);
  assert.ok(fs.existsSync(path.join(drop, 'Unreadable', 'locked.pdf')));
  assert.match(fs.readFileSync(path.join(drop, 'Unreadable', 'locked.pdf.txt'), 'utf8'), /password/);
  assert.equal(seen.length, 2);
  assert.equal(await payslips.scanFolder(st, drop, { now: later }), 0);   // nothing read twice
});
