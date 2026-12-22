// SPDX-License-Identifier: MIT
/*
 * A plain G.726 decoder for tests, one line per block of Recommendation G.726 (12/1990), section 4.2.
 * It shares no code or tables with src/g726.js. The Recommendation ends in A-law or mu-law; for linear output the
 * reconstructed signal is limited to 14 bits (+/-8191) and multiplied by 4.
 */
"use strict";
const TABLES = { // by codeword: quantizer level DQLN, scale factor multiplier WI, rate of change weighting FI
  2: { DQLN: [116, 365, 365, 116], WI: [-22, 439, 439, -22], FI: [0, 7, 7, 0] },
  3: { DQLN: [-2048, 135, 273, 373, 373, 273, 135, -2048], WI: [-4, 30, 137, 582, 582, 137, 30, -4], FI: [0, 1, 2, 7, 7, 2, 1, 0] },
  4: { DQLN: [-2048, 4, 135, 213, 273, 323, 373, 425, 425, 373, 323, 273, 213, 135, 4, -2048],
    WI: [-12, 18, 41, 64, 112, 198, 355, 1122, 1122, 355, 198, 112, 64, 41, 18, -12],
    FI: [0, 0, 0, 1, 1, 1, 3, 7, 7, 3, 1, 1, 1, 0, 0, 0] },
  5: { DQLN: [-2048, -66, 28, 104, 169, 224, 274, 318, 358, 395, 429, 459, 488, 514, 539, 566,
    566, 539, 514, 488, 459, 429, 395, 358, 318, 274, 224, 169, 104, 28, -66, -2048],
    WI: [14, 14, 24, 39, 40, 41, 58, 100, 141, 179, 219, 280, 358, 440, 529, 696,
      696, 529, 440, 358, 280, 219, 179, 141, 100, 58, 41, 40, 39, 24, 14, 14],
    FI: [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 3, 4, 5, 6, 6, 6, 6, 5, 4, 3, 2, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0] },
};
const tc16 = x => x << 16 >> 16, limit = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const float = (sign, mag) => { const exp = 32 - Math.clz32(mag); return { sign, exp, mant: mag ? (mag << 6) >> exp : 32 }; }; // FLOATA, FLOATB
function fmult(coefficient, x) {
  const an = coefficient >> 2, a = float(an < 0 ? 1 : 0, an < 0 ? -an & 8191 : an);
  const exp = x.exp + a.exp, mant = (x.mant * a.mant + 48) >> 4;
  const mag = exp <= 26 ? (mant << 7) >> (26 - exp) : ((mant << 7) << (exp - 26)) & 32767;
  return x.sign ^ a.sign ? -mag : mag;
}
function decoder(bits) {
  const { DQLN, WI, FI } = TABLES[bits], zero = float(0, 0);
  let yu = 544, yl = 34816, dms = 0, dml = 0, ap = 0, td = 0, a1 = 0, a2 = 0, pk1 = 0, pk2 = 0;
  let b = [0, 0, 0, 0, 0, 0], dq = [zero, zero, zero, zero, zero, zero], sr1 = zero, sr2 = zero;
  return code => {
    // 4.2.4: LIMA, MIX. The slow factor is truncated first, and the product is truncated as a magnitude.
    const al = ap >= 256 ? 64 : ap >> 2, dif = yu - (yl >> 6), prod = (Math.abs(dif) * al) >> 6;
    const y = (yl >> 6) + (dif < 0 ? -prod : prod);
    // 4.2.3: RECONST, ADDA, ANTILOG
    const sign = code >> (bits - 1), dql = DQLN[code] + (y >> 2);
    const mag = dql < 0 ? 0 : ((128 + (dql & 127)) << 7) >> (14 - (dql >> 7)), dqi = sign ? -mag : mag;
    // 4.2.6: FMULT, ACCUM, ADDB
    const sezi = tc16(b.reduce((sum, bn, n) => sum + fmult(bn, dq[n]), 0));
    const sei = tc16(sezi + fmult(a2, sr2) + fmult(a1, sr1)), sr = tc16(dqi + (sei >> 1));
    // 4.2.7: TRANS
    const thr1 = (32 + ((yl >> 10) & 31)) << (yl >> 15), thr2 = yl >> 15 > 9 ? 31 << 10 : thr1;
    const tr = td && mag > (thr2 + (thr2 >> 1)) >> 1;
    // 4.2.4: FILTD, LIMB, FILTE
    yu = limit(y + (((WI[code] << 5) - y) >> 5), 544, 5120); yl += yu + (-yl >> 6);
    // 4.2.6: ADDC, UPA2, LIMC, UPA1, LIMD, XOR, UPB, TRIGB
    const dqsez = tc16(dqi + (sezi >> 1)), pk0 = dqsez < 0 ? 1 : 0, sigpk = dqsez === 0;
    const fa1 = limit(a1, -8191, 8191) << 2, uga2 = sigpk ? 0 : ((pk0 ^ pk2 ? -16384 : 16384) + (pk0 ^ pk1 ? fa1 : -fa1)) >> 7;
    const a2p = limit(a2 + uga2 - (a2 >> 7), -12288, 12288), a1ul = 15360 - a2p;
    const a1p = limit(a1 + (sigpk ? 0 : pk0 ^ pk1 ? -192 : 192) - (a1 >> 8), -a1ul, a1ul);
    b = b.map((bn, n) => tr ? 0 : tc16(bn + (mag ? (sign ^ dq[n].sign ? -128 : 128) : 0) - (bn >> (bits === 5 ? 9 : 8))));
    a1 = tr ? 0 : a1p; a2 = tr ? 0 : a2p; pk2 = pk1; pk1 = pk0;
    // 4.2.7: TONE; 4.2.5: FILTA, FILTB, SUBTC, FILTC, TRIGA
    const tdp = a2p < -11776; td = tr ? false : tdp;
    dms += ((FI[code] << 9) - dms) >> 5; dml += ((FI[code] << 11) - dml) >> 7;
    const ax = y >= 1536 && !tdp && Math.abs((dms << 2) - dml) < dml >> 3 ? 0 : 1;
    ap = tr ? 256 : ap + (((ax << 9) - ap) >> 4);
    // 4.2.6: FLOATA, FLOATB
    dq = [float(sign, mag), ...dq.slice(0, 5)]; sr2 = sr1; sr1 = float(sr < 0 ? 1 : 0, Math.abs(sr) & 32767);
    return limit(sr, -8191, 8191) * 4;
  };
}
function decode(bytes, bits = 3) {
  const pcm = new Int16Array(Math.floor(bytes.length * 8 / bits)), next = decoder(bits);
  let held = 0, n = 0, at = 0;
  for (const x of bytes) for (held = (held << 8) | x, n += 8; n >= bits && at < pcm.length; held &= (1 << n) - 1) { n -= bits; pcm[at++] = next(held >> n); }
  return pcm;
}
module.exports = { decode };
