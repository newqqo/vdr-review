/*
 * Decodes MSB-first G.726 ADPCM (2-5 bits/sample) to signed 16-bit linear PCM.
 * Written from CCITT Recommendation G.726 (12/1990) without using code from any
 * existing implementation. The Recommendation ends in A-law or mu-law. For linear
 * output the reconstructed signal is limited to 14 bits (+/-8191) and multiplied by 4.
 */
(function (root) {
  "use strict";

  // Sections 4.2.3-5: signed log levels, scale targets and activity by
  // increasing magnitude index. The negative half of each codebook mirrors it.
  const profiles = [
    {
      levels: [116, 365],
      targets: [-22, 439],
      activity: [0, 7]
    },
    {
      levels: [-2048, 135, 273, 373],
      targets: [-4, 30, 137, 582],
      activity: [0, 1, 2, 7]
    },
    {
      levels: [-2048, 4, 135, 213, 273, 323, 373, 425],
      targets: [-12, 18, 41, 64, 112, 198, 355, 1122],
      activity: [0, 0, 0, 1, 1, 1, 3, 7]
    },
    {
      levels: [-2048, -66, 28, 104, 169, 224, 274, 318,
               358, 395, 429, 459, 488, 514, 539, 566],
      targets: [14, 14, 24, 39, 40, 41, 58, 100,
                141, 179, 219, 280, 358, 440, 529, 696],
      activity: [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 3, 4, 5, 6, 6]
    }
  ];

  // MIT. The history and the weight contribute disjoint fraction fields
  // to a 16-bit index. Addition sums their powers and XORs their signs
  // modulo 65536. The largest combined exponent is 28, so no carry can
  // reach the sign bit. Store the final signed products once.
  function kernel() {
    // Rebuild with node scripts/vdr_review/wasm/build.js. No fetch or shared memory.
    const encoded = /* wasm:base64 */ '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';
    const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
      : typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64')
      : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    return new WebAssembly.Instance(new WebAssembly.Module(code)).exports;
  }
  const wasm = kernel(), arena = wasm.memory.buffer;
  const products = new Int16Array(arena, 0, 65536), weights = new Uint16Array(arena, 131072, 16384);
  const history = new Uint16Array(arena, 163840, 65536), antiLog = new Int32Array(arena, 294912, 4096);
  const codes = new Int32Array(arena, 311296, 32), state = new Int32Array(arena, 311424, 23);
  const input = new Uint8Array(arena, 311552, 2560), block = new Int16Array(arena, 314112, 4096);
  for (let x = 0; x < 32768; x++) {
    const power = 32 - Math.clz32(x);
    history[x] = (power << 10) | (((x << 6) >> power) & 31);
    const a = 32 + ((x >> 5) & 31), b = 32 + (x & 31);
    const product = ((a * b + 48) >> 4) << 9;
    // FMULT keeps 15 bits of the product's magnitude.
    const value = (product >> (28 - (x >> 10))) & 32767;
    products[x] = value; products[32768 + x] = -value;
  }
  // The discarded low two bits of a weight never affect its contribution.
  for (let j = 0; j < 65536; j += 4) {
    const w = j << 16 >> 16, h = history[Math.abs(w >> 2) & 8191];
    const index = (j & 32768) | (h & 31744) | ((h & 31) << 5);
    weights[j >> 2] = index;
  }
  // Index by the complete signed sample, including the -32768 case.
  for (let x = 32768; x < 65536; x++) history[x] = history[(-x) & 32767] | 32768;
  for (let log = 0; log < 2048; log++) {
    const x = ((128 + (log & 127)) << 7) >> (14 - (log >> 7));
    antiLog[2048 + log] = (history[x] << 16) | x;
  }
  const params = profiles.map(({ levels, targets, activity }) => {
    const count = levels.length;
    return Int32Array.from({length:2*count}, (_, word) => {
      const neg = word >= count, k = neg ? 2*count - 1 - word : word;
      return (targets[k] << 16) | (neg << 15) | (activity[k] << 12) | (2048 + levels[k]);
    });
  });

  const words = new Uint32Array(arena, input.byteOffset, input.byteLength / 4);
  const before = new Int32Array(state.length);
  function constantBlock(size) {
    const word = words[0];
    if (word !== 0 && word !== 0xffffffff) return -1;
    for (let j = 1; j < size / 4; j++) if (words[j] !== word) return -1;
    return word;
  }

  function decode(bytes, codeSize = 3) {
    if (!Number.isInteger(codeSize) || codeSize < 2 || codeSize > 5) {
      throw new RangeError("G.726 code size must be 2, 3, 4 or 5");
    }
    const pcm = new Int16Array(Math.floor(bytes.length * 8 / codeSize));
    codes.set(params[codeSize - 2]);
    state.fill(0);
    // The first 16 slots use implicit mantissa 32 for zero histories.
    // Then signs, fast/slow adaptation and the three zero accumulators.
    state[16] = state[17] = 1;
    state[18] = 544; state[19] = 34816;
    // 4096 samples end at a byte boundary at every supported rate.
    const step = block.length / 8 * codeSize;
    let repeat = -1;
    for (let at = 0, p = 0; at < pcm.length; at += block.length, p += step) {
      const n = Math.min(block.length, pcm.length - at);
      if (bytes instanceof Uint8Array) input.set(bytes.subarray(p, p + step));
      else {
        // The original reader ORs into any pending bits before it
        // extracts a code. Preserve that detail for signed or wider
        // array elements, whose high bits can reach the preceding byte.
        const end = Math.min(step, bytes.length - p);
        for (let j = 0; j < end; j++) {
          const value = bytes[p + j] | 0, held = (8 * j) % codeSize;
          if (held) input[j - 1] |= (value >> 8) & ((1 << held) - 1);
          input[j] = value;
        }
      }
      // A constant input need not sound constant. Reuse the previous PCM
      // only after a full identical block left *all* state slots unchanged.
      const pattern = n === block.length ? constantBlock(step) : -1;
      if (pattern === -1 || pattern !== repeat) {
        if (pattern !== -1) before.set(state);
        wasm.decode(codeSize, n);
        repeat = pattern;
        if (pattern !== -1) for (let j = 0; j < state.length; j++) {
          if (state[j] !== before[j]) { repeat = -1; break; }
        }
      }
      pcm.set(n === block.length ? block : block.subarray(0, n), at);
    }
    return pcm;
  }

  const api = { decode };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.G726 = api;
})(typeof globalThis === "object" ? globalThis : this);
