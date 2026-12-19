// Passwords for locked statements (and payslips), kept on this PC only: a private file
// (~/.config/surplus/statement-passwords.json, readable by you alone), never in the data
// file, its backups, Supabase or Discord. Add them on the PC with `node passwords.js add`.
const fs = require('fs');
const os = require('os');
const path = require('path');

function file(env = process.env) {
  if (env.STATEMENT_PASSWORDS) return env.STATEMENT_PASSWORDS;
  const base = env.XDG_CONFIG_HOME || (process.platform === 'win32' ? env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming') : path.join(os.homedir(), '.config'));
  return path.join(base, 'surplus', 'statement-passwords.json');
}

function load(env) {
  try {
    const list = JSON.parse(fs.readFileSync(file(env), 'utf8'));
    return Array.isArray(list) ? list.filter(x => x && typeof x.password === 'string') : [];
  } catch (_) { return []; }
}

function save(list, env) {
  const f = file(env);
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch (_) { /* Windows */ }
}

function add(label, password, env) {
  const list = load(env).filter(x => x.label !== label);
  list.push({ label: String(label).slice(0, 40), password: String(password) });
  save(list, env);
  return list.length;
}

function remove(label, env) {
  const list = load(env);
  const left = list.filter(x => x.label !== label);
  save(left, env);
  return list.length - left.length;
}

// When the file last changed: locked files waiting in the folder are retried after a change.
function changedAt(env) {
  try { return fs.statSync(file(env)).mtimeMs; } catch (_) { return 0; }
}

module.exports = { file, load, add, remove, changedAt };
