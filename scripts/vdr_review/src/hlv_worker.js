// 背景解 HLD-B 畫面（.hlv 內的 H.264，用 h264.js）。同一個檔保留解碼狀態：往後播放只需再解下一張；
// 往回跳或換檔，從檔內第一張（IDR）重新解。輸出 24 位元 BMP（由上而下）。
// 色彩換算用全範圍 BT.601：實例的 SPS 沒有 VUI（沒寫色彩範圍與矩陣），而 Y 實際用到 0–255，背景黑在 Y 3–14；
// 以全範圍 BT.601 換算時畫面的純色落在 0／255 附近（例：綠色回波 0,245,0），用 BT.709 會超出 0–255。
(function (root) {
'use strict';
const MAX_SESSIONS = 4;
const sessions = new Map();

// MIT. Fixed 8,192-pixel blocks, including the last partial block.
function kernel() {
  // Rebuild with node work/build.js. No fetch, dynamic JS, or shared memory.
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
function decodePicture(job, H264) {
  let s = sessions.get(job.key);
  if (s && (s.sha256 !== job.sha256 || (!s.held.has(job.picture) && job.picture < s.out))) s = null;
  if (!s) s = { sha256: job.sha256, decoder: H264.createWorkerDecoder ? H264.createWorkerDecoder() : H264.createDecoder(), next: 0, out: 0, held: new Map(), flushed: false };
  sessions.delete(job.key); sessions.set(job.key, s);
  while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  const bytes = new Uint8Array(job.buffer);
  try {
    while (!s.held.has(job.picture)) {
      let pics;
      if (s.next < job.nals.length) {
        const [o, n] = job.nals[s.next++], nal = bytes.subarray(o, o + n);
        // Output order is decoding order. No earlier picture is observable
        // after this request. Ask the private decoder to retain only its
        // references while advancing. A null result counts one hidden picture.
        pics = H264.createWorkerDecoder ? s.decoder.decodeNal(nal, s.out < job.picture) : s.decoder.decodeNal(nal);
      }
      else if (!s.flushed) { s.flushed = true; pics = s.decoder.flush(); }
      else throw new Error('h264.corrupt: picture ' + job.picture + ' is missing');
      for (const p of pics) {
        if (p !== null) s.held.set(s.out, p);
        s.out++;
      }
    }
  } catch (e) { sessions.delete(job.key); throw e; }
  const pic = s.held.get(job.picture);
  for (const k of [...s.held.keys()]) if (k <= job.picture) s.held.delete(k);
  return pic;
}

const api = { yuvToBmp, decodePicture, sessions, MAX_SESSIONS };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
  root.onmessage = (e) => {
    const job = e.data;
    try {
      const bmp = yuvToBmp(decodePicture(job, root.VDRH264));
      root.postMessage({ id: job.id, bmp: bmp.buffer }, [bmp.buffer]);
    } catch (err) {
      root.postMessage({ id: job.id, error: String(err && err.message || err) });
    }
  };
}
})(typeof self !== 'undefined' ? self : globalThis);
