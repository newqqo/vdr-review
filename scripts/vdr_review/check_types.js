#!/usr/bin/env node
// 型別檢查：只檢查開頭寫了 `// @ts-check` 的 src/*.js，用 TypeScript 編譯器 API（不輸出檔案、不下載任何東西）。
// Type check of the source files that opt in with `// @ts-check` (in their first lines), using the TypeScript
// compiler API: no output files, nothing is downloaded. The modules of the page are declared here (moduleGlobals),
// other globals (Leaflet, the build header) in types/globals.d.ts.
//
// TypeScript is found through the VDR_TYPESCRIPT environment variable (a package folder or its lib/typescript.js)
// or require.resolve('typescript'). CI installs exactly typescript@6.0.3 with npm --no-save.
//
//   node scripts/vdr_review/check_types.js            check, exit 1 on any error
//   node scripts/vdr_review/check_types.js --list     also print the checked files
'use strict';
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const SRC = path.join(HERE, 'src');
const GLOBALS = path.join(HERE, 'types', 'globals.d.ts');
// A module that loads in Node as well (module.exports there) is CommonJS to TypeScript, not a global. Each is declared under the
// name it hands itself out by, but not those that only other modules (VDR, the readers) or workers use: a direct use is then found.
const INNER = new Set(['ais', 'alignment', 'conning', 'g7221', 'g726', 'h264', 'jrc', 'mp2', 'nmea', 'speex', 'vee_directory'].map(name => name + '.js'));
const moduleGlobals = () => fs.readdirSync(SRC).filter(name => name.endsWith('.js') && !INNER.has(name)).map(name => {
  const text = fs.readFileSync(path.join(SRC, name), 'utf8'), given = [...text.matchAll(/\b(?:root|globalThis)\.([A-Z]\w*) ?=(?![=>])/g)].pop() || /\bmodule\.exports = ([A-Z]\w*);/.exec(text);
  return given && text.includes('module.exports') ? `declare const ${given[1]}: typeof import('../src/${name}');\n` : '';
}).join('');
// The two large files that hold the page together are checked without what the DOM types cannot know: which kind of
// element an id or an event's target is, what the page adds to an Error, and that a handler called by the code itself
// needs no event. What is left are names that do not exist, functions and results of other modules used in the wrong
// way, and calls with wrong arguments.
const PAGE = ['app.js', 'editor.js'].map(name => path.join(SRC, name));
const DOM_CODES = new Set([2322, 2339, 2345, 2551]);
const isPageError = (d, text) => !(DOM_CODES.has(d.code)
    && /\b(on )?type '\(?(\w*Element|EventTarget|ParentNode|PointerEvent|Error|Window|DataTransferItem|typeof globalThis|\(this: GlobalEventHandlers)\b/.test(text))
  && !(d.code === 2554 && /\.on[a-z]+$/.test(d.file.text.slice(Math.max(0, d.start - 20), d.start + d.length)));

function loadTypeScript() {
  const tried = [];
  for (const id of [process.env.VDR_TYPESCRIPT, 'typescript']) {
    if (!id) continue;
    try {
      return require(require.resolve(id, { paths: [process.cwd(), HERE] }));
    } catch (error) {
      tried.push(id + ': ' + error.message.split('\n')[0]);
    }
  }
  console.error('TypeScript not found. Set VDR_TYPESCRIPT to a typescript package folder, or install it with\n'
    + '  npm install --no-save --no-package-lock typescript@6.0.3\n' + tried.map(t => '  tried ' + t).join('\n'));
  process.exit(2);
}

// Opting in is a `// @ts-check` line before any code, as TypeScript itself requires.
function optedIn(file) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(0, 5)) {
    if (/^\s*\/\/\s*@ts-check\b/.test(line)) return true;
    if (line.trim() && !line.trim().startsWith('//') && !line.startsWith('#!')) return false;
  }
  return false;
}

function main() {
  const ts = loadTypeScript();
  const files = fs.readdirSync(SRC).filter(name => name.endsWith('.js')).sort()
    .map(name => path.join(SRC, name)).filter(optedIn);
  if (!files.length) { console.error('no source file opts in with // @ts-check'); return 2; }
  const options = {
    allowJs: true,
    checkJs: true, // reported below only for files with // @ts-check and for PAGE; other required modules are read for their types
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: [],
    strict: false,
    noImplicitAny: true, // or a name missing from a plain object, such as what a module hands out, would pass; its own messages are left out below
    noUnusedLocals: true,
    skipLibCheck: true,
    maxNodeModuleJsDepth: 0,
  };
  const host = ts.createCompilerHost(options), read = host.readFile;
  host.readFile = file => path.resolve(file) === GLOBALS ? read(file) + moduleGlobals() : read(file);
  const program = ts.createProgram([GLOBALS, ...files, ...PAGE], options, host);
  const checked = new Set([GLOBALS, ...files].map(f => path.resolve(f))), page = new Set(PAGE.map(f => path.resolve(f)));
  const diagnostics = ts.getPreEmitDiagnostics(program)
    .filter(d => !(d.code >= 7005 && d.code <= 7057))
    .filter(d => !d.file || checked.has(path.resolve(d.file.fileName))
      || page.has(path.resolve(d.file.fileName)) && isPageError(d, ts.flattenDiagnosticMessageText(d.messageText, ' ')));
  if (process.argv.includes('--list')) for (const f of files) console.log('checked ' + path.relative(process.cwd(), f));
  if (diagnostics.length) {
    process.stdout.write(ts.formatDiagnostics(diagnostics, host));
    console.log(diagnostics.length + ' type error(s) in ' + files.length + ' checked file(s), TypeScript ' + ts.version);
    return 1;
  }
  console.log('type check passed: ' + files.length + ' file(s) in full, and ' + PAGE.length + ' without the kinds of page elements, TypeScript ' + ts.version);
  return 0;
}

process.exitCode = main();
