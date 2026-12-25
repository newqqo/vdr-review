// 背景解 HLD-B 畫面（.hlv 內的 H.264，用 h264.js）。同一個檔保留解碼狀態：往後播放只需再解下一張；
// 往回跳時從已核對的解碼狀態繼續，沒有才從第一張（IDR）重新解。輸出 24 位元 BMP（由上而下）。
// 色彩換算用全範圍 BT.601：實例的 SPS 沒有 VUI（沒寫色彩範圍與矩陣），而 Y 實際用到 0–255，背景黑在 Y 3–14；
// 以全範圍 BT.601 換算時畫面的純色落在 0／255 附近（例：綠色回波 0,245,0），用 BT.709 會超出 0–255。
(function (root) {
'use strict';
const MAX_SESSIONS = 4;
const sessions = new Map();
const MAX_CHECKPOINT_BYTES = 48 * 1024 * 1024;
const FILE_BYTES = 16 * 1024 * 1024;
function sessionLimit(job) {
  return Math.min(MAX_SESSIONS, Math.max(1, job.sessionLimit || MAX_SESSIONS));
}

// A screenImage request has already read and SHA-256 checked the entire
// file. Only reuse a prefix of that same file which decoded successfully.
// Never jump over an unchecked NAL, even if the next picture is an IDR.
function savePrefix(s, job) {
  if (!s.decoder.checkpoint || !s.out || s.next >= job.nals.length ||
      (s.out - 1) % s.stride || s.points.has(s.out)) return;
  if (s.points.size >= 12) return;
  const budget = MAX_CHECKPOINT_BYTES / MAX_SESSIONS * sessionLimit(job);
  const state = s.decoder.checkpoint(Math.min(FILE_BYTES, budget) - s.pointBytes);
  if (!state) return;
  // The file in use comes first. Those before it give up their points, the
  // one not used for longest first and its last point first; they are
  // saved again when that file is decoded again.
  let over = state.bytes - budget;
  for (const active of sessions.values()) over += active.pointBytes;
  for (const other of sessions.values()) {
    if (other === s) continue;
    for (const [out, point] of [...other.points].reverse()) {
      if (over <= 0) break;
      other.points.delete(out);
      other.pointBytes -= point.state.bytes;
      over -= point.state.bytes;
    }
  }
  if (s.out === 1) {
    // Estimate how many later, multi-reference checkpoints will fit.
    // Share the space between files while keeping enough room for a
    // midpoint on a typical 1280x1024 three-reference stream.
    let full = Math.max(1, state.bytes);
    for (const seq of state.sequences) if (seq) full = Math.max(full, 3 * seq.width * seq.height * seq.refs);
    const room = Math.max(0, Math.min(FILE_BYTES, budget) - state.bytes);
    const slots = Math.min(8, 1 + Math.floor(room / full));
    s.stride = Math.max(2, Math.ceil((job.nals.length - s.next) / slots));
  }
  s.points.set(s.out, { next: s.next, state });
  s.pointBytes += state.bytes;
}

function position(s, job, H264) {
  if (s.held.has(job.picture)) return;
  const rewind = job.picture < s.out;
  let start = rewind ? 0 : s.out;
  for (const n of s.points.keys()) if (n > start && n <= job.picture) start = n;
  if (!rewind && start === s.out) return;
  const point = s.points.get(start);
  if (point) s.decoder.resume(point.state);
  else s.decoder = H264.createWorkerDecoder ? H264.createWorkerDecoder() : H264.createDecoder();
  s.next = point?.next || 0;
  s.out = start;
  s.flushed = false;
  s.held.clear();
}

// MIT. Fixed 8,192-pixel blocks, including the last partial block.
function kernel() {
  // Rebuild with node scripts/vdr_review/wasm/build.js. No fetch, dynamic JS, or shared memory.
  const encoded = /* wasm:base64 */ 'AGFzbQEAAAABBQFgAX8AAwIBAAUEAQEBAQcUAgZtZW1vcnkCAAdjb252ZXJ0AAAK6QcB5gcQAX8BfwF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXtBgMABIQIDQCAB/QIDACEDIAH9AgOAQP0MgACAAIAAgACAAIAAgACAAP2RASEEIAH9AgOAgAH9DIAAgACAAIAAgACAAIAAgAD9kQEhBSAEIAX9DQABEBECAxITBAUUFQYHFhchBiAEIAX9DQgJGBkKCxobDA0cHQ4PHh8hByADIARBAf2LAf2OASAE/QzR4tHi0eLR4tHi0eLR4tHi/YIB/Y4BIQggAyAF/ZEBIAb9DOanLknmpy5J5qcuSeanLkn9ugH9DACAAAAAgAAAAIAAAACAAAD9rgFBEP2sASAH/Qzmpy5J5qcuSeanLknmpy5J/boB/QwAgAAAAIAAAACAAAAAgAAA/a4BQRD9rAH9hQH9jgEhCiADIAX9jgEgBv0MAADpZgAA6WYAAOlmAADpZv26Af0MAIAAAACAAAAAgAAAAIAAAP2uAUEQ/awBIAf9DAAA6WYAAOlmAADpZgAA6Wb9ugH9DACAAAAAgAAAAIAAAACAAAD9rgFBEP2sAf2FAf2OASEMIAH9AgMIIQMgAf0CA4hA/QyAAIAAgACAAIAAgACAAIAA/ZEBIQQgAf0CA4iAAf0MgACAAIAAgACAAIAAgACAAP2RASEFIAQgBf0NAAEQEQIDEhMEBRQVBgcWFyEGIAQgBf0NCAkYGQoLGhsMDRwdDg8eHyEHIAMgBEEB/YsB/Y4BIAT9DNHi0eLR4tHi0eLR4tHi0eL9ggH9jgEhCSADIAX9kQEgBv0M5qcuSeanLknmpy5J5qcuSf26Af0MAIAAAACAAAAAgAAAAIAAAP2uAUEQ/awBIAf9DOanLknmpy5J5qcuSeanLkn9ugH9DACAAAAAgAAAAIAAAACAAAD9rgFBEP2sAf2FAf2OASELIAMgBf2OASAG/QwAAOlmAADpZgAA6WYAAOlm/boB/QwAgAAAAIAAAACAAAAAgAAA/a4BQRD9rAEgB/0MAADpZgAA6WYAAOlmAADpZv26Af0MAIAAAACAAAAAgAAAAIAAAP2uAUEQ/awB/YUB/Y4BIQ0gCCAJ/WYhDiAKIAv9ZiEPIAwgDf1mIRAgAiAOIA/9DQAQAAERAAISAAMTAAQUAAUgEP0NAAEQAwQRBgcSCQoTDA0UD/0LBAAgAiAOIA/9DRUABhYABxcACBgACRkAChogEP0NABUCAxYFBhcICRgLDBkOD/0LBBAgAiAOIA/9DQALGwAMHAANHQAOHgAPHwAgEP0NGgECGwQFHAcIHQoLHg0OH/0LBCAgAUEQaiEBIAJBMGohAiABIABIDQALCw==';
  const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
    : typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64')
    : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  return new WebAssembly.Instance(new WebAssembly.Module(code)).exports;
}
const wasm = kernel(), arena = wasm.memory.buffer;
const yIn = new Uint8Array(arena, 0, 8192), uIn = new Uint8Array(arena, 8192, 8192);
const vIn = new Uint8Array(arena, 16384, 8192), bgr = new Uint8Array(arena, 24576, 3*8192);

// 4:4:4 的 Y、Cb、Cr 平面轉成 BMP（BITMAPINFOHEADER，24 位元，高度取負值＝由上而下）。16.16 定點換算並四捨五入。
function yuvToBmp(pic) {
  const w = pic.width, h = pic.height, n = w * h;
  if (!(w > 0 && h > 0) || pic.y.length < n || pic.cb.length < n || pic.cr.length < n) throw new Error('h264.unsupported: picture planes are not 4:4:4');
  const row = (w * 3 + 3) & ~3, size = 54 + row * h, out = new Uint8ClampedArray(size), dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d; dv.setUint32(2, size, true); dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true); dv.setInt32(18, w, true); dv.setInt32(22, -h, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true);
  dv.setUint32(34, row * h, true); dv.setInt32(38, 2835, true); dv.setInt32(42, 2835, true);
  const { y, cb, cr } = pic;
  if (row === w * 3 && Number.isInteger(w) && Number.isInteger(h)
      && y instanceof Uint8Array && cb instanceof Uint8Array && cr instanceof Uint8Array) {
    for (let p = 0; p < n; p += 8192) {
      const size = Math.min(n - p, 8192);
      yIn.set(y.subarray(p, p + size));
      uIn.set(cb.subarray(p, p + size));
      vIn.set(cr.subarray(p, p + size));
      wasm.convert(size);
      out.set(size === 8192 ? bgr : bgr.subarray(0, 3*size), 54 + 3*p);
    }
    return new Uint8Array(out.buffer);
  }
  for (let j = 0, i = 0; j < h; j++) {
    let o = 54 + j * row;
    for (let x = 0; x < w; x++, i++) {
      const Y = y[i] * 65536 + 32768, u = cb[i] - 128, v = cr[i] - 128;
      out[o++] = (Y + 116130 * u) >> 16;              // B = Y + 1.772 Cb
      out[o++] = (Y - 22554 * u - 46802 * v) >> 16;   // G = Y − 0.344136 Cb − 0.714136 Cr
      out[o++] = (Y + 91881 * v) >> 16;               // R = Y + 1.402 Cr
    }
  }
  return new Uint8Array(out.buffer);
}

// job：key（檔的路徑）、sha256、buffer（整檔）、nals（[位置, 長度]，解碼順序）、picture（第幾張，0 起）。
// 輸出順序等於解碼順序（實例沒有 B 畫面），所以第 k 個輸出的畫面就是第 k 張。
function* decodeSteps(job, H264, borrow) {
  let s = sessions.get(job.key);
  if (!s || s.sha256 !== job.sha256) {
    s = { sha256: job.sha256, decoder: H264.createWorkerDecoder ? H264.createWorkerDecoder() : H264.createDecoder(),
      next: 0, out: 0, held: new Map(), flushed: false, points: new Map(), pointBytes: 0, stride: Math.max(2, Math.ceil(job.nals.length / 8)) };
  }
  sessions.delete(job.key); sessions.set(job.key, s);
  const limit = sessionLimit(job);
  while (sessions.size > limit) sessions.delete(sessions.keys().next().value);
  const bytes = new Uint8Array(job.buffer);
  try {
    // Checkpoints can also contain the requested picture itself. Leave
    // the cursor intact on a hit. Only BMP conversion may borrow pixels.
    if (borrow && s.decoder.retained) {
      let hit = s.decoder.retained(job.picture);
      if (hit) return hit;
      for (const p of s.points.values()) {
        hit = s.decoder.retained(job.picture, p.state);
        if (hit) return hit;
      }
    }
    position(s, job, H264);
    while (!s.held.has(job.picture)) {
      let pics;
      if (s.next < job.nals.length) {
        const [o, n] = job.nals[s.next++], nal = bytes.subarray(o, o + n);
        // Output order is decoding order. No earlier picture is observable
        // after this request. Ask the private decoder to retain only its
        // references while advancing. A null result counts one hidden picture.
        const hidden = s.out < job.picture - (borrow ? 0 : 1);
        pics = H264.createWorkerDecoder ? s.decoder.decodeNal(nal, hidden, borrow) : s.decoder.decodeNal(nal);
      }
      else if (!s.flushed) { s.flushed = true; pics = s.decoder.flush(); }
      else throw new Error('h264.corrupt: picture ' + job.picture + ' is missing');
      for (const p of pics) {
        if (p !== null) s.held.set(s.out, p);
        s.out++;
      }
      if (pics.length) savePrefix(s, job);
      if (!s.held.has(job.picture)) {
        if (s.held.size) trimPictures(s);
        yield;
      }
    }
  } catch (e) { sessions.delete(job.key); throw e; }
  const pic = s.held.get(job.picture);
  // Only the worker can borrow pixels, and only up to BMP conversion.
  // Other callers may transfer or overwrite the returned planes.
  if (borrow) { s.held.delete(job.picture); return pic; }
  trimPictures(s);
  return s.held.has(job.picture) ? { ...pic, y: pic.y.slice(), cb: pic.cb.slice(), cr: pic.cr.slice() } : pic;
}
function trimPictures(s) {
  let size = 0;
  for (const [k, p] of [...s.held].reverse()) {
    size += p.y.byteLength + p.cb.byteLength + p.cr.byteLength;
    if (size > 8 * 1024 * 1024 || k < s.out - 2) s.held.delete(k);
  }
}
function decodePicture(job, H264, borrow = false) {
  const steps = decodeSteps(job, H264, borrow);
  let result;
  do { result = steps.next(); } while (!result.done);
  return result.value;
}

const api = { yuvToBmp, decodePicture, sessions };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
  // Yield between NAL units so a subsequent seek can abandon the old job.
  // Only the running generator touches the decoder, including during a yield.
  const queue = [];
  // Let seek/cancel messages run between slices without nested timer
  // clamping. Alternate ports so one receive queue cannot drain all
  // continuations in a single event-loop turn.
  const wake = typeof root.MessageChannel === 'function' ? new root.MessageChannel() : null;
  let sender = wake?.port1;
  if (wake) wake.port1.onmessage = wake.port2.onmessage = advance;
  function resumeSoon() {
    if (!sender) { setTimeout(advance, 0); return; }
    sender.postMessage(null);
    sender = sender === wake.port1 ? wake.port2 : wake.port1;
  }
  let active = null;
  function advance() {
    while (active || queue.length) {
      if (!active) active = queue.shift();
      const { job, steps } = active;
      try {
        const start = performance.now();
        while (!active.cancelled) {
          const result = steps.next();
          if (result.done) {
            const bmp = yuvToBmp(result.value);
            root.postMessage({ id: job.id, bmp: bmp.buffer }, [bmp.buffer]);
            break;
          }
          if (performance.now() - start >= 16) { resumeSoon(); return; }
        }
        if (active.cancelled) steps.return();
      } catch (err) {
        root.postMessage({ id: job.id, error: String(err && err.message || err) });
      }
      active = null;
    }
  }
  root.onmessage = ({ data: job }) => {
    if (job.cancel) {
      if (active?.job.id === job.id) active.cancelled = true;
      const i = queue.findIndex(item => item.job.id === job.id);
      if (i >= 0) queue.splice(i, 1);
      return;
    }
    queue.push({ job, steps: decodeSteps(job, root.VDRH264, true) });
    if (!active) advance();
  };
}
})(typeof self !== 'undefined' ? self : globalThis);
