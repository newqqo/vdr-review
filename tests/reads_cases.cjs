// SPDX-License-Identifier: MIT
'use strict';
// Fixed Node entry point for test_vdr_reads.py: node reads_cases.cjs <case>. How many files are asked for at once, and that neither the order of the answers nor a
// file that fails changes what comes out. A stand-in for a slow disk answers one question at a time, in the order the case wants.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src') + path.sep;
const VDRI18n = require(SRC + 'i18n.js'), VDR = require(SRC + 'vdr.js'), VDRLocal = require(SRC + 'local.js'), VDRFuruno = require(SRC + 'furuno.js'), VDRVee = require(SRC + 'vee.js');
const app = fs.readFileSync(SRC + 'app.js', 'utf8').replace(/\r\n/g, '\n');
const { itu, aac, minutes } = require('./load_cases.cjs');
const sha256 = async data => createHash('sha256').update(new Uint8Array(data)).digest('hex'), digest = text => createHash('sha256').update(text).digest('hex');
const failure = work => work.then(() => null, e => e.message), settle = async (n = 50) => { while (n--) await new Promise(done => setImmediate(done)); };
let seed = 11;
const ORDERS = { first: () => 0, last: n => n - 1, any: n => { seed = seed * 48271 % 2147483647; return seed % 1009 % n; } };
/** Whoever asks waits here; one is answered at a time. */
function disk(order = 'first') {
  const waiting = [], d = { asked: 0, peak: 0, stopped: false, ask() { d.asked++; return new Promise(done => { waiting.push(done); d.peak = Math.max(d.peak, waiting.length); }); } };
  const turn = () => { if (waiting.length && !d.stopped) waiting.splice(ORDERS[order](waiting.length), 1)[0](); setImmediate(turn); };
  setImmediate(turn); return d;
}
/** A folder for every minute, with a sound file, a picture and a sentence file each; `bad` names what cannot be opened or listed. */
function tree(d, count, bad = []) {
  const file = name => ({ kind: 'file', name, async getFile() { opened.push(name); await d.ask(); if (bad.includes(name)) throw Error(name); return { name, size: name.length, lastModified: 1 }; } });
  const dir = (name, inside) => ({ kind: 'directory', name, async *entries() { if (bad.includes(name)) throw Error(name); for (const x of inside) yield [x.name, x]; } }), opened = [];
  const root = dir('EXPORT', [file('top.dat'), ...Array.from({ length: count }, (_, i) => dir('m' + i, [file('a' + i + '.dat'), file('b' + i + '.png'), file('c' + i + '.dat'), ...(i === 2 ? [dir('deep', [file('deep.dat')])] : [])]))]);
  return { opened, walk: report => VDRLocal.walkFolder(root, p => p.endsWith('.dat'), report) };
}
/** The part of the page between two texts, as a function of the names it uses. */
const part = (from, to, names, end = '') => Function(...names, 'return async () => {' + app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from))) + end + '};');
const CASES = {
  // While the first folder is still awaited, the next ones are asked for; no more than a bounded number.
  async folders() {
    const out = {};
    for (const order of ['first', 'last', 'any']) {
      const d = disk(order), t = tree(d, 60), counts = [], entries = await t.walk(n => counts.push(n));
      out[order] = [entries.map(e => [e.path, e.size, !!e.file].join()), counts, t.opened];
    }
    const d = disk(); d.stopped = true;
    const t = tree(d, 200); t.walk().catch(() => {}); await settle(400);
    return { same: [out.last, out.any].map(x => JSON.stringify(x) === JSON.stringify(out.first)), entries: out.first[0].slice(0, 12), counts: out.first[1].slice(0, 5), opened: out.first[2].slice(0, 7), ahead: t.opened.length };
  },
  // A nearly full window followed by one folder much wider than the window. Replies come in reverse order.
  async wideFolder() {
    const run = async bad => {
      const d = disk('last'), counts = [], opened = [];
      const dir = (name, n, child) => ({ name, kind: 'directory', async *entries() {
        for (let i = 0; i < n; i++) yield [i + '.dat', { kind: 'file', async getFile() {
          opened.push(name + '/' + i + '.dat'); await d.ask();
          if (bad && name === 'wide' && i === 0) throw Error('lost');
          return { size: i, lastModified: 1 };
        } }];
        yield ['skip.txt', { kind: 'file' }];
        if (child) yield [child.name, child];
      } });
      const root = dir('root', 63, dir('wide', 200, dir('end', 1)));
      const walk = VDRLocal.walkFolder(root, p => p.endsWith('.dat'), n => counts.push(n));
      if (bad) return [await failure(walk), d.peak, d.asked, counts];
      const entries = await walk;
      return [d.peak, counts, entries.filter(e => !e.file).map(e => e.path), entries.filter(e => e.file).map(e => e.size),
        entries.filter(e => e.file).every((e, i) => e.path.endsWith(opened[i]) && e.path.endsWith('/' + e.size + '.dat'))];
    };
    return { ok: await run(false), lost: await run(true) };
  },
  // The first folder with an error decides, however early a later one fails. As soon as one has failed nothing more is asked for: the number asked is told.
  async folderErrors() {
    const run = async (...bad) => { const d = disk('last'), t = tree(d, 60, bad), counts = [], message = await failure(t.walk(n => counts.push(n))), asked = t.opened.length; await settle(); return [message, counts, asked, t.opened.length - asked]; };
    return { file: await run('c3.dat', 'a5.dat'), listing: await run('m4', 'a9.dat'), before: await run('c3.dat', 'm4'), all: 122 };
  },
  // The report of the count ends the walk when another folder has been chosen.
  async folderStop() {
    const d = disk(), t = tree(d, 200), message = await failure(t.walk(n => { if (n > 6) throw Error('another folder'); })), asked = t.opened.length;
    await settle();
    return { message, asked, more: t.opened.length - asked };
  },
  // What cannot be opened, and the stop from the count, are told at once, also while the list of a later folder has not come and may never come.
  async lateListing() {
    const later = { kind: 'directory', name: 'later', async *entries() { await new Promise(() => {}); } };
    const walk = (getFile, report) => { const root = { kind: 'directory', name: 'EXPORT', async *entries() { yield ['a.dat', { kind: 'file', name: 'a.dat', getFile }]; yield ['later', later]; } };
      return Promise.race([failure(VDRLocal.walkFolder(root, () => true, report)), settle().then(() => 'no answer')]); };
    return { lost: await walk(async () => { throw Error('a.dat'); }), stopped: await walk(async () => ({ size: 1, lastModified: 1 }), () => { throw Error('another folder'); }) };
  },
  async formats() {
    const at = async make => { const d = disk('any'), files = minutes(20, make); for (const f of files) f.delay = d.ask; const entries = files.map(f => ({ path: f.webkitRelativePath, size: f.size, file: f }));
      const cls = await VDR.indexEntries(entries, null, { hash: sha256 }), plain = await VDR.indexEntries(entries.map(e => ({ ...e, file: Object.assign(Object.create(e.file), { delay: null }) })), null, { hash: sha256 });
      const text = x => digest(JSON.stringify(x, (k, v) => k === 'file' ? undefined : v)); return [d.asked, d.peak, text(cls) === text(plain)]; };
    return { itu: await at(ms => [itu(ms)]), aac: await at(ms => [aac('A1', ms)]) };
  },
  // Two files that cannot be read: the first in the list is named, whichever fails first. Reads after it are not waited for, and nothing more is begun.
  async damagedFiles() {
    const read = async (order, never) => { const d = disk(order), counts = []; const work = failure(VDR.mapLimit(Array.from({ length: 40 }, (_, i) => i), VDR.READ_CONCURRENCY,
      async i => { await d.ask(); if (i === never) await new Promise(() => {}); if (i === 5 || i === 9) throw Error('file ' + i); }, n => counts.push(n)));
      const said = await Promise.race([work, settle(200).then(() => 'no answer')]), asked = d.asked, told = counts.length; await settle(); return [said, d.asked - asked, counts.length - told]; };
    const any = new Set(); for (let i = 0; i < 40; i++) any.add((await read('any')).join()); return { first: await read('first'), last: await read('last'), any: [...any], behind: await read('first', 6) };
  },
  // FURUNO: the page reads for its workers. The workers here note what they were given; one kind answers at once, the other dies with the bytes it was given.
  async blockJobs() {
    const text = app.slice(app.indexOf('function blockJobs()'), app.indexOf('async function readScreenFile(')), MB = 1024 * 1024;
    const load = async dies => { const given = [], d = disk('any'); let held = 0, most = 0;
      class Sized extends Blob { constructor(size) { super([]); this.bytes = size; this.asked = 0; } get size() { return this.bytes; }
        async arrayBuffer() { this.asked++; held += this.bytes; most = Math.max(most, held); await d.ask(); return { byteLength: this.bytes }; } }
      const taken = file => { held -= file.byteLength; file.byteLength = 0; };
      const pool = { async run({ job: { file, id } }, transfer) { const read = file.byteLength !== undefined; given[id] = [read, transfer.length]; if (read) taken(file); if (dies) throw Object.assign(Error('no worker'), { workerFailure: true }); return { r: id }; }, close() {} };
      const JOBS = { async indexBlock({ file, id }) { taken(file.byteLength === undefined ? await file.arrayBuffer() : file); return id; } };
      const jobs = Function('INTEGRITY_WORKER_SRC', 'VDRWorkers', 'workerLimit', 'VDRI18n', 'VDRFuruno', 'sha256', text + ';return blockJobs();')('', { source: x => x, createPool: () => pool }, 4, VDRI18n, { JOBS }, sha256);
      const files = Array.from({ length: 40 }, (_, i) => new Sized(i === 5 ? 3 * MB : 2 * MB)), out = await VDR.mapLimit(files, VDR.READ_CONCURRENCY, (file, id) => jobs.run('indexBlock', { file, id }));
      return { order: out.every((x, i) => x === i), peak: d.peak, most: most / MB, large: given[5], others: [given[0], given[39]], asked: [files[0].asked, files[5].asked] }; };
    return { runs: await load(false), dies: await load(true) };
  },
  // A large file is read by the worker itself. The name of the browser's error comes back, by which the page knows a file that is gone.
  async largeFile() {
    const answers = [], self = { postMessage: x => answers.push(structuredClone(x)) }; class Gone extends Blob { async arrayBuffer() { throw Object.assign(Error('The browser says so in English.'), { name: 'NotReadableError' }); } }
    Function('self', 'VDRFuruno', 'VDRPackage', 'VDRI18n', fs.readFileSync(SRC + 'integrity_worker.js', 'utf8'))(self, VDRFuruno, { sha256 }, VDRI18n);
    await self.onmessage({ data: { id: 1, furuno: 'indexSplitFile', job: { file: new Gone([]), path: 'serial.1.5001', member: 'serial', size: 0 } } });
    const e = VDRI18n.lostFile(Object.assign(Error(), answers[0].error), 'serial.1.5001'); return [e.i18nKey, e.i18nParams?.path];
  },
  // FURUNO, one file for each stream: loading asks for eight files at once, as for every other recorder; of those of a block the first with an error is named.
  async blockFiles() {
    const texts = { serial: 'not a sentence\n', alarmblock: '', radar0: 'no picture', radar1: 'none', sporadic: 'none' };
    const read = async (order, bad = []) => { const d = disk(order), blocks = await Promise.all(Array.from({ length: 20 }, async (_, n) => ({ start: 0, blockId: n, members: await Promise.all(Object.entries(texts).map(async ([member, text]) => { const bytes = new TextEncoder().encode(text), named = member + '.' + n;
        return { member, path: named, sha256: bad.includes('changed ' + named) ? '0'.repeat(64) : await sha256(bytes), file: { size: bytes.length, async arrayBuffer() { await d.ask(); if (bad.includes(named)) throw Error('gone'); return bytes.slice().buffer; } } }; })) }))), out = [];
      try { for await (const { result } of VDR.orderedReads(blocks, b => VDRFuruno.readSplitBlock(b, sha256), b => b.members.reduce((sum, m) => sum + m.file.size, 0))) out.push(result); } catch (e) { return e.i18nKey + ' ' + e.i18nParams.path; }
      return [d.peak, JSON.stringify(out, (k, v) => v instanceof Error ? v.message : v)]; };
    const [first, last] = [await read('first'), await read('last')];
    return { peak: first[0], same: first[1] === last[1], sources: JSON.parse(first[1])[0].sources.map(x => x.member), lost: await read('last', ['alarmblock.7', 'radar1.7', 'changed radar0.7', 'serial.9']), changed: await read('last', ['radar1.7', 'changed alarmblock.7']) };
  },
  // .vee: a section and the one before it together; the section's own error comes first.
  async sections() {
    const section = async (d, name, bad) => { const bytes = new TextEncoder().encode(name); return { path: name, start: 0, sha256: bad === 'changed' ? 'x' : await sha256(bytes), file: { size: bytes.length, async arrayBuffer() { await d.ask(); if (bad === 'gone') throw Error('gone ' + name); return bytes.slice().buffer; } } }; };
    const log = async (own, before) => { const d = disk('last'); return [await failure(VDRVee.readLog({ ...await section(d, 'own', own), prev: await section(d, 'before', before) }, sha256)), d.peak]; };
    const names = ['S', 'VDR', 'VDRVee', 'sha256', 'inScope', 'screens'], vee = { ...VDRVee, parseText: (bytes, p) => { if (p === 't3') throw Error('damaged'); return p; }, parseDiagnostics: (bytes, at, p) => [p] };
    const page = async (order, bad = {}) => { const d = disk(order), list = kind => Promise.all(Array.from({ length: 20 }, (_, i) => section(d, kind + i, bad[kind + i]))), S = { cls: { veeDiagnostics: await list('d'), screenTexts: await list('t') } }, screens = { errors: [] };
      const both = part('    S.veeDiagnostics = [];', '    // JRC 螢幕畫面', names, part.texts)(S, VDR, vee, sha256, f => f.path !== 'd4', screens); let error = null, records; try { records = await both(); } catch (e) { error = e.message; }
      return { peak: d.peak, error, diagnostics: S.veeDiagnostics, records, errors: screens.errors.map(e => [e.path, e.error.message]) }; };
    const from = app.indexOf('        const records = [];'); part.texts = app.slice(from, app.indexOf('        screens.veeText =', from)) + 'return records;';
    const first = await page('first'), any = await page('any');
    return { own: await log('changed', 'gone'), before: await log(null, 'gone'), peak: first.peak, same: JSON.stringify(first) === JSON.stringify(any), diagnostics: first.diagnostics, records: first.records, errors: first.errors,
      lost: [(await page('last', { d7: 'gone', d9: 'gone' })).error, (await page('last', { t6: 'gone', t8: 'gone' })).error] };
  },
};
CASES[process.argv[2]]().then(r => { process.stdout.write(JSON.stringify(r)); process.exit(0); }, e => { console.error(e); process.exit(1); });
