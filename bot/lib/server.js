// Serves the web app and a small sync API, so both partners' phones and the bot share one log.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FP = require('./engine');

const ROOT = path.join(__dirname, '..', '..');
// Only the app's own files are public. The bot folder (and its data file) never is.
const PUBLIC = [/^\/index\.html$/, /^\/css\/[\w.-]+\.css$/, /^\/js\/[\w.-]+\.js$/, /^\/fonts\/[\w.-]+\.woff2$/];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2' };
const MAX_BODY = 8 * 1024 * 1024;
const MAX_DOC = 28 * 1024 * 1024;   // a 20 MB statement PDF, base64-encoded

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > max) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const COOKIE = 'surplus_session';
const YEAR = 400 * 86400;

// Content Security Policy for the app: its own files (fonts included), the chart library,
// and the on-device receipt reader (Tesseract) as a fallback.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' blob: data:",
  "connect-src 'self' https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
  "worker-src 'self' blob: https://cdn.jsdelivr.net",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join('; ');

function send(res, status, body, type = 'application/json', extra = {}) {
  res.writeHead(status, Object.assign({
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()'
  }, type.startsWith('text/html') ? { 'Content-Security-Policy': CSP } : {}, extra));
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookie(req, value, maxAge) {
  // Secure when served over HTTPS (Render terminates TLS and sets x-forwarded-proto).
  const https = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${https ? '; Secure' : ''}`;
}

const LOCKED = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Surplus is locked</title><style>
:root{color-scheme:light dark;--bg:#f3f6f4;--fg:#12201c;--muted:#5b6b66;--accent:#0d6a57}
@media (prefers-color-scheme:dark){:root{--bg:#0b1210;--fg:#e4ede9;--muted:#9fb0aa;--accent:#3cc4a0}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,sans-serif;padding:24px}
main{max-width:30rem}h1{font-size:1.5rem;margin:0 0 .5rem}p{color:var(--muted);margin:.5rem 0}code{color:var(--accent)}
</style></head><body><main><h1>This Surplus is private</h1>
<p>Open the personal link from <code>/link</code> in your household's Discord server. You only need to do it once on each device.</p>
<p>If you had access before, the link may have been changed. Ask for a new one.</p></main></body></html>`;

/**
 * @param {import('./store').Store} store
 * @param {{readReceipt?: Function, onChange?: Function}} opts
 */
function createServer(store, opts = {}) {
  const failures = new Map();   // ip -> count, to slow down key guessing

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const p = url.pathname === '/' ? '/index.html' : url.pathname;

      if (p === '/api/health') return send(res, 200, { ok: true });

      // Render's proxy appends the real client address last; earlier entries can be forged.
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
      if ((failures.get(ip) || 0) > 20) return send(res, 429, { error: 'too many attempts' });
      const fail = () => failures.set(ip, (failures.get(ip) || 0) + 1);

      // Opening the personal link: trade the key in the URL for a session cookie, then drop it from the address.
      const linkKey = url.searchParams.get('key');
      if (linkKey && req.method === 'GET' && !p.startsWith('/api/')) {
        if (!safeEqual(linkKey, store.meta.appKey)) { fail(); return send(res, 401, LOCKED, 'text/html; charset=utf-8'); }
        failures.delete(ip);
        return send(res, 302, '', 'text/plain', { Location: '/', 'Set-Cookie': sessionCookie(req, store.meta.appKey, YEAR) });
      }
      if (p === '/logout') return send(res, 302, '', 'text/plain', { Location: '/', 'Set-Cookie': sessionCookie(req, '', 0) });

      const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const session = cookies(req)[COOKIE] || '';
      const signedIn = (bearer && safeEqual(bearer, store.meta.appKey)) || (session && safeEqual(session, store.meta.appKey));

      if (p.startsWith('/api/')) {
        if (!signedIn) { fail(); return send(res, 401, { error: 'missing or wrong key' }); }
        failures.delete(ip);
        // A device still using the old header gets the cookie, so it keeps working once it drops the key.
        if (!(session && safeEqual(session, store.meta.appKey))) res.setHeader('Set-Cookie', sessionCookie(req, store.meta.appKey, YEAR));

        if (p === '/api/state' && req.method === 'GET') return send(res, 200, store.state);
        if (p === '/api/status' && req.method === 'GET') {
          const st = opts.status ? opts.status() : { discord: 'unknown' };
          const s = store.state;
          return send(res, 200, Object.assign({}, st, {
            inviteUrl: st.appId ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(st.appId)}&scope=bot+applications.commands&permissions=117760` : null,
            channelSet: !!store.meta.channelId,
            timezone: store.meta.timezone,
            hasPlan: store.hasPlan(),
            goals: (s.goals || []).length,
            people: Object.values(store.meta.people || {}),
            couple: !!(s.household && s.household.couple),
            receipts: !!opts.readReceipt && !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)
          }));
        }
        if (p === '/api/state' && req.method === 'PUT') {
          const incoming = JSON.parse(await readBody(req));
          if (!incoming || !incoming.profile) return send(res, 400, { error: 'not a Surplus state' });
          const before = (store.state.transactions || []).length;
          store.merge(FP.normalize(incoming));
          if (opts.onChange) opts.onChange({ before, after: store.state.transactions.length, incoming });
          return send(res, 200, store.state);
        }
        // Jarvis' plans, worked out on this PC and shown on the Roadmap page. Saved on their
        // own, without touching updatedAt, so a publish never wins over edits made on a phone.
        if (p === '/api/jarvis-plans' && req.method === 'PUT') {
          const body = JSON.parse(await readBody(req));
          if (!body || !Array.isArray(body.plans)) return send(res, 400, { error: 'expected { plans: [...] }' });
          store.state.jarvisPlans = { publishedAt: new Date().toISOString(), plans: body.plans.slice(0, 50) };
          store.save();
          return send(res, 200, { ok: true, plans: store.state.jarvisPlans.plans.length });
        }
        if (p === '/api/market' && req.method === 'GET') {
          if (!opts.market) return send(res, 501, { error: 'market data is not available' });
          const symbols = String(url.searchParams.get('symbols') || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 40);
          return send(res, 200, await opts.market(symbols));
        }
        if (p === '/api/product' && req.method === 'POST') {
          if (!opts.readProduct) return send(res, 501, { error: 'link reading is not available' });
          const { url } = JSON.parse(await readBody(req));
          if (!/^https?:\/\//i.test(String(url || '')) || String(url).length > 2000) return send(res, 400, { error: 'not a web link' });
          return send(res, 200, await opts.readProduct(String(url)));
        }
        if (p === '/api/receipt' && req.method === 'POST') {
          if (!opts.readReceipt) return send(res, 501, { error: 'receipt reading is not configured' });
          const { image, mediaType, prompt } = JSON.parse(await readBody(req));
          try {
            return send(res, 200, await opts.readReceipt({ data: image, mediaType, prompt }));
          } catch (e) {
            return send(res, e.code === 'no_key' ? 501 : 422, { error: e.message, code: e.code });
          }
        }
        // An uploaded payslip, bank statement or e-wallet statement (base64), read by the same reader as Discord
        // and the drop folders. A password typed for a locked PDF is used for this file only and never saved.
        if (p === '/api/document' && req.method === 'POST') {
          if (!opts.readDocument) return send(res, 501, { error: 'document reading is not available' });
          const b = JSON.parse(await readBody(req, MAX_DOC));
          if (!b || typeof b.data !== 'string' || !b.data) return send(res, 400, { error: 'no file' });
          const out = await opts.readDocument({
            data: b.data, name: String(b.name || 'upload').slice(0, 120), mediaType: String(b.mediaType || '').slice(0, 80),
            want: ['payslip', 'statement'].includes(b.want) ? b.want : null, who: ['a', 'b'].includes(b.who) ? b.who : null,
            by: b.by === 'b' ? 'b' : 'a', password: typeof b.password === 'string' && b.password ? b.password.slice(0, 200) : null
          });
          return send(res, 200, Object.assign(out, { state: store.state }));
        }
        return send(res, 404, { error: 'not found' });
      }

      if (req.method !== 'GET' || !PUBLIC.some(re => re.test(p))) return send(res, 404, 'Not found', 'text/plain');
      // Nothing of the app is served until this device has signed in with the personal link.
      if (!signedIn) return send(res, 401, p === '/index.html' ? LOCKED : 'Locked', p === '/index.html' ? 'text/html; charset=utf-8' : 'text/plain');
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return send(res, 404, 'Not found', 'text/plain');
      const font = path.extname(file) === '.woff2' ? { 'Cache-Control': 'private, max-age=604800' } : {};   // fonts never change: let the browser keep them
      return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream', font);
    } catch (e) {
      return send(res, e.status || 400, { error: e.status ? e.message : 'bad request' });
    }
  });
}

module.exports = { createServer, PUBLIC };
