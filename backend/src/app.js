'use strict';
const { Pool } = require('pg');
const { createRepo } = require('./repo');
const { createApi } = require('./api');

const REQUIRED = ['DATABASE_URL', 'APP_PASSWORD', 'SESSION_SECRET'];

// Builds the whole backend from environment variables. Used by server.js (a normal
// Node host) and by api/[...path].js (Vercel serverless, where `max` is 1 because
// every function instance opens its own connection and Neon's pooler does the sharing).
function createApp(env, { max = 5 } = {}) {
  for (const k of REQUIRED) {
    if (!env[k]) throw new Error(`Missing environment variable ${k}. See README.md → Deploy.`);
  }
  // Local and internal hosts (no dot) speak plain TCP; hosted providers need TLS.
  const host = new URL(env.DATABASE_URL).hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || !host.includes('.');
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
    ssl: local ? false : { rejectUnauthorized: env.DATABASE_SSL_VERIFY === 'true' }
  });
  pool.on('error', err => console.error('Idle database connection dropped:', err.message)); // never crash on it

  const repo = createRepo((text, params) => pool.query(text, params));

  // Creates tables once per process. A sleeping database may need a few tries to wake;
  // a failure is not cached, so the next request tries again.
  let initialised = null;
  const ready = (tries = 3) => {
    if (!initialised) {
      initialised = (async () => {
        for (let i = 1; ; i++) {
          try { return await repo.init(); }
          catch (err) {
            if (i >= tries) throw err;
            console.error(`Database not ready (${err.message || err.code}); retry ${i}/${tries - 1}`);
            await new Promise(r => setTimeout(r, 1000 * i));
          }
        }
      })().catch(err => { initialised = null; throw err; });
    }
    return initialised;
  };

  const handle = createApi({
    repo,
    user: env.APP_USER || 'admin',
    password: env.APP_PASSWORD,
    secret: env.SESSION_SECRET,
    origins: (env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean),
    ready: () => ready()
  });

  return { handle, ready, pool };
}

module.exports = { createApp };
