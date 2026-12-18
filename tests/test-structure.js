'use strict';
// Guards the frontend module split: every file is loaded exactly once, nothing is
// orphaned, and no two modules define the same name (a later file would silently win).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const dir = path.join(__dirname, '..', 'frontend');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const loaded = [...html.matchAll(/<script src="(js\/[^"]+)"><\/script>/g)].map(m => m[1]);
const onDisk = fs.readdirSync(path.join(dir, 'js')).map(f => 'js/' + f).sort();

assert.deepEqual([...loaded].sort(), onDisk, 'index.html must load every js/ file exactly once');
assert.equal(new Set(loaded).size, loaded.length, 'a module is loaded twice');
assert.equal(loaded[0], 'js/core.js', 'core.js must load first');
assert.equal(loaded.at(-1), 'js/boot.js', 'boot.js must load last');

const seen = new Map();
for (const f of loaded) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  new vm.Script(src, { filename: f }); // throws on a syntax error
  if (f !== 'js/core.js') assert.ok(src.startsWith("'use strict';"), f + ' must start with use strict');
  const names = [
    ...[...src.matchAll(/^(?:async\s+)?function\s+(\w+)/gm)].map(m => m[1]),
    ...[...src.matchAll(/^(?:const|let|var)\s+(\w+)/gm)].map(m => m[1]),
    ...[...src.matchAll(/^((?:VIEWS|SUB)\.\w+)\s*=/gm)].map(m => m[1])
  ];
  for (const n of names) {
    assert.ok(!seen.has(n), `${n} is defined in both ${seen.get(n)} and ${f}`);
    seen.set(n, f);
  }
}
console.log(`Structure checks passed: ${loaded.length} modules, ${seen.size} top-level names, no duplicates or orphans.`);
