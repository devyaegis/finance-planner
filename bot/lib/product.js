// Read a product link (DataBlitz, Lazada, Shopee, TikTok Shop, FB Marketplace, any shop):
// title, price, picture. No AI and no private shop APIs: only what the page publishes
// for link previews and search engines (JSON-LD, Open Graph / product meta tags, a
// Shopify store's public product .js), plus Discord's own link preview. Anything we
// can't read, you confirm or type in the form.
const dns = require('dns').promises;
const net = require('net');

const SITES = [
  [/(^|\.)datablitz\.com\.ph$/, 'DataBlitz'],
  [/(^|\.)lazada\.(com\.ph|com|sg|co\.th|com\.my|vn|co\.id)$|(^|\.)lzd\.co$/, 'Lazada'],
  [/(^|\.)shopee\.(ph|com|sg|com\.my|co\.th|vn|co\.id)$|(^|\.)shp\.ee$/, 'Shopee'],
  [/(^|\.)tiktok\.com$/, 'TikTok Shop'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|fb\.watch)$/, 'Facebook Marketplace'],
  [/(^|\.)carousell\.(ph|com|sg)$/, 'Carousell'],
  [/(^|\.)amazon\.[a-z.]+$|(^|\.)amzn\.(to|asia)$/, 'Amazon'],
  [/(^|\.)zalora\.com\.ph$/, 'Zalora'],
  [/(^|\.)(pcexpress|easypc|dynaquestpc|villman)\.com\.ph$/, null]
];

function siteName(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\.|^m\./, ''); } catch (_) { return null; }
  for (const [re, name] of SITES) if (re.test(host)) return name || host;
  return host;
}

// Links in a message (Discord wraps some in <>).
function findUrls(text) {
  return [...String(text || '').matchAll(/<?(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"])>?/gi)].map(m => m[1]).slice(0, 3);
}

// "₱1,299.00", "PHP 1,299", "P1,299", "Php1299" -> 1299 (the first peso amount in the text)
function pesoIn(text) {
  const m = String(text || '').match(/(?:₱|\bPHP\s?|\bPhp\s?|\bP(?=\s?\d[\d,]{2,}))\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const v = parseFloat(m[1].replace(/,/g, ''));
  return v > 0 ? v : null;
}

const decode = s => String(s || '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\s+/g, ' ').trim();

function meta(html, ...keys) {
  for (const k of keys) {
    const esc = k.replace(/[.:]/g, m => `\\${m}`);
    const re1 = new RegExp(`<meta[^>]+(?:property|name|itemprop)\\s*=\\s*["']${esc}["'][^>]*?content\\s*=\\s*["']([^"']*)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content\\s*=\\s*["']([^"']*)["'][^>]*?(?:property|name|itemprop)\\s*=\\s*["']${esc}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    if (m && m[1].trim()) return decode(m[1]);
  }
  return null;
}

// Shop names tacked onto titles: "Item | Lazada PH", "Buy Item Online | Shopee Philippines"
function cleanTitle(t) {
  if (!t) return null;
  let s = decode(t)
    .replace(/\s*[|\-–—]\s*(Lazada|Shopee|TikTok( Shop)?|DataBlitz|Facebook|Carousell|Zalora|Amazon)[^|]*$/i, '')
    .replace(/^Buy\s+/i, '').replace(/\s+(Online\s+)?(at|in|on)\s+(Best|Low) Price.*$/i, '').replace(/\s+online\s*$/i, '')
    .replace(/^₱\s?[\d,.]+\s*[·|-]\s*/, '')   // FB Marketplace: "₱15,000 · iPhone 12"
    .trim();
  return s.length > 120 ? s.slice(0, 117) + '…' : s || null;
}

// JSON-LD Product (what Google reads): offers.price / lowPrice.
function fromJsonLd(html) {
  const out = {};
  const blocks = [...html.matchAll(/<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const visit = node => {
    if (!node || typeof node !== 'object' || out.price) return;
    if (Array.isArray(node)) return node.forEach(visit);
    const type = [].concat(node['@type'] || []).join(' ');
    if (/Product|Offer|ProductGroup/i.test(type)) {
      if (!out.title && node.name) out.title = String(node.name);
      if (!out.image && node.image) { const im = [].concat(node.image)[0]; out.image = typeof im === 'string' ? im : im && im.url; }
      for (const o of [].concat(node.offers || (type.includes('Offer') ? node : []))) {
        if (!o || typeof o !== 'object') continue;
        const p = parseFloat(String(o.price != null ? o.price : o.lowPrice != null ? o.lowPrice : (o.priceSpecification || {}).price || '').replace(/,/g, ''));
        if (p > 0) { out.price = p; out.currency = o.priceCurrency || (o.priceSpecification || {}).priceCurrency || null; break; }
      }
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') visit(v);
  };
  for (const b of blocks) { try { visit(JSON.parse(b.trim())); } catch (_) { /* malformed block: skip */ } }
  return out;
}

// Everything a page publishes about itself. how = where the price came from.
function parseHtml(html, url) {
  html = String(html || '');
  const ld = fromJsonLd(html);
  const r = { url, site: siteName(url), title: null, price: null, currency: null, image: null, how: null };
  const metaPrice = meta(html, 'product:price:amount', 'og:price:amount', 'price', 'twitter:data1');
  const metaCur = meta(html, 'product:price:currency', 'og:price:currency', 'priceCurrency');
  if (ld.price) Object.assign(r, { price: ld.price, currency: ld.currency, how: 'page' });
  else if (metaPrice && (parseFloat(metaPrice.replace(/[^\d.]/g, '')) > 0)) {
    r.price = /₱|php/i.test(metaPrice) ? pesoIn(metaPrice) : parseFloat(metaPrice.replace(/,/g, '').replace(/[^\d.]/g, ''));
    r.currency = metaCur; r.how = 'page';
  }
  const title = meta(html, 'og:title', 'twitter:title') || ld.title || (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1];
  const desc = meta(html, 'og:description', 'description', 'twitter:description');
  if (!r.price) {   // a peso amount in the title or description (FB Marketplace, many small shops)
    const p = pesoIn(title) || pesoIn(desc);
    if (p) Object.assign(r, { price: p, currency: 'PHP', how: 'text' });
  }
  r.title = cleanTitle(title);
  r.image = meta(html, 'og:image', 'og:image:url', 'twitter:image') || ld.image || null;
  if (r.image && r.image.startsWith('//')) r.image = 'https:' + r.image;
  if (r.currency && !/^(PHP|₱)$/i.test(r.currency)) r.foreign = r.currency.toUpperCase();
  if (r.price) r.price = Math.round(r.price * 100) / 100;
  // A login or captcha page isn't the product.
  if (/^(log ?in|facebook|lazada|shopee|tiktok|security check|access denied|just a moment)/i.test(r.title || '') && !r.price) r.title = null;
  return r;
}

// Discord's own link preview (message.embeds): title, description, thumbnail.
function fromEmbeds(embeds, url) {
  const e = (embeds || []).find(x => x && (x.url || x.title)) || null;
  if (!e) return null;
  const text = [e.title, e.description, ...(e.fields || []).map(f => `${f.name} ${f.value}`)].join(' \n ');
  const price = pesoIn(text);
  return {
    url: e.url || url, site: siteName(e.url || url),
    title: cleanTitle(e.title), price, currency: price ? 'PHP' : null,
    image: (e.thumbnail && (e.thumbnail.url || e.thumbnail.proxyURL)) || (e.image && (e.image.url || e.image.proxyURL)) || null,
    how: price ? 'preview' : null
  };
}

// Combine readings: a price the page states beats one found in text.
function merge(...rs) {
  const list = rs.filter(Boolean);
  const out = Object.assign({}, list[0] || {});
  for (const k of ['url', 'site', 'title', 'image']) out[k] = list.map(r => r[k]).find(Boolean) || null;
  const rank = { shopify: 0, page: 1, preview: 2, text: 3 };
  const best = list.filter(r => r.price > 0).sort((a, b) => (rank[a.how] ?? 9) - (rank[b.how] ?? 9))[0];
  Object.assign(out, best ? { price: best.price, currency: best.currency, how: best.how, foreign: best.foreign } : { price: null, how: null });
  return out;
}

/* ---------- fetching, safely ---------- */

// Only public web addresses: no localhost, home network or cloud metadata addresses.
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || (v.startsWith('::ffff:') && isPrivateIp(v.slice(7)));
}
async function assertPublic(url, lookup = dns.lookup) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only web links (http/https) can be read.');
  if (u.username || u.password) throw new Error('Links with a login in them are not read.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('That link points to a private address.');
}

const UA = 'Mozilla/5.0 (compatible; SurplusPlanner/1.0; household price check)';
const MAX_BYTES = 3 * 1024 * 1024;

async function get(url, { fetchImpl = globalThis.fetch, lookup, accept = 'text/html,application/xhtml+xml', timeout = 10000 } = {}) {
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(current, lookup);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetchImpl(current, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en-PH,en;q=0.9' } });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { current = new URL(res.headers.get('location'), current).toString(); continue; }
      if (!res.ok) throw new Error(`the shop answered ${res.status}`);
      const len = +res.headers.get('content-length') || 0;
      if (len > MAX_BYTES) throw new Error('page too large');
      const body = await res.text();
      return { url: current, body: body.slice(0, MAX_BYTES), type: res.headers.get('content-type') || '' };
    } finally { clearTimeout(t); }
  }
  throw new Error('too many redirects');
}

// A Shopify store (DataBlitz and many PH shops) publishes /products/<handle>.js with the price in centavos.
async function shopify(pageUrl, html, opts) {
  if (!/Shopify\.shop|cdn\.shopify\.com|shopify-section/i.test(html)) return null;
  const u = new URL(pageUrl);
  const m = u.pathname.match(/^(.*\/products\/[^/?#]+)/);
  if (!m) return null;
  try {
    const { body } = await get(`${u.origin}${m[1].replace(/\.js$/, '')}.js`, Object.assign({}, opts, { accept: 'application/json' }));
    const j = JSON.parse(body);
    const variant = (j.variants || []).find(v => String(v.id) === u.searchParams.get('variant')) || null;
    const cents = variant ? variant.price : j.price;
    if (!(cents > 0)) return null;
    return { url: pageUrl, site: siteName(pageUrl), title: cleanTitle(j.title + (variant && variant.title && variant.title !== 'Default Title' ? ` (${variant.title})` : '')), price: cents / 100, currency: 'PHP', image: j.featured_image ? (j.featured_image.startsWith('//') ? 'https:' + j.featured_image : j.featured_image) : null, how: 'shopify', available: j.available !== false };
  } catch (_) { return null; }
}

// Read a product link. Never throws: returns what it could read, plus `error` if the page wouldn't load.
async function fetchProduct(url, opts = {}) {
  try {
    const page = await get(url, opts);
    const fromPage = parseHtml(page.body, page.url);
    const shop = await shopify(page.url, page.body, opts);
    const r = merge(shop, fromPage);
    r.url = url; r.finalUrl = page.url;
    return r;
  } catch (e) {
    return { url, site: siteName(url), title: null, price: null, image: null, how: null, error: e.name === 'AbortError' ? 'the shop took too long to answer' : e.message };
  }
}

module.exports = { siteName, findUrls, pesoIn, parseHtml, fromEmbeds, merge, fetchProduct, cleanTitle, isPrivateIp, assertPublic };
