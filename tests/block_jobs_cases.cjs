'use strict';
// Fixed Node entry point for test_vdr_block_jobs.py: node block_jobs_cases.cjs <case> <folder of a synthetic FURUNO or HLD-B export>.
// The jobs run in the worker code of the page (integrity_worker.js) and must give what the page's own thread gives.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto'), { Worker: Thread } = require('node:worker_threads');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src') + path.sep;
const VDRI18n = require(SRC + 'i18n.js'), VDR = require(SRC + 'vdr.js'), VDRFuruno = require(SRC + 'furuno.js');
VDRI18n.setLocale('en');
const [, , name, folder] = process.argv, sha256 = async b => createHash('sha256').update(Buffer.from(b)).digest('hex');
const modules = /INTEGRITY_WORKER_MODULES = \(([^)]+)\)/.exec(fs.readFileSync(SRC + '../build.py', 'utf8'))[1].match(/[\w.]+\.js/g);
// The disk of a file of this kind was taken out: reading it fails as in a browser, on the page and in a worker.
const lost = "const read=Blob.prototype.arrayBuffer;Blob.prototype.arrayBuffer=function(){return this.type==='lost'"
  + "?Promise.reject(new DOMException('The requested file could not be read','NotReadableError')):read.call(this);};";
Function(lost)();
const source = modules.map(n => fs.readFileSync(SRC + n, 'utf8')).join('\n');
let sent = 0, broken = false;
globalThis.Worker = class {
  constructor() {
    if (broken) throw Error('no worker here');
    const body = "const {parentPort,workerData}=require('node:worker_threads');global.self=globalThis;global.postMessage=d=>parentPort.postMessage(d);" + lost
      + "Function('module','require',workerData)(undefined,undefined);parentPort.on('message',data=>self.onmessage({data}));";
    this.thread = new Thread(body, { workerData: source, eval: true });
    this.thread.on('message', data => this.onmessage({ data })); this.thread.on('error', e => this.onerror(e));
  }
  postMessage(data) { sent++; this.thread.postMessage(data); }
  terminate() { this.thread.terminate(); }
};
const Jobs = require(SRC + 'jobs.js');
const blockJobs = () => Jobs.blocks(source, 3, sha256);
// How often each file is read here is counted; one can be gone.
class Counted extends Blob {
  constructor(parts, gone) { super(parts, { type: gone ? 'lost' : '' }); this.gone = gone; this.reads = 0; }
  async arrayBuffer() { this.reads++; if (this.gone) throw Object.assign(Error('The browser says so in English.'), { name: 'NotReadableError' }); return super.arrayBuffer(); }
}
const entries = (change = {}) => fs.readdirSync(folder, { recursive: true }).map(n => n.replaceAll('\\', '/')).filter(n => fs.statSync(path.join(folder, n)).isFile()).sort().map(n => {
  const data = fs.readFileSync(path.join(folder, n));
  if (n === change.name) data[data.length >> 1] ^= 1;
  return { path: 'Case/' + path.basename(folder) + '/' + n, size: data.length, file: new Counted([data], n === change.lost) };
});
const plain = value => JSON.stringify(value, (k, v) => v instanceof Blob ? 'file of ' + v.size : v);
const failure = work => work.then(() => null, e => ({ key: e.i18nKey, params: e.i18nParams, text: e.message }));
const index = (list, run) => VDR.indexEntries(list, null, { hash: sha256, run });
const CASES = {
  async same() {
    const list = entries(), jobs = blockJobs(), here = await index(list), there = await index(list, jobs.run), indexed = sent, blocks = [];
    for (const b of here.furunoBlocks) if (b.block) {
      const job = { file: b.block.file, path: b.path, blockId: b.blockId, start: b.start, sha256: b.block.sha256 };
      const x = await VDRFuruno.JOBS.readCheckedBlock(job, sha256), y = await jobs.run('readCheckedBlock', job), z = await jobs.run('readCheckedBlock', { ...job, sha256: '0'.repeat(64) });
      // What playing and exporting need of it: the sound and the screens.
      const part = { file: b.block.file, path: b.path, id: b.blockId, sha256: b.block.sha256 }, members = r => [r.hash, r.bytes, [...r.members].map(([n, d]) => [n, d.length, createHash('sha256').update(d).digest('hex')])];
      const u = members(await VDRFuruno.JOBS.soundAndScreens(part, sha256)), v = members(await jobs.run('soundAndScreens', part)), w = members(await jobs.run('soundAndScreens', { ...part, sha256: '0'.repeat(64) }));
      blocks.push([plain(x) === plain(y) && plain(u) === plain(v), y.r.records.length, y.r.radar.length, z.r === null && z.hash === x.hash && w[0] === u[0] && !w[2].length, v[2].map(m => m[0].replace(/\d.*/, '')).join(' ')]);
    }
    jobs.close();
    return { equal: plain(here) === plain(there), size: plain(here).length, jobs: indexed, files: list.length, blocks };
  },
  // Sentences that cannot be of their block: left out with their reason, which the worker says as the page does.
  async odd() {
    const list = entries(), jobs = blockJobs(), index_ = await index(list, jobs.run), out = [];
    for (const b of index_.furunoBlocks) {
      const job = { file: b.block.file, path: b.path, blockId: b.blockId, start: b.start, sha256: b.block.sha256 }, told = r => r.unread && [r.unread.path, r.unread.error.i18nKey, r.unread.error.i18nParams, r.unread.until - r.unread.start, r.unread.sentences];
      const x = (await VDRFuruno.JOBS.readCheckedBlock(job, sha256)).r, y = (await jobs.run('readCheckedBlock', job)).r;
      out.push([x.records.length, x.radar.length, told(x), plain([y.records, y.radar, told(y)]) === plain([x.records, x.radar, told(x)])]);
    }
    jobs.close();
    return out;
  },
  async damaged() {
    const file = fs.readdirSync(folder).sort().filter(n => /^(block|serial)\./.test(n))[1], list = entries({ name: file }), jobs = blockJobs();
    const result = { here: await failure(index(list)), there: await failure(index(list, jobs.run)) };
    jobs.close();
    return result;
  },
  async lost() {
    const file = fs.readdirSync(folder).sort().filter(n => /^(block|serial)\./.test(n))[1], list = entries({ lost: file }), jobs = blockJobs();
    const result = { file, indexing: await failure(index(list, jobs.run)), loading: await failure(jobs.run('readCheckedBlock', { path: 'Case/' + file, file: new Blob([new Uint8Array(3 << 20)], { type: 'lost' }) })) };   // a large one is read by the worker
    jobs.close();
    return result;
  },
  async without() {
    broken = true;
    const list = entries(), jobs = blockJobs(), here = await index(entries()), there = await index(list, jobs.run);
    jobs.close();
    return { equal: plain(here) === plain(there), jobs: sent, twice: list.filter(e => e.file.reads > 1).length };
  },
  // The first file of the index, and one in the middle, that can no longer be read: asked for once, and named.
  async gone() {
    const files = fs.readdirSync(folder).sort().filter(n => /^(block|serial)\./.test(n)), out = [];
    for (const lost of [files[0], files[3]]) {
      const list = entries({ lost }), jobs = blockJobs(), e = await failure(index(list, jobs.run)); jobs.close();
      out.push({ key: e.key, named: !!e.params?.path.includes(lost), reads: list.find(x => x.path.endsWith('/' + lost)).file.reads });
    }
    return out;
  },
  // HLD-B without its lists: a damaged and an empty recording are left out by both, each with its reason; a file that is gone is named.
  async hldb() {
    const [damaged, lost] = entries().filter(e => e.path.endsWith('.ogg') && e.size).map(e => e.path.split('/').slice(2).join('/'));
    const list = change => entries(change).filter(e => !e.path.endsWith('/digest.txt')), jobs = blockJobs();
    const here = await index(list({ name: damaged })), there = await index(list({ name: damaged }), jobs.run), result = { equal: plain(here) === plain(there), jobs: sent,
      files: here.hldb.files, damaged, unread: there.unread.map(x => [x.path, x.error.i18nKey, x.error.message]), empty: there.hldb.empty_audio.length };
    result.lost = [lost, await failure(index(list({ lost }), jobs.run))];
    jobs.close();
    return result;
  }
};
CASES[name]().then(r => { console.log(JSON.stringify(r)); process.exit(0); }, e => { console.error(e); process.exit(1); });
