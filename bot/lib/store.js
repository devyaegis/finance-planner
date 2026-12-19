// The household's data and the bot's own settings, kept in one JSON file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FP = require('./engine');

const META_DEFAULTS = {
  channelId: null,          // where notifications go
  timezone: 'Asia/Manila',
  nudgeHour: 21,            // evening reminder when nothing was logged
  dailyHour: 8,             // morning update: spending, goal check, what you're saving for
  dailyOn: true,
  weeklyBackup: false,      // /setup backup:true posts a backup file with the weekly check-in
  weeklyDay: 0,             // Sunday
  weeklyHour: 19,
  paydayDay: 1,
  paydayHour: 9,
  people: {},               // Discord user id -> 'a' | 'b'
  sent: {},                 // notification keys already sent
  appKey: null
};

// A deep copy, so separate stores never share the people/sent objects.
const freshMeta = () => JSON.parse(JSON.stringify(META_DEFAULTS));

// Backups next to the data file: one per day (last 30) and one at every start
// (last 15), so each deploy has a copy from just before it ran.
const DAILY_KEEP = 30;
const STARTUP_KEEP = 15;
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

class Store {
  constructor(file, { timezone, appKey } = {}) {
    this.file = path.resolve(file);
    // Your data is private: tighten files left readable by older versions (only you can read them).
    for (const f of [this.file, path.dirname(this.file)]) {
      try { if (fs.existsSync(f)) fs.chmodSync(f, fs.statSync(f).isDirectory() ? 0o700 : 0o600); } catch (_) { /* e.g. a drive without Unix permissions */ }
    }
    this.backupDir = path.join(path.dirname(this.file), 'backups');
    this.recovered = null;   // set when the main file was unreadable and a backup was used
    this.data = { state: null, meta: freshMeta() };
    const existed = fs.existsSync(this.file);
    const raw = this.load();
    if (raw) {
      this.data.state = raw.state ? FP.normalize(raw.state) : null;
      this.data.meta = Object.assign(freshMeta(), raw.meta || {});
      this.backup('startup', raw);   // before this version of the code writes anything
    }
    if (!this.data.state) {
      const s = FP.blank('PH');
      s.updatedAt = new Date(0).toISOString();   // any device's data wins over this placeholder
      this.data.state = s;
    }
    if (timezone && !existed) this.data.meta.timezone = timezone;
    this.data.meta.appKey = appKey || this.data.meta.appKey || crypto.randomBytes(18).toString('base64url');
    this.save();
  }

  // Read the data file. If it's damaged, keep it aside and use the newest good backup:
  // the bot never starts blank over data it couldn't read.
  load() {
    if (!fs.existsSync(this.file)) return this.newestBackup();   // file gone but backups left: restore
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      const aside = `${this.file}.damaged-${stamp()}`;
      try { fs.copyFileSync(this.file, aside); } catch (_) { /* keep going */ }
      console.error(`store: ${this.file} is unreadable (${e.message}); kept it as ${path.basename(aside)}`);
      const b = this.newestBackup();
      if (!b) throw new Error(`Data file ${this.file} is unreadable and there is no backup. It was kept as ${aside}; fix or restore it before starting.`);
      return b;
    }
  }

  backups() {
    try { return fs.readdirSync(this.backupDir).filter(f => /^store-.*\.json$/.test(f)).map(f => path.join(this.backupDir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs); } catch (_) { return []; }
  }

  newestBackup() {
    for (const f of this.backups()) {
      try {
        const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (raw && raw.state) { this.recovered = path.basename(f); console.warn(`store: restored from backups/${this.recovered}`); return raw; }
      } catch (_) { /* try the next one */ }
    }
    return null;
  }

  backup(kind, data = this.data) {
    try {
      fs.mkdirSync(this.backupDir, { recursive: true, mode: 0o700 });
      const name = kind === 'daily' ? `store-daily-${new Date().toISOString().slice(0, 10)}.json` : `store-${kind}-${stamp()}.json`;
      const tmp = path.join(this.backupDir, `.${name}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
      fs.renameSync(tmp, path.join(this.backupDir, name));
      const keep = kind === 'daily' ? DAILY_KEEP : STARTUP_KEEP;
      const same = this.backups().filter(f => path.basename(f).startsWith(`store-${kind}-`));
      for (const f of same.slice(keep)) fs.unlinkSync(f);
    } catch (e) {
      console.error('backup failed:', e.message);
    }
  }

  get state() { return this.data.state; }
  set state(s) { this.data.state = FP.normalize(s); }
  get meta() { return this.data.meta; }

  // True once a plan has been uploaded or edited (not the empty placeholder).
  hasPlan() { return (this.state.expenses || []).length > 0 || (this.state.transactions || []).length > 0; }

  merge(incoming) {
    this.state = this.hasPlan() ? FP.mergeStates(this.state, incoming) : Object.assign({}, incoming);
    this.save();
    return this.state;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);   // atomic: never leaves a half-written file
    const today = new Date().toISOString().slice(0, 10);
    if (this.lastDaily !== today && this.hasPlan()) {
      this.lastDaily = today;
      if (!fs.existsSync(path.join(this.backupDir, `store-daily-${today}.json`))) this.backup('daily');
    }
    // Forget old notification keys so the file doesn't grow forever.
    const cutoff = Date.now() - 120 * 86400000;
    for (const [k, v] of Object.entries(this.meta.sent)) if (Date.parse(v) < cutoff) delete this.meta.sent[k];
  }
}

module.exports = { Store, META_DEFAULTS };
