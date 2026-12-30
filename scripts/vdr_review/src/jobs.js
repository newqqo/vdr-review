// @ts-check
// Worker clients on the main thread. The pool in workers.js owns the message protocol.
// The audio and display decoders live with the page. Each folder or screen scan owns its verification pool.
(function (/** @type {any} */ root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports;
/** @type {typeof import('./workers.js')} */
const Workers = node ? require('./workers.js') : root.VDRWorkers;
const I18n = node ? require('./i18n.js') : root.VDRI18n;
const Furuno = node ? require('./furuno.js') : root.VDRFuruno;
const Hldb = node ? require('./hldb.js') : root.VDRHldb;
const Mp3 = node ? require('./mp3.js') : root.VDRMp3;
const Listen = node ? require('./listen.js') : root.VDRListen;

const capacity = () => Math.max(1, Math.min(4, (root.navigator?.hardwareConcurrency || 2) - 1));
const workerURL = source => URL.createObjectURL(new Blob([Workers.source(source)], { type: 'text/javascript' }));
/** @typedef {{ source: string, limit: number, uiError: (key: string, params?: any) => Error, target: Window }} PageJobs */

/** @param {PageJobs} options */
function audio({ source, limit, uiError, target }) {
  const url = workerURL(source);
  const pool = Workers.createPool(url, limit, message => message ? new Error(message) : uiError('decodeFailed'), { tagged: true });
  function close() { pool.close(); URL.revokeObjectURL(url); }
  target.addEventListener('pagehide', e => { if (!e.persisted) close(); });

  function warmAudio(audio) {
    // Compile while the reviewer chooses a window, including a playback slot. Native AAC and FURUNO skip this pool.
    const count = Object.values(audio).filter(files => !['aac', 'vorbis', 'pcm'].includes(files[0]?.codec)).length;
    pool.warm(count);
  }
  function decodeChannel(ch, job, onProg) {
    // A short .vee period costs less than starting a cold worker.
    if (job.codec === 'mp3' && !pool.size && job.samples <= 16 * job.rate)
      return Mp3.decode(job.bytes, job.path, job.prime);
    // Transfer the large samples and private G.726 copy. Keep compressed inputs for a local retry.
    const transfer = job.parts ? job.parts.map(p => p.payload) : job.pcm ? [job.pcm.buffer] : [];
    return pool.run({ ...job, ch, locale: I18n.getLocale() }, transfer, onProg);
  }
  // The enhancement is worked out in the background, so that typing never waits for it.
  async function mix(parts, options) {
    if (options.enhanced) try {
      const { pcm, rate, channels } = await pool.run({ codec: 'mix', parts, options, envelope: false });
      // The worker transfers a buffer. The player counts signed samples for the WAV header and duration.
      return { pcm: new Int16Array(pcm), rate, channels };
    } catch (e) { if (!e.workerFailure) throw e; }
    return Listen.mix(parts, options);
  }
  return { warmAudio, decodeChannel, mix, close };
}

/** Keep each display on one decoder, sharing four file sessions across the case. @param {PageJobs} options */
function displays({ source, limit, uiError, target }) {
  const url = workerURL(source), lanes = [];
  let jobId = 0;
  function hlvLane(unit, displays) {
    const count = Math.max(1, Math.min(limit, displays));
    const lane = Math.max(0, unit) % count;
    return lanes[lane] ||= {
      pool: Workers.createPool(url, 1, detail => uiError('radar.decodeDetail', { detail: detail || 'worker' }), { sharedSession: true }),
      sessionLimit: Math.ceil((4 - lane) / count)
    };
  }
  function hlvDecode(job, visible, unit = 0, displays = 1, signal) {
    const { pool, sessionLimit } = hlvLane(unit, displays);
    const request = { ...job, id: ++jobId, sessionLimit };
    return pool.run(request, [job.buffer], null, signal, visible).then(data => data.bmp);
  }
  target.addEventListener('pagehide', e => {
    if (e.persisted) return;
    lanes.forEach(({ pool }) => pool.close());
    URL.revokeObjectURL(url);
  });
  function warmDisplay(unit, displays) { hlvLane(unit, displays).pool.warm(); }
  return { warmDisplay, hlvDecode };
}

/** Open only for scans that need a worker. @param {string} source @param {number} limit */
function integrity(source, limit) {
  const url = workerURL(source);
  const pool = Workers.createPool(url, limit, message => new Error(message), { tagged: true });
  return { run: pool.run, close() { pool.close(); URL.revokeObjectURL(url); } };
}

// The jobs of furuno.js and hldb.js on their files. Read eight files at a time on the page, at most 16 MiB in all.
// Larger files are read by the worker itself. An unavailable worker leaves the same job to this thread.
function blocks(source, limit, sha256) {
  const HANDED_OVER = 2 * 1024 * 1024;
  let pool;
  return {
    async run(name, job) {
      pool ||= integrity(source, limit);
      const file = job.file instanceof Blob && job.file.size <= HANDED_OVER ? await job.file.arrayBuffer() : null;
      if (job.file instanceof Blob) try {
        const result = await pool.run({ name, job: file ? { ...job, file } : job, locale: I18n.getLocale() }, file?.byteLength ? [file] : []);
        return result.r;
      } catch (e) { if (!e.workerFailure) throw e; }
      // A transferred buffer is detached. Only then does the fallback need to read the file again.
      return (Furuno.JOBS[name] || Hldb.JOBS[name])(file && file.byteLength === job.file.size ? { ...job, file } : job, sha256);
    },
    close() { pool?.close(); }
  };
}
const api = { capacity, audio, displays, integrity, blocks };
if (node) module.exports = api;
else root.VDRJobs = api;
})(globalThis);
