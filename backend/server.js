'use strict';
const http = require('http');
const { Pool } = require('pg');
const { createRepo } = require('./src/repo');
const { createApi } = require('./src/api');

const env = process.env;
for (const k of ['DATABASE_URL', 'APP_PASSWORD', 'SESSION_SECRET']) {
  if (!env[k]) { console.error(`Missing environment variable ${k}. See README.md → Deploy.`); process.exit(1); }
}

// Local and Render-internal hosts (no dot) speak plain TCP; hosted providers need TLS.
const host = new URL(env.DATABASE_URL).hostname;
const local = host === 'localhost' || host === '127.0.0.1' || !host.includes('.');
const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 5, // free tiers allow few connections
  idleTimeoutMillis: 30000,
  ssl: local ? false : { rejectUnauthorized: env.DATABASE_SSL_VERIFY === 'true' }
});
pool.on('error', err => console.error('Idle database connection dropped:', err.message)); // free DBs suspend; never crash

const repo = createRepo((text, params) => pool.query(text, params));
const handle = createApi({
  repo,
  user: env.APP_USER || 'admin',
  password: env.APP_PASSWORD,
  secret: env.SESSION_SECRET,
  origins: (env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean)
});

async function start() {
  // A free database may still be waking up: retry instead of crashing the deploy.
  for (let i = 1; ; i++) {
    try { await repo.init(); break; }
    catch (err) {
      if (i >= 8) throw err;
      console.error(`Database not ready (${err.message || err.code}); retry ${i}/7`);
      await new Promise(r => setTimeout(r, 2000 * i));
    }
  }
  const server = http.createServer(handle);
  server.keepAliveTimeout = 65000; // longer than proxy idle timeouts, so connections get reused
  server.listen(env.PORT || 3000, () => console.log(`FuelFlow API listening on ${env.PORT || 3000}`));
}

start().catch(err => { console.error(err); process.exit(1); });
