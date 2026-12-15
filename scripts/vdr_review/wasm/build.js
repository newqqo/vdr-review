// SPDX-License-Identifier: MIT
// node scripts/vdr_review/wasm/build.js [--check] [mp2 ...]
// Rebuilds the WebAssembly in src/<name>.js from wasm/<name>.kernel.js. The JS modules are source too:
// only the base64 after the /* wasm:base64 */ marker is generated. --check fails if any embedded copy is out of date.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const requested = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const check = process.argv.includes('--check');
const names = fs.readdirSync(__dirname)
  .filter(f => f.endsWith('.kernel.js')).map(f => f.slice(0,-10)).sort();
if (requested.some(n => !names.includes(n))) throw Error('Expected one of ' + names);
for (const name of requested.length ? requested : names) {
  const build = require('./' + name + '.kernel.js');
  const bytes = build();
  const target = path.join(__dirname, '..', 'src', name + '.js');
  const text = fs.readFileSync(target,'utf8');
  const marker = /\/\* wasm:base64 \*\/ '[a-z0-9+/=]*'/gi;
  if (text.match(marker)?.length !== 1) throw Error('Missing or duplicate wasm marker in ' + name);
  const next = text.replace(marker, "/* wasm:base64 */ '" + Buffer.from(bytes).toString('base64') + "'");
  const changed = next !== text;
  if (changed && check) process.exitCode = 1;
  if (changed && !check) fs.writeFileSync(target, next);
  console.log(name, bytes.length, 'bytes', changed ? check ? 'out of date' : 'embedded' : 'identical');
}
