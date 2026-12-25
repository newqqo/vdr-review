'use strict';
// Fixed Node entry point for test_vdr_block_jobs.py: node block_jobs_cases.cjs <case> <folder of a synthetic FURUNO export>.
// The jobs run in the worker code of the page (integrity_worker.js) and must give what the page's own thread gives.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto'), { Worker: Thread } = require('node:worker_threads');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src') + path.sep;
const VDR = require(SRC + 'vdr.js'), VDRFuruno = require(SRC + 'furuno.js'), VDRWorkers = require(SRC + 'workers.js');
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
// The page's own function, with the names it finds there.
const app = fs.readFileSync(SRC + 'app.js', 'utf8'), from = app.indexOf('function blockJobs()'), to = app.indexOf('async function readScreenFile(');
const blockJobs = Function('INTEGRITY_WORKER_SRC', 'VDRWorkers', 'workerLimit', 'VDRI18n', 'VDRFuruno', 'sha256', app.slice(from, to) + ';return blockJobs;')(
  source, VDRWorkers, 3, { getLocale: () => 'en' }, VDRFuruno, sha256);
const entries = (change = {}) => fs.readdirSync(folder).sort().map(n => {
  const data = fs.readFileSync(path.join(folder, n));
  if (n === change.name) data[data.length >> 1] ^= 1;
  return { path: 'Case/' + path.basename(folder) + '/' + n, size: data.length, file: new Blob([data], { type: n === change.lost ? 'lost' : '' }) };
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
      blocks.push([plain(x) === plain(y), y.r.records.length, y.r.radar.length, z.r === null && z.hash === x.hash]);
    }
    jobs.close();
    return { equal: plain(here) === plain(there), size: plain(here).length, jobs: indexed, files: list.length, blocks };
  },
  async damaged() {
    const file = fs.readdirSync(folder).sort().filter(n => /^(block|serial)\./.test(n))[1], list = entries({ name: file }), jobs = blockJobs();
    const result = { here: await failure(index(list)), there: await failure(index(list, jobs.run)) };
    jobs.close();
    return result;
  },
  async lost() {
    const file = fs.readdirSync(folder).sort().filter(n => /^(block|serial)\./.test(n))[1], list = entries({ lost: file }), jobs = blockJobs();
    const result = { file, indexing: await failure(index(list, jobs.run)), loading: await failure(jobs.run('readCheckedBlock', list.find(e => e.path.endsWith('/' + file)))) };
    jobs.close();
    return result;
  },
  async without() {
    broken = true;
    const list = entries(), jobs = blockJobs(), here = await index(list), there = await index(list, jobs.run);
    jobs.close();
    return { equal: plain(here) === plain(there), jobs: sent };
  }
};
CASES[name]().then(r => { console.log(JSON.stringify(r)); process.exit(0); }, e => { console.error(e); process.exit(1); });
