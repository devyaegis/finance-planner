#!/usr/bin/env node
// Passwords for locked bank statements and payslips, stored on this PC only.
//   node passwords.js add gcash      asks for the password (not shown, not saved in your shell history)
//   node passwords.js list           labels only, never the passwords
//   node passwords.js remove gcash
// Every saved password is tried on a locked PDF. Statements waiting in Statements/Locked/
// are opened automatically within a minute of adding the right one.
const pw = require('./lib/passwords');

const [cmd, label] = process.argv.slice(2);

function ask(question) {
  return new Promise(resolve => {
    const stdin = process.stdin;
    process.stdout.write(question);
    let input = '';
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = ch => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { stdin.removeListener('data', onData); if (stdin.isTTY) stdin.setRawMode(false); stdin.pause(); process.stdout.write('\n'); return resolve(input); }
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (c === '\u007f' || c === '\b') input = input.slice(0, -1);
        else input += c;
      }
    };
    stdin.on('data', onData);
  });
}

(async () => {
  if (cmd === 'add' && label) {
    const p = await ask(`Password for "${label}" (not shown): `);
    if (!p) { console.log('Nothing saved.'); return; }
    const n = pw.add(label, p);
    console.log(`Saved. ${n} password${n === 1 ? '' : 's'} in ${pw.file()} (only you can read it). Locked statements waiting in the folder open within a minute.`);
  } else if (cmd === 'list') {
    const list = pw.load();
    console.log(list.length ? list.map(x => `- ${x.label}`).join('\n') : 'No passwords saved yet.');
  } else if (cmd === 'remove' && label) {
    console.log(pw.remove(label) ? `Removed "${label}".` : `No password called "${label}".`);
  } else {
    console.log('usage: node passwords.js add <label> | list | remove <label>\n  label: anything that reminds you which it is, e.g. gcash, bpi-card');
  }
})();
