'use strict';
// Standalone Node server (Render, Koyeb, a VPS…). On Vercel, api/[...path].js is used instead.
const http = require('http');
const { createApp } = require('./src/app');

let app;
try { app = createApp(process.env); }
catch (err) { console.error(err.message); process.exit(1); }

// A free database may still be waking up: retry instead of crashing the deploy.
app.ready(8).then(() => {
  const server = http.createServer(app.handle);
  server.keepAliveTimeout = 65000; // longer than proxy idle timeouts, so connections get reused
  const port = process.env.PORT || 3000;
  server.listen(port, () => console.log(`FuelFlow API listening on ${port}`));
}).catch(err => { console.error(err); process.exit(1); });
