/*
 * Decodes MSB-first G.726 ADPCM (2-5 bits/sample) to signed 16-bit linear PCM.
 * Written from CCITT Recommendation G.726 (12/1990) and black-box comparisons,
 * without using code from any existing implementation.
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
  // reach the sign bit. Store the final signed, wrapped products once.
  function kernel() {
    // Rebuild with node work/build.js. No fetch, dynamic JS, or shared memory.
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
    const value = product >> (28 - (x >> 10));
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
      wasm.decode(codeSize, n);
      pcm.set(n === block.length ? block : block.subarray(0, n), at);
    }
    return pcm;
  }

  const api = { decode };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.G726 = api;
})(typeof globalThis === "object" ? globalThis : this);
