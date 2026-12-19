#!/usr/bin/env node
// Starts the bot. If Supabase is configured, your data is fetched from it first
// (see lib/remote.js and docs/SUPABASE.md), then the bot runs as usual.
const path = require('path');
const fs = require('fs');
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile) && process.loadEnvFile) process.loadEnvFile(envFile);

const remote = require('./lib/remote');
const storage = require('./lib/storage');

(async () => {
  if (remote.configure(process.env)) await remote.prefetch(storage.dataFile(process.env, path.join(__dirname, 'lib')));
  require('./bot');
})().catch(e => { console.error(e.message); process.exit(1); });
