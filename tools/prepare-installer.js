'use strict';
// Generate an empty installer seed from the same hardware-aware defaults as runtime.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const start = source.indexOf('function defaultDB()');
const end = source.indexOf('function ensureData()', start);
if (start < 0 || end < 0) throw new Error('Cannot find the application database defaults.');
const context = vm.createContext({ Date });
vm.runInContext(source.slice(start, end), context);
const defaults = JSON.parse(JSON.stringify(context.defaultDB()));
require('../src/storage').validate(defaults, defaults);
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
fs.writeFileSync(path.join(root, 'build', 'default-db.json'), JSON.stringify(defaults, null, 2));
console.log('Prepared empty database seed (hardware only, no business records).');
