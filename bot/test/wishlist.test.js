const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const FP = require('../lib/engine');
const { Store } = require('../lib/store');
const P = require('../lib/product');
const W = require('../lib/wishlist');

const NOW = new Date('2026-11-23T04:00:00Z');   // noon in Manila
function store() {
  const st = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'surplus-w-')), 's.json'), { timezone: 'Asia/Manila', appKey: 'k' });
  const s = FP.coupleFor('PH'); s.transactions = []; s.goalTx = [];
  st.merge(s);
  return st;
}
const publicDns = async () => [{ address: '93.184.216.34' }];

test('reads the price a shop page publishes (JSON-LD, product meta tags)', () => {
  const ld = `<html><head><title>x</title><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},{"@type":"Product","name":"DualSense Wireless Controller","image":["https://img.example/c.jpg"],"offers":{"@type":"Offer","price":"3590.00","priceCurrency":"PHP"}}]}</script></head></html>`;
  const a = P.parseHtml(ld, 'https://www.lazada.com.ph/products/dualsense-i123.html');
  assert.deepEqual([a.site, a.title, a.price, a.how], ['Lazada', 'DualSense Wireless Controller', 3590, 'page']);
  const og = `<meta property="og:title" content="Nintendo Switch 2 | DataBlitz"><meta property="product:price:amount" content="23,995.00"><meta property="product:price:currency" content="PHP"><meta property="og:image" content="//cdn.shop/s2.jpg">`;
  const b = P.parseHtml(og, 'https://ecommerce.datablitz.com.ph/products/switch-2');
  assert.deepEqual([b.title, b.price, b.image], ['Nintendo Switch 2', 23995, 'https://cdn.shop/s2.jpg']);
});

test('reads a peso price from listing text (FB Marketplace style) and from Discord\'s preview', () => {
  const fb = P.parseHtml('<meta property="og:title" content="₱15,000 · iPhone 12 128GB"><meta property="og:description" content="Used, good condition">', 'https://www.facebook.com/marketplace/item/123/');
  assert.deepEqual([fb.site, fb.title, fb.price, fb.how], ['Facebook Marketplace', 'iPhone 12 128GB', 15000, 'text']);
  const e = P.fromEmbeds([{ url: 'https://shopee.ph/x-i.1.2', title: 'Logitech G304 Wireless Mouse | Shopee Philippines', description: '₱1,295.00 | Free shipping', thumbnail: { url: 'https://cf.shopee.ph/m.jpg' } }]);
  assert.deepEqual([e.site, e.title, e.price, e.how], ['Shopee', 'Logitech G304 Wireless Mouse', 1295, 'preview']);
  assert.equal(P.merge({ price: 1299, how: 'text' }, { price: 1295, how: 'page' }).price, 1295, 'a stated price beats text');
  assert.equal(P.pesoIn('PHP 2,499.50 only'), 2499.5);
  assert.equal(P.pesoIn('128GB storage'), null);
});

test('a captcha or login page gives no product, so you type the price', () => {
  const r = P.parseHtml('<title>Security Check</title>', 'https://www.lazada.com.ph/products/x.html');
  assert.equal(r.title, null); assert.equal(r.price, null);
});

test('links to private addresses are never fetched, even through a redirect', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '169.254.169.254', '::1', '172.20.0.1']) assert.ok(P.isPrivateIp(ip), ip);
  assert.ok(!P.isPrivateIp('93.184.216.34'));
  await assert.rejects(P.assertPublic('http://localhost:8787/api/state', async () => [{ address: '127.0.0.1' }]), /private/);
  await assert.rejects(P.assertPublic('file:///etc/passwd', publicDns), /Only web links/);
  const fetchImpl = async () => ({ status: 302, ok: false, headers: new Map([['location', 'http://169.254.169.254/latest/meta-data']]) });
  const lookup = async h => (h === '169.254.169.254' ? [{ address: '169.254.169.254' }] : [{ address: '93.184.216.34' }]);
  const r = await P.fetchProduct('https://shop.example/item', { fetchImpl: (u, o) => fetchImpl(u, o), lookup });
  assert.match(r.error, /private address/);
});

test('a Shopify store\'s public product data gives the exact price', async () => {
  const pages = {
    'https://ecommerce.datablitz.com.ph/products/ps5-slim': '<script>Shopify.shop = "x.myshopify.com"</script><meta property="og:title" content="PS5 Slim">',
    'https://ecommerce.datablitz.com.ph/products/ps5-slim.js': JSON.stringify({ title: 'PS5 Slim Digital', price: 2799000, available: true, featured_image: '//cdn.shopify.com/ps5.jpg', variants: [] })
  };
  const fetchImpl = async u => ({ status: 200, ok: true, headers: new Map(), text: async () => pages[u] });
  const r = await P.fetchProduct('https://ecommerce.datablitz.com.ph/products/ps5-slim', { fetchImpl, lookup: publicDns });
  assert.deepEqual([r.title, r.price, r.how, r.image], ['PS5 Slim Digital', 27990, 'shopify', 'https://cdn.shopify.com/ps5.jpg']);
});

test('words next to the link fill in who it is for, when, and a price', () => {
  const st = store();
  const [, b] = FP.person(st.state).names;
  const h = W.hints(`https://shopee.ph/x-i.1.2 for ${b} by Dec 2027 3,500`, st.state, '2026-11-23');
  assert.deepEqual(h, { owner: 'b', date: '2027-12', price: 3500 });
  assert.deepEqual(W.hints('https://lazada.com.ph/p/i9-s1.html', st.state, '2026-11-23'), { owner: null, date: null, price: null });
});

test('paste a link -> Add as goal -> goal saved with the link and price; price changes are reported', () => {
  const st = store();
  const item = { url: 'https://www.lazada.com.ph/products/dualsense-i1.html', site: 'Lazada', title: 'DualSense Wireless Controller', price: 3590, how: 'page', image: 'https://img/c.jpg' };
  const id = W.newPending(st, item, { by: 'a', text: item.url, today: '2026-11-23' });
  const card = W.pendingMessage(st, id);
  assert.match(card.embeds[0].description, /₱3,590/);
  assert.equal(card.components[0].components[0].custom_id, `link:add:${id}`);
  const modal = W.modal(st, id, '2026-11-23');
  assert.ok(modal.title.length <= 45 && modal.components.length <= 5);
  const target = modal.components[1].components[0];
  assert.equal(target.value, '3590');
  const r = W.save(st, id, { name: 'DualSense controller', target: '3590', date: '2027-03', owner: 'both', saved: '500' }, { now: NOW });
  assert.match(r.reply.content, /New goal \*\*\[DualSense controller\]/);
  const g = st.state.goals.find(x => x.name === 'DualSense controller');
  assert.deepEqual([g.url, g.site, g.price, g.owner, g.startSaved], [item.url, 'Lazada', 3590, 'joint', 500]);
  // Next day: due for a check; the price dropped.
  const tomorrow = new Date(NOW.getTime() + 24 * 3600000);
  assert.ok(W.checksDue(st, tomorrow).some(x => x.id === g.id));
  const note = W.applyCheck(st, g.id, { price: 3190 }, tomorrow);
  assert.match(note.content, /now \*\*₱3,190\*\*.*was ₱3,590/);
  assert.equal(note.components[0].components[0].custom_id, `link:retarget:${g.id}:3190`);
  assert.match(W.retarget(st, g.id, 3190), /₱3,590 → \*\*₱3,190/);
  // Small wobbles and unreadable pages say nothing.
  assert.equal(W.applyCheck(st, g.id, { price: 3195 }, new Date(tomorrow.getTime() + 86400000)), null);
  assert.equal(W.applyCheck(st, g.id, { price: null, error: 'the shop answered 403' }, new Date(tomorrow.getTime() + 2 * 86400000)), null);
  assert.equal(st.state.goals.find(x => x.id === g.id).price, 3195);
});

test('no price read: the form is left for you to type it', () => {
  const st = store();
  const id = W.newPending(st, { url: 'https://shopee.ph/x-i.1.2', site: 'Shopee', title: null, price: null, error: 'the shop answered 403' }, { today: '2026-11-23' });
  assert.match(W.pendingMessage(st, id).embeds[0].description, /Couldn't open the page/);
  assert.equal(W.modal(st, id, '2026-11-23').components[1].components[0].value, undefined);
});
