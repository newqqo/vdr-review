// SPDX-License-Identifier: MIT
'use strict';
// Fixed Node entry point for test_vdr_reads.py: node reads_cases.cjs <case>. How many files are asked for at once, and that neither the order of the answers nor a
// file that fails changes what comes out. A stand-in for a slow disk answers one question at a time, in the order the case wants.
const VDRLocal = require('../scripts/vdr_review/src/local.js');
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
};
CASES[process.argv[2]]().then(r => { process.stdout.write(JSON.stringify(r)); process.exit(0); }, e => { console.error(e); process.exit(1); });
