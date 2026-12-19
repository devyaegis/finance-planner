#!/usr/bin/env node
/*
 * Inline the CSS and local scripts into one HTML file you can open offline,
 * email to yourself, or host anywhere.
 *   node tools/bundle.js                 -> dist/surplus-planner.html
 *   node tools/bundle.js --fragment out  -> body-only fragment (no <html>/<head>)
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const fragment = args.includes('--fragment');
const out = args.find(a => !a.startsWith('--')) || path.join(root, 'dist', 'surplus-planner.html');

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
// Fonts go in as data URLs, so the single file still shows Fraunces and Montserrat offline.
const inlineFonts = css => css.replace(/url\('\.\.\/(fonts\/[\w.-]+\.woff2)'\)/g, (_, f) =>
  `url('data:font/woff2;base64,${fs.readFileSync(path.join(root, f)).toString('base64')}')`);
html = html.replace(/<link rel="preload" href="fonts\/[^"]+"[^>]*>\r?\n/g, '');
html = html.replace(/<link rel="stylesheet" href="(css\/[^"]+)">/g, (_, f) =>
  `<style>\n${inlineFonts(fs.readFileSync(path.join(root, f), 'utf8'))}\n</style>`);
html = html.replace(/<script src="(js\/[^"]+)"><\/script>/g, (_, f) =>
  `<script>\n${fs.readFileSync(path.join(root, f), 'utf8').replace(/<\/script/gi, '<\\/script')}\n</script>`);

if (fragment) {
  const title = html.match(/<title>.*?<\/title>/)[0];
  const head = html.slice(html.indexOf('<head>') + 6, html.indexOf('</head>'));
  const styles = head.slice(head.indexOf('<style>'), head.lastIndexOf('</style>') + 8);
  const links = head.split('\n').filter(l => /fonts\.g|claude:viewport/.test(l)).join('\n');
  const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
  html = `${title}\n${links}\n${styles}\n${body}`;
}

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`Wrote ${out} (${(html.length / 1024).toFixed(0)} KB)`);
