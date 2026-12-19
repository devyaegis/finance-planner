const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../lib/store');
const storage = require('../lib/storage');
const FP = require('../lib/engine');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-store-')), 'store.json');
function withData(file) {
  const st = new Store(file);
  FP.addTransaction(st.state, { amount: 13, note: 'jeep', date: '2026-11-20' });
  st.state.expenses = [{ id: 'e1', name: 'Rent', monthly: 18000, type: 'essential' }];
  st.save();
  return st;
}

test('data survives a restart, and each start keeps a backup from before it ran', () => {
  const file = tmpFile();
  withData(file);
  const again = new Store(file);
  assert.equal(again.state.transactions.length, 1);
  assert.equal(again.state.expenses[0].name, 'Rent');
  assert.ok(again.backups().some(f => /store-startup-/.test(f)));
  assert.ok(again.backups().some(f => /store-daily-/.test(f)));
});

test('a damaged data file is kept aside and the newest backup is used, never a blank start', () => {
  const file = tmpFile();
  withData(file);
  new Store(file);                         // makes a startup backup
  fs.writeFileSync(file, '{"state": {broken');
  const st = new Store(file);
  assert.equal(st.state.transactions.length, 1);
  assert.ok(st.recovered);
  assert.ok(fs.readdirSync(path.dirname(file)).some(f => f.includes('.damaged-')));
});

test('a deleted data file is restored from backups', () => {
  const file = tmpFile();
  withData(file);
  new Store(file);
  fs.unlinkSync(file);
  const st = new Store(file);
  assert.equal(st.state.expenses[0].name, 'Rent');
});

test('a damaged file with no backup stops the bot instead of overwriting it', () => {
  const file = tmpFile();
  fs.writeFileSync(file, 'not json');
  assert.throws(() => new Store(file), /unreadable and there is no backup/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'not json');
});

test('startup backups are capped', () => {
  const file = tmpFile();
  withData(file);
  for (let i = 0; i < 20; i++) new Store(file);
  assert.ok(new Store(file).backups().filter(f => /startup/.test(f)).length <= 15);
});

test('on Render, data outside a disk is flagged; on the /data disk it is not', () => {
  const mounts = ['/', '/proc', '/data', '/etc/hosts'];
  assert.equal(storage.check('/data/store.json', { RENDER: 'true' }, mounts).persistent, true);
  const bad = storage.check('/app/bot/data/store.json', { RENDER: 'true' }, mounts);
  assert.equal(bad.persistent, false);
  assert.match(bad.warning, /next deploy will erase it/);
  assert.equal(storage.check('/app/data/store.json', {}, mounts).warning, null);   // not on Render
  assert.equal(storage.dataFile({ DATA_FILE: '/data/x.json' }), path.resolve('/data/x.json'));   // C:\data\x.json on Windows
});

test('on your own computer, data lives in a SurplusData folder in your home folder', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const here = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'app-')), 'lib');
  assert.equal(storage.dataFile({}, here, home), path.join(home, 'SurplusData', 'store.json'));
  fs.mkdirSync(path.join(here, '..', 'data'), { recursive: true });
  fs.writeFileSync(path.join(here, '..', 'data', 'store.json'), '{}');
  assert.equal(storage.dataFile({}, here, home), path.resolve(here, '..', 'data', 'store.json'), 'an older bot/data file keeps being used');
  assert.match(storage.localUrls(8787).local, /^http:\/\/localhost:8787$/);
});

test('data and backups are readable only by you', { skip: process.platform === 'win32' }, () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ state: null, meta: {} }), { mode: 0o644 });
  fs.chmodSync(path.dirname(file), 0o755);
  const st = withData(file);
  new Store(file);
  const mode = f => fs.statSync(f).mode & 0o777;
  assert.equal(mode(file), 0o600);
  assert.equal(mode(path.dirname(file)), 0o700);
  for (const b of st.backups()) assert.equal(mode(b), 0o600, b);
});
