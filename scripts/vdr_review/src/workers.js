// @ts-check
// MIT. The single-file build supplies blob URLs. A worker has at most one
// outstanding message, so progress, results and failures all belong to one job.
(function (/** @type {any} */ root) {
'use strict';
function createPool(url, limit, failure, { sharedSession = false, tagged = false } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('Invalid worker limit');
  const slots = new Set(), waiting = [];
  let closed = false, nextId = 0;
  function settle(task, result, error) {
    task.signal?.removeEventListener('abort', task.abort);
    if (task.signal?.aborted) task.reject(task.signal.reason);
    else if (error) task.reject(error);
    else task.resolve(result);
  }
  function finish(slot, result, error) {
    const task = slot.task;
    slot.task = null;
    if (!task) return;
    settle(task, result, error);
    pump();
  }
  function transportError(reason) {
    const e = reason instanceof Error && Object.isExtensible(reason) ? reason : failure(reason?.message || reason);
    e.workerFailure = true;
    return e;
  }
  function discard(slot, error) {
    if (!slots.delete(slot)) return;
    slot.worker.terminate();
    // A crashed display decoder loses its outstanding session. As before,
    // report that failure to every request on it, then start fresh.
    if (sharedSession && error?.workerFailure) {
      for (const task of waiting.splice(0)) settle(task, null, error);
    }
    finish(slot, null, error);
  }
  function open() {
    const w = new root.Worker(url), slot = { worker: w, task: null };
    slots.add(slot);
    w.onmessage = ({ data }) => {
      // Late progress, errors or results must never satisfy a new request
      // on a reused worker. A missing tag is a protocol failure.
      if (!slot.task) return;
      const id = slot.task.job.id;
      if (data == null || (id != null && data.id == null)) { discard(slot, transportError()); return; }
      if (id != null && data.id !== id) return;
      if (data.type === 'prog') {
        try { slot.task.progress?.(data.done / data.n); }
        catch (error) { discard(slot, error); }
      }
      else if (typeof data.error === 'string') finish(slot, null, failure(data.error));
      else if (data.error) finish(slot, null, Object.assign(new Error(data.error.message), data.error));
      else finish(slot, data);
    };
    w.onerror = e => { e?.preventDefault?.(); discard(slot, transportError(e?.message)); };
    w.onmessageerror = () => discard(slot, transportError());
    return slot;
  }
  function pump() {
    while (!closed && waiting.length) {
      let slot = [...slots].find(s => !s.task);
      if (!slot && slots.size === limit) return;
      // Recheck at dispatch. A pending read-ahead may now be visible.
      const first = sharedSession ? waiting.findIndex(t => t.visible?.()) : -1;
      const task = first > 0 ? waiting.splice(first, 1)[0] : waiting.shift();
      try {
        slot ||= open();
        slot.task = task;
        slot.worker.postMessage(task.job, task.transfer);
      } catch (error) {
        if (slot) {
          slot.task = null;
          // Display requests have unique IDs. A synchronous clone failure
          // never reached the decoder and needn't discard its verified state.
          if (!sharedSession || task.job.id == null) { slots.delete(slot); slot.worker.terminate(); }
        }
        settle(task, null, transportError(error));
      }
    }
  }
  function run(job, transfer = [], progress, signal, visible) {
    return new Promise((resolve, reject) => {
      if (closed) { reject(failure()); return; }
      // Display decoders supply their own IDs for cancellation.
      if (tagged) job = { ...job, id: ++nextId };
      const task = /** @type {any} */ ({ job, transfer, progress, resolve, reject, signal, visible });
      if (signal) {
        if (signal.aborted) { reject(signal.reason); return; }
        task.abort = () => {
          const index = waiting.indexOf(task);
          if (index >= 0) {
            waiting.splice(index, 1);
            settle(task, null, signal.reason);
          } else {
            const slot = [...slots].find(s => s.task === task);
            if (slot) {
              // Only decoders supplying their own IDs understand cancel.
              // Retire other workers before reusing their capacity.
              if (tagged || job.id == null) { discard(slot, signal.reason); return; }
              try { slot.worker.postMessage({ id: job.id, cancel: true }); }
              catch (_) { discard(slot, signal.reason); return; }
              finish(slot, null, signal.reason);
            }
          }
        };
        signal.addEventListener('abort', task.abort, { once: true });
      }
      waiting.push(task);
      pump();
    });
  }
  function close() {
    closed = true;
    for (const t of waiting.splice(0)) settle(t, null, failure());
    for (const slot of slots) discard(slot, failure());
  }
  function warm(count = 1) {
    // Only start workers. No files or messages are sent. A failed start
    // is retried by the regular path, which owns error reporting.
    if (!closed) try {
      while (slots.size < Math.min(limit, count)) open();
    } catch (_) {}
  }
  return { run, close, warm, get size() { return slots.size; } };
}
/**
 * The code of a worker. The page holds every module once, so build.py gives only an outline, in which {{g726.js}} stands
 * for the text of the script element with that name.
 * @param {string} outline
 * @param {(name: string) => string} [read]
 */
function source(outline, read = name => root.document.querySelector(`script[data-module="${name}"]`).textContent) {
  return outline.replace(/\{\{([\w.]+)\}\}/g, (_, name) => read(name));
}
const api = { createPool, source };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRWorkers = api;
})(globalThis);
