// Is the data file on a disk that survives deploys? On Render only an attached
// disk does; anything else in the container is wiped by every deploy.
const fs = require('fs');
const os = require('os');
const path = require('path');

// Where to keep data: DATA_FILE, else Render's disk at /data, else (on your own
// computer) a "SurplusData" folder in your home folder, outside the code, so updating
// or re-downloading the app never touches it.
function dataFile(env = process.env, here = __dirname, home = os.homedir()) {
  if (env.DATA_FILE) return path.resolve(here, '..', env.DATA_FILE);
  if (env.RENDER) return fs.existsSync('/data') ? '/data/store.json' : path.resolve(here, '..', 'data', 'store.json');
  const legacy = path.resolve(here, '..', 'data', 'store.json');   // older versions kept it inside bot/
  if (fs.existsSync(legacy)) return legacy;
  return path.join(home, 'SurplusData', 'store.json');
}

// Addresses for the website: this computer, and phones on the same Wi-Fi.
// In Docker the container's own address is useless, so LOCAL_URL / LAN_URL (set by
// surplus-docker.sh from the host) take precedence.
function localUrls(port, env = process.env) {
  if (env.IN_DOCKER) return { local: env.LOCAL_URL || `http://localhost:${port}`, lan: env.LAN_URL || null };
  if (env.LOCAL_URL || env.LAN_URL) return { local: env.LOCAL_URL || `http://localhost:${port}`, lan: env.LAN_URL || null };
  const lan = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) lan.push(`http://${a.address}:${port}`);
  }
  return { local: `http://localhost:${port}`, lan: lan[0] || null };
}

// The mount point holding `file` ('/' means the container's own filesystem).
function mountOf(file, mounts = readMounts()) {
  const dir = path.posix.dirname(path.posix.resolve(file));   // mounts are Linux paths, even when tested on Windows
  let best = '/';
  for (const m of mounts) if ((dir === m || dir.startsWith(m.endsWith('/') ? m : m + '/')) && m.length > best.length) best = m;
  return best;
}
function readMounts() {
  try { return fs.readFileSync('/proc/mounts', 'utf8').split('\n').map(l => l.split(' ')[1]).filter(Boolean).map(m => m.replace(/\\040/g, ' ')); } catch (_) { return null; }
}

// { persistent: true | false | null (can't tell), mount, warning }
function check(file, env = process.env, mounts = readMounts()) {
  if (!env.RENDER) return { persistent: null, mount: null, warning: null };   // your own machine: files stay put
  if (!mounts) return { persistent: null, mount: null, warning: null };
  const mount = mountOf(file, mounts);
  const persistent = mount !== '/' && !/^\/(proc|sys|dev|run|tmp|etc)(\/|$)/.test(mount);
  return {
    persistent, mount,
    warning: persistent ? null : `Your data is saved at ${file}, which is NOT on a Render disk, so the next deploy will erase it. In Render: your service → Disks → Add disk, mount path /data, 1 GB (needs the Starter plan). Then set DATA_FILE=/data/store.json and redeploy. Run /export now to keep a copy.`
  };
}

module.exports = { dataFile, localUrls, mountOf, check };
