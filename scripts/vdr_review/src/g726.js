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

  // A zero or all-ones mask applies the sign without creating negative zero.
  function withSign(magnitude, signSource) {
    const mask = signSource >> 31;
    return (magnitude ^ mask) - mask;
  }

  // 4.2.6 FLOATA, FLOATB. Store the sign at bit 31 for direct comparison.
  // Bit 5 of the normalized mantissa is always set, even for zero.
  function historyWord(magnitude, signSource) {
    const power = 32 - Math.clz32(magnitude);
    const fraction = 32 | ((magnitude << 6) >> power);
    return (signSource & 0x80000000) | (power << 6) | fraction;
  }

  // 4.2.6 FMULT. The combined exponent is at most 28, so moving the
  // binary point two places further left avoids a negative shift count.
  function contribution(weight, history) {
    const size = Math.abs(weight >> 2) & 8191;
    const power = 32 - Math.clz32(size);
    const fraction = 32 | ((size << 6) >> power);
    const product = (fraction * (history & 63) + 48) >> 4;
    const shift = 28 - power - ((history >> 6) & 15);
    const value = (product << 9) >> shift;
    // Narrow only after applying the sign to the full product.
    return withSign(value, weight ^ history) << 16 >> 16;
  }

  function decode(bytes, codeSize = 3) {
    if (!Number.isInteger(codeSize) || codeSize < 2 || codeSize > 5) {
      throw new RangeError("G.726 code size must be 2, 3, 4 or 5");
    }
    const { levels, targets, activity } = profiles[codeSize - 2];
    const wordShift = 32 - codeSize;
    const pcm = new Int16Array(Math.floor(bytes.length * 8 / codeSize));
    let offset = 0, bits = 0, pending = 0;

    // Table 6 reset values. A stored floating-point zero has mantissa 32.
    const weights = new Int16Array(6);
    const errors = new Int32Array(6).fill(32);
    let nearPole = 0, farPole = 0, recent = 32, older = 32;
    let lastSign = 1, priorSign = 1;
    let fast = 544, slow = 34816, speed = 0, shortAvg = 0, longAvg = 0;

    for (let n = 0; n < pcm.length; n++) {
      // Keep unread bits left-aligned. Sign extension lets a bitwise
      // complement fold the negative codes onto their positive partners.
      if (bits < codeSize) {
        pending |= bytes[offset++] << (24 - bits);
        bits += 8;
      }
      const word = pending >> wordShift;
      pending <<= codeSize;
      bits -= codeSize;
      const index = word ^ (word >> 31);

      // 4.2.4 MIX, 4.2.5 LIMA. Retain the low six bits of the slow term.
      const base = slow >> 6;
      const blend = Math.min(64, speed >> 2);
      const scale = (slow + (fast - base) * blend) >> 6;

      // 4.2.3 RECONST, ADDA, ANTILOG. Keep the sign even for zero magnitude.
      const log = levels[index] + (scale >> 2);
      const magnitude = log < 0 ? 0 : ((128 + (log & 127)) << 7) >> (14 - (log >> 7));
      const difference = withSign(magnitude, word);

      // 4.2.7 TRANS uses the delayed tone decision and slow scale.
      let transition = false;
      if (farPole < -11776) {
        const whole = slow >> 15;
        const limit = whole > 9 ? 31 << 10 : (32 + ((slow >> 10) & 31)) << whole;
        transition = magnitude > ((3 * limit) >> 2);
      }

      // 4.2.6 ACCUM, XOR, UPB, TRIGB. Use each old pair before replacing it.
      let partial = 0;
      let incoming = historyWord(magnitude, word);
      const push = magnitude ? 128 : 0;
      for (let tap = 0; tap < 6; tap++) {
        const weight = weights[tap];
        const delayed = errors[tap];
        partial += contribution(weight, delayed);
        const gain = withSign(push, word ^ delayed);
        // The reference uses 1/256 leakage at all four rates.
        weights[tap] = transition ? 0 : weight - (weight >> 8) + gain;
        errors[tap] = incoming;
        incoming = delayed;
      }
      const total = partial + contribution(nearPole, recent) + contribution(farPole, older);

      // 4.2.6 ADDB, ADDC. Halve the wide sums, then narrow after addition.
      const sample = ((total >> 1) + difference) << 16 >> 16;
      const errorSum = ((partial >> 1) + difference) << 16 >> 16;
      older = recent;
      recent = historyWord(Math.abs(sample) & 32767, sample);

      // Linear output replaces 4.2.8. Limit at +/-65535 BEFORE Int16 wrapping.
      pcm[n] = Math.max(-65535, Math.min(65535, sample * 4));

      // 4.2.6 UPA2, LIMC, UPA1, LIMD. The new far pole bounds the near pole.
      const direction = (errorSum >> 31) | 1;
      const match = direction * lastSign;
      const coupling = Math.max(-8191, Math.min(8191, nearPole));
      const farGain = direction * priorSign * 128 + ((-match * coupling) >> 5);
      farPole += (errorSum ? farGain : 0) - (farPole >> 7);
      farPole = Math.max(-12288, Math.min(12288, farPole));
      const bound = 15360 - farPole;
      nearPole += (errorSum ? match * 192 : 0) - (nearPole >> 8);
      nearPole = Math.max(-bound, Math.min(bound, nearPole));
      if (transition) nearPole = farPole = 0;
      priorSign = lastSign;
      lastSign = direction;

      // 4.2.4 FUNCTW, FILTD, LIMB, FILTE.
      fast = scale + (((targets[index] << 5) - scale) >> 5);
      fast = Math.max(544, Math.min(5120, fast));
      slow += fast + (-slow >> 6);

      // 4.2.5 FUNCTF, FILTA-C, SUBTC, TRIGA and 4.2.7 TONE.
      const strength = activity[index];
      shortAvg += ((strength << 9) - shortAvg) >> 5;
      longAvg += ((strength << 11) - longAvg) >> 7;
      const stable = Math.abs((shortAvg << 2) - longAvg) < (longAvg >> 3);
      const target = scale >= 1536 && stable && farPole >= -11776 ? 0 : 512;
      speed = transition ? 256 : speed + ((target - speed) >> 4);
    }
    return pcm;
  }

  const api = { decode };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.G726 = api;
})(typeof globalThis === "object" ? globalThis : this);
