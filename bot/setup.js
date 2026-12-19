#!/usr/bin/env node
// One-time setup on your computer: asks for your Discord details and saves them in
// bot/.env (only on this computer; it's git-ignored). Run again any time to change them.
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const outArg = process.argv.indexOf('--out');
const FILE = outArg > 0 && process.argv[outArg + 1] ? path.resolve(process.argv[outArg + 1]) : path.join(__dirname, '.env');
const old = {};
if (fs.existsSync(FILE)) for (const line of fs.readFileSync(FILE, 'utf8').split(/\r?\n/)) { const m = line.match(/^([A-Z_]+)=(.*)$/); if (m) old[m[1]] = m[2]; }

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let hidden = false;
rl._writeToOutput = s => { if (!hidden || /[\r\n]/.test(s)) process.stdout.write(hidden ? '\n' : s); else process.stdout.write('*'); };
// Answers are queued line by line, so pasted or piped input isn't lost.
const queue = [];
const waiting = [];
rl.on('line', l => { hidden = false; if (waiting.length) waiting.shift()(l); else queue.push(l); });
rl.on('close', () => { while (waiting.length) waiting.shift()(''); });
const nextLine = () => new Promise(res => (queue.length ? res(queue.shift()) : waiting.push(res)));
async function ask(q, def, secret) {
  const shown = def ? (secret ? ' [keep current]' : ` [${def}]`) : '';
  process.stdout.write(`${q}${shown}: `);
  hidden = !!secret;
  const a = await nextLine();
  hidden = false;
  return (a || '').trim() || def || '';
}

(async () => {
  console.log(`\nSurplus setup: your answers are saved only on this computer, in ${FILE}.\n`);
  console.log('From https://discord.com/developers/applications → your app:');
  const token = await ask('  Bot token (Bot → Reset Token → Copy)', old.DISCORD_TOKEN, true);
  const appId = await ask('  Application ID (General Information)', old.DISCORD_APP_ID);
  console.log('\nIn Discord: Settings → Advanced → Developer Mode on, then right-click your server → Copy Server ID.');
  const guild = await ask('  Server ID', old.DISCORD_GUILD_ID);
  const tz = await ask('  Time zone', old.TZ_NAME || 'Asia/Manila');
  rl.close();
  if (!token || !appId) { console.log('\nThe bot token and Application ID are needed. Run setup again when you have them.'); process.exit(1); }
  const keep = Object.entries(old).filter(([k]) => !['DISCORD_TOKEN', 'DISCORD_APP_ID', 'DISCORD_GUILD_ID', 'TZ_NAME'].includes(k));
  const lines = [
    '# Surplus settings for this computer. Keep this file private; never commit or share it.',
    `DISCORD_TOKEN=${token}`, `DISCORD_APP_ID=${appId}`, `DISCORD_GUILD_ID=${guild}`, `TZ_NAME=${tz}`,
    ...keep.map(([k, v]) => `${k}=${v}`)
  ];
  fs.writeFileSync(FILE, lines.join('\n') + '\n', { mode: 0o600 });
  console.log('\nSaved.\n');
})();
