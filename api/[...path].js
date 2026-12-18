'use strict';
// Vercel serverless entry: every /api/* request runs this function.
const { createApp } = require('../backend/src/app');

// One connection per instance; use Neon's pooled (-pooler) connection string.
const app = createApp(process.env, { max: 1 });

module.exports = (req, res) => app.handle(req, res);
