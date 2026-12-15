// Test-only G.722.1 encoder (7 kHz mode, 24 and 32 kbit/s), following clause 3
// of ITU-T Rec. G.722.1, written with src/g7221.js from the Recommendation text.
// Node only, self-contained: the code tables below come from the Recommendation's tables.
'use strict';

const REGIONS = 14;
const REGION_SIZE = 20;
const FRAME = 320;
const HALF = 160;
const EXPECTED_BITS = [52, 47, 43, 37, 29, 22, 16, 0];
const KMAX = [13, 9, 6, 4, 3, 2, 1];
const VDIM = [2, 2, 2, 4, 4, 5, 5];
const DEADZONE = [0.3, 0.33, 0.36, 0.39, 0.42, 0.45, 0.5];
// Table 2 step sizes: 2^-1.5, 2^-1, ..., 2^1.5 for categories 0..6.
const STEPSIZE = KMAX.map((_, c) => Math.pow(2, (c - 3) / 2));

// Prefix codes, in the same compact form as in g7221.js: per code, the leaf
// lengths in code order (one hex digit, length - 1) and the leaf values (two
// base-36 digits each).  Region rows 1..13 give the column d + 12 of
// difference d.  VECTOR_ALIASES lists, per category, vector indices sent with
// the code of another leaf: pairs of two base-36 digits (index, leaf value).
const REGION_CODES = [
  ['333334433345678bbbbaa222', '080907060d030e05040002010f0g0h0k0l0m0n0i0j0c0b0a'],
  ['479abcffeee8653443222222', '0401000g0h0i0m0n0j0k0l0f0e02050d030c0a09080b0706'],
  ['334433333279abddc8654322', '0a090g040e08070f060c02010k000m0n0l0j0i030h050b0d'],
  ['223468889acccc6623323442', '0b0a0e070i03020j010k000l0m0n05040c080f090g0h060d'],
  ['2224553344223489abddc765', '0c0b0d0g050i0f0907060e0a080h0k020l000m0n01030j04'],
  ['23322224679abddc86773344', '0b0e080c0a0d090g05040k01000m0n0l020i030j0f07060h'],
  ['48acffffeeb9765322224431', '0f0i0j0k010l0m0n00020304050h060e0b0a0d09070g080c'],
  ['46668889beeddda322244321', '08060h050i040j030k0m0n00010l02090d0b0a070g0f0e0c'],
  ['2222443355689accb7688722', '0b0a0c09060f0e07050g0h020j0k0m0n0l0i040100030d08'],
  ['2457779abdddd83222455322', '0b06050h030i020k01000l0m0n0j070a0c090f0g040e080d'],
  ['3577889abddc842334553221', '0905030h0i02010k0l0m0n000j0f0b080e06040g070a0d0c'],
  ['2344233236dffffcba987541', '0d0a070g0b0f090e080h0k000l0m0n0102030j040i05060c'],
  ['2246669addddddc873212344', '0b0d0g070i06040k0103020l0m0n000j050f0e0c0a09080h'],
];
const VECTOR_CODES = [
  ['887aceedb98aa9858accdeecaa78889aa7899789bbcccc6aa9999abeffffffc99677788abcc9aabdddffea88699888336bbbbabb8999979aa9ccbddcb88758899997aa99ceedba457887aa985666aaaa87788799856abb9998840',
   '20191y2i4s4i4j3s2z3k0x2w2j1q34020l2k1j2n2b2p4v314p53061n351a110q3a18090b1d1z0m2g15544h2a4t550h401u374a0p3y0c1i583t4x4w3h4k3u1x4b3l170j0v2c0n2e4o4r43561e2x4d2m3r3257595a33520y210424233i3j0z010e1k3q422l3p274f301b1r252u1307121h4q1f3d2o294546444g3w2s0k0t362f2h38394c2d0r411g264u473g3f1w280f0g2q3x1o1m2y0d2v1c031l050u3o1v4e140o0w2r0a1p083z1t2t160i3b3c3e1s3m3n22100s00'],
  ['48aa976777883357abb98788aa9888abb98789aa7666899766887789bffedca64457899775547bcdda9878abddc950',
   '0b1z1t121j050d1f1e160z070a010c0x22232d1s200f1h0h0j1l21180q1y2k1v2l1a190o10111b1c1704150e1r2j081g140w281i1p1o2909132f2o1x261d1u0n0k020u0p0r2i2b0g0y0v030l06242m2e1n0t0s2a1q0i2c1m252n1w1k0m00'],
  ['3689976677889abb87778836654444999978effdcba97520',
   '010a100j170t0l030b0s0v0c0w180x190p040o0u0511080n0h0g0e0f09020d120q0k0i1614151b0y1a0r13060z0m0700'],
  ['7eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeff9879aabbbb98cccccccccccca788899aaaffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7ffffffffffffffffffffffffffffffffffffffffffffffffb99aa755589ffffffffcba8bbbb97cccccccccccca997aa999dddddddddddddddd989ddddbaaaabb445899777799878aa95447999abb7bbbbbbbb9cccccccc555378cccca969accb876578aaabbbbbb98737777888bffedca967999aa67899679aaabbbbbb7bbbb99cccccccc54667cccccccdd989988aa9551',
   '7s2z8p5d4t8w939h9r9s3zai0jb7bg7g1i2bc9cacpd7182pe7eb5seneo6lewfc2c620d3r0bby5v784n1v97eqba4i5m6a4q7f3q829vapaq1bem5g1u0w0g1f565qak5l69al8u8v398x8y8z634u6r94952m6c5e6o9a2u6d4p9e9f38819i9j9l9m9n0n5n5y9t5o649x9y7ca1a2a3a5a6a72k6t3d85aj306g65anao6h866pasatauavawaxayazb0b1b20o31456qb81s272hbcbd5x3c35bhbibj2oblbmbnbobpbqbr8a1x7hbwbx267i2gc1c27j6i77c6c7c86b4zcbcdcecf676mckclcm7l726ucqcr1cctcucvcxcyczd0d2d38gd8d9da34dddedfdhdidjdmdn2v3adydze0592le3e4e5443ve8e94h8kecedeeegeh212q2n1dep66615heteuev7wexeyf0f1f2f3f5f6405i8qfd5t7rfhfifkflfmfnfpfqfrfzg0g1g2g4g5g69c523t4j7z7o0v3i4b157yg7g9gagbgegfgogp334r2s1p5c5r763ub57t6f712j2a4s410m8t2i9wam4f70160x082x244m1l91207k8l999ga01war54bkbv43c3c537dc571o12e6es4kfg190l2e1q8j9bbf050p4c8i4l964d51b43o047u5pafb91tcn753m06464g798nagfa170i3j7d1z8s929qbb420e0s2y7b7q5z32132tah3n470q3h0r553l1rc45f6e091e7x3ye2er60dw6z506y1k0f8ebubz0y7v838obe4o7p2874018c03487323148dffgtgu2w875w5a3p1j118m292db61a4v8h5k4e5u104w0h49cie11y1h6j2f25533s8r984y1m1g3x4a7e1n80848f9dc07n0u0z0a0c58cjcocsdx6kfb88893kel5b0k4xbt7a0t3w020700'],
  ['46789ccbeeeeeeeeeeeeeeee8878873368bddddddcb98855514acddb987688abbbba879abdddd83369accccbbaaa9abbbdeeca9776444458accb9aa9864678bceeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee78eeeeeeeeeeeeeeeeeeeeeedb963',
   '0502090i0a421h5w0u0r1747234a4c4i315e5i5l36696c6d2g3l101u1y0o1s01402p3s30244o4p4w183m3t5s2021291x2d000k1c1d681k0n14414406452e2i0j492q3q0s0x0m031g5g19500b2y3p0g040w070c39161v2k125d220d382w4h35465t5x3x3y2f0t0q3o2h081t2c0l1w3k5c2u255h2l2x484l344g0p0h2o2t2a2b1z2m3g2n43373h1i1j2z1m134b3d4d4e2v0e3e4j1f1l4m4n1a324q4s4t1p4x4y2r515254553a0z0f5f0v1o3r5j5k275m5o5p3b2j5u114k5v263c5y5z60616264651e3u6a3v3w6e6g6h6o6p6s6t3n0y152s28'],
  ['13379abbabb96555466679addccc8467753336ccccbbacddb9aa8ccbbbabb54457bba988bdeecaaccbbbeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeedbbbdddd4566779accccccccbb9754',
   '0029013a1r405a1u1c0x5c072l2i0a0u302d33112m0f1l60372s12320i040v344i0s0r03092j0m3s1j3v2u164l5l3b3f3i190g5i061s5d0t3l1a0b2e0e39100c0d02360w2r0l053r4s2n3e351d2b0j4v5j1m0y3u3g3h1v183k1x2y3n3o3p1p213t382h3w3x3y0n0p420h2w4546471g4a4c4d241y4k1f204n4o4p1b0k4t1n2t4w4x4y1w5153540z1o5b2q1k5e5f5g231t5k2x5m5n5o5p5r5s5u5v1e616364696a6c6d493j4m4u50082p0o2a13143c3d594j2f2v2k173m414344152g2o4r1i312c'],
  ['688755533333589aa777779987555550',
   '0i0p0d0s0o030c0g01080204060l0r0n0v070e0m0q0b0f0t0u0j0k0a050h0900'],
];
const VECTOR_ALIASES = [
  '3v3u4847493u4l464m474n474y4k4z4k504651475b4x5c4x5d4k5e4k5f46',
  '27262g252h262p2f2q2f2r25',
  '1c14',
  '221w2r2l362g3b2l3e2k3f2l3g2l5j5d68626n5x6s626v616w626x627m7g8b85908u9k9j9o9j9p9j9u949z99a49ea89ja99jaa9gab9hac9iad9jae9jb3axbsbmcccbcgcbchcbcwcvd1d0d4czd5d0d6d0dbcldgcqdkcvdlcvdoczdpd0dqd0drcxdscydtczdud0dvd0eaasefaxeiawejaxekaxezbhf4bmf7blf8bmf9bmfebwfjc1foc6fscbftcbfuc8fvc9fwcafxcbfycbg3clg8cqgccvgdcvggczghd0gid0gjcxgkcyglczgmd0gnd0gqckgrclgsclgvcpgwcqgxcqgycsgzcth0cuh1cvh2cvh3cxh4cyh5czh6d0h7d0h8cxh9cyhaczhbd0hcd0',
  '1b161n161q161r16332y3f2y3i2y3j2y3z3u4f4a4r4q4u4q4v4q4z4i534m564q574q584o594p5a4q5b4q5n3u5q3u5r3u634a664a674a6b4i6f4m6i4q6j4q6k4o6l4p6m4q6n4q6q4i6r4i6u4m6v4m6w4o6x4p6y4q6z4q704o714p724q734q',
  '0q0d1h141q0v1z14221125142613271428142z2m3q3d3z34483d4b3a4e3d4f3c4g3d4h3d4q2d4z2m522j552m562l572m582m5h345q3d5t3a5w3d5x3c5y3d5z3d623165346633673468346b3a6e3d6f3c6g3d6h3d6i396j3a6k3a6l3c6m3d6n3d6o3c6p3d6q3d',
  '',
];

// Leaf value -> [code, length], rebuilt with "previous + 1, shifted to the new length".
function unpackCode(lens, vals) {
  const codes = [];
  let code = 0, len = 0;
  for (let i = 0; i < lens.length; i++) {
    const l = parseInt(lens[i], 16) + 1;
    if (i > 0) code = l >= len ? (code + 1) << (l - len) : (code + 1) >> (len - l);
    len = l;
    codes[parseInt(vals.substr(2 * i, 2), 36)] = [code, l];
  }
  return codes;
}

let tables = null;
function buildTables() {
  const region = [null].concat(REGION_CODES.map(([l, v]) => unpackCode(l, v)));   // [r][d + 12]
  const vector = VECTOR_CODES.map(([l, v], c) => {                                  // [cat][index]
    const leaves = unpackCode(l, v);
    const codes = leaves.slice();
    const a = VECTOR_ALIASES[c];
    for (let i = 0; i < a.length; i += 4) codes[parseInt(a.substr(i, 2), 36)] = leaves[parseInt(a.substr(i + 2, 2), 36)];
    return codes;
  });
  return { region, vector };
}

// Forward MLT (3.1): window, overlap and add, then a DCT-IV with scale
// sqrt(2/320), done here as a plain matrix product.
let dctMatrix = null, window = null;
function mlt(x, out) {
  if (!dctMatrix) {
    dctMatrix = new Float64Array(FRAME * FRAME);
    const s = Math.sqrt(2 / FRAME);
    for (let m = 0; m < FRAME; m++) {
      for (let n = 0; n < FRAME; n++) dctMatrix[m * FRAME + n] = s * Math.cos(Math.PI / FRAME * (n + 0.5) * (m + 0.5));
    }
    window = new Float64Array(FRAME);
    for (let n = 0; n < FRAME; n++) window[n] = Math.sin(Math.PI / 640 * (n + 0.5));
  }
  const w = window, v = new Float64Array(FRAME);
  for (let n = 0; n < HALF; n++) {
    v[n] = w[159 - n] * x[159 - n] + w[160 + n] * x[160 + n];
    v[n + HALF] = w[319 - n] * x[320 + n] - w[n] * x[639 - n];
  }
  for (let m = 0; m < FRAME; m++) {
    let s = 0;
    const row = m * FRAME;
    for (let n = 0; n < FRAME; n++) s += dctMatrix[row + n] * v[n];
    out[m] = s;
  }
  return out;
}

// Categorization procedure (3.4, clause 6).  Same as in the decoder.
function categorize(rmsIndex, availableBits) {
  let estimated = availableBits;
  if (estimated > 320) estimated = 320 + Math.floor((estimated - 320) * 5 / 8);
  const clampCat = c => (c < 0 ? 0 : c > 7 ? 7 : c);
  let offset = -32;
  for (let delta = 32; delta > 0; delta >>= 1) {
    let bits = 0;
    for (let r = 0; r < REGIONS; r++) bits += EXPECTED_BITS[clampCat((offset + delta - rmsIndex[r]) >> 1)];
    if (bits >= estimated - 32) offset += delta;
  }
  const maxCat = [], minCat = [];
  let bits = 0;
  for (let r = 0; r < REGIONS; r++) {
    maxCat[r] = minCat[r] = clampCat((offset - rmsIndex[r]) >> 1);
    bits += EXPECTED_BITS[maxCat[r]];
  }
  let maxBits = bits, minBits = bits;
  const balance = new Array(32).fill(0);
  let maxPtr = 16, minPtr = 16;
  for (let n = 1; n < 16; n++) {
    let pick = -1;
    if (maxBits + minBits <= 2 * estimated) {
      let best = Infinity;
      for (let r = 0; r < REGIONS; r++) {
        if (maxCat[r] > 0) {
          const v = offset - rmsIndex[r] - 2 * maxCat[r];
          if (v < best) { best = v; pick = r; }
        }
      }
      if (pick >= 0) {
        balance[--maxPtr] = pick;
        maxBits += EXPECTED_BITS[maxCat[pick] - 1] - EXPECTED_BITS[maxCat[pick]];
        maxCat[pick]--;
        continue;
      }
    }
    let best = -Infinity;
    for (let r = 0; r < REGIONS; r++) {
      if (minCat[r] < 7) {
        const v = offset - rmsIndex[r] - 2 * minCat[r];
        if (v >= best) { best = v; pick = r; }
      }
    }
    balance[minPtr++] = pick;
    minBits += EXPECTED_BITS[minCat[pick] + 1] - EXPECTED_BITS[minCat[pick]];
    minCat[pick]++;
  }
  const out = [maxCat.slice()];
  for (let n = 1; n < 16; n++) {
    const next = out[n - 1].slice();
    next[balance[maxPtr++]]++;
    out.push(next);
  }
  return out;
}

// Quantize and code one region in one category (3.5, 3.7).  Returns the list
// of [value, length] fields to send and their total length.
function codeRegion(coefs, base, rmsIdx, c, vectorCodes) {
  if (c === 7) return { fields: [], bits: 0 };
  const x = 1 / (STEPSIZE[c] * Math.pow(2, (rmsIdx + 2) / 2));
  const vd = VDIM[c], kmax = KMAX[c];
  const fields = [];
  let bits = 0;
  for (let v = 0; v < REGION_SIZE; v += vd) {
    let index = 0, signs = 0, signCount = 0;
    for (let j = 0; j < vd; j++) {
      const a = coefs[base + v + j];
      const k = Math.min(Math.floor(x * Math.abs(a) + DEADZONE[c]), kmax);
      index = index * (kmax + 1) + k;
      if (k > 0) { signs = (signs << 1) | (a > 0 ? 1 : 0); signCount++; }
    }
    const [code, len] = vectorCodes[c][index];
    fields.push([code, len]);
    if (signCount) fields.push([signs, signCount]);
    bits += len + signCount;
  }
  return { fields, bits };
}

function encodeFrame(x, frameBits, t) {
  const coefs = mlt(x, new Float64Array(FRAME));

  // Amplitude envelope (3.2).
  const rmsIndex = new Array(REGIONS);
  for (let r = 0; r < REGIONS; r++) {
    let e = 0;
    for (let i = 0; i < REGION_SIZE; i++) e += coefs[r * REGION_SIZE + i] ** 2;
    const rms = Math.sqrt(e / REGION_SIZE);
    // 2^((i - 0.5 + 2)/2) <= rms < 2^((i + 0.5 + 2)/2)
    let i = rms > 0 ? Math.floor(2 * Math.log2(rms) - 2 + 0.5) : -8;
    const lo = r === 0 ? 1 : -8;
    rmsIndex[r] = i < lo ? lo : i > 31 ? 31 : i;
  }
  // Valley adjustment and differential coding (3.3).
  for (let r = REGIONS - 2; r >= 0; r--) {
    if (rmsIndex[r] < rmsIndex[r + 1] - 11) rmsIndex[r] = rmsIndex[r + 1] - 11;
  }
  const fields = [[rmsIndex[0], 5]];
  for (let r = 1; r < REGIONS; r++) {
    let j = rmsIndex[r] - rmsIndex[r - 1];
    if (j < -12) { j = -12; rmsIndex[r] = rmsIndex[r - 1] + j; }
    fields.push(t.region[r][j + 12]);
  }
  const envelopeBits = fields.reduce((s, f) => s + f[1], 0);
  const available = frameBits - envelopeBits - 4;

  // Categorizations and rate control (3.4, 3.6).
  const cats = categorize(rmsIndex, available);
  const cache = [];
  const regionCode = (r, c) => {
    const key = r * 8 + c;
    if (!cache[key]) cache[key] = codeRegion(coefs, r * REGION_SIZE, rmsIndex[r], c, t.vector);
    return cache[key];
  };
  // The lowest-numbered categorization that fits; if none fits, 15 (the one
  // with the fewest expected bits), sent truncated.
  let chosen = 15;
  for (let n = 0; n < 16; n++) {
    let total = envelopeBits + 4;
    for (let r = 0; r < REGIONS; r++) total += regionCode(r, cats[n][r]).bits;
    if (total <= frameBits) { chosen = n; break; }
  }

  fields.push([chosen, 4]);
  for (let r = 0; r < REGIONS; r++) {
    for (const f of regionCode(r, cats[chosen][r]).fields) fields.push(f);
  }
  return fields;
}

function encode(int16Samples, { bitRate = 32000, wordOrder = 'be' } = {}) {
  if (bitRate !== 24000 && bitRate !== 32000) throw new RangeError('bitRate must be 24000 or 32000');
  if (wordOrder !== 'be' && wordOrder !== 'le') throw new RangeError("wordOrder must be 'be' or 'le'");
  if (!tables) tables = buildTables();
  const frameBits = bitRate / 50, frameBytes = bitRate / 400;
  const frames = Math.ceil(int16Samples.length / FRAME);
  const out = new Uint8Array(frames * frameBytes);
  const x = new Float64Array(2 * FRAME);   // previous frame, then current frame
  const bitBuf = new Uint8Array(frameBits);
  for (let f = 0; f < frames; f++) {
    x.copyWithin(0, FRAME);
    for (let i = 0; i < FRAME; i++) {
      const s = f * FRAME + i;
      x[FRAME + i] = s < int16Samples.length ? int16Samples[s] : 0;
    }
    const fields = encodeFrame(x, frameBits, tables);
    // Send fields most significant bit first until the frame is full, then pad with ones.
    let n = 0;
    for (const [value, len] of fields) {
      for (let b = len - 1; b >= 0 && n < frameBits; b--) bitBuf[n++] = (value >> b) & 1;
      if (n >= frameBits) break;
    }
    while (n < frameBits) bitBuf[n++] = 1;
    const o = f * frameBytes;
    for (let w = 0; w < frameBits / 16; w++) {
      let word = 0;
      for (let b = 0; b < 16; b++) word = (word << 1) | bitBuf[w * 16 + b];
      const hi = word >> 8, lo = word & 255;
      if (wordOrder === 'be') { out[o + 2 * w] = hi; out[o + 2 * w + 1] = lo; }
      else { out[o + 2 * w] = lo; out[o + 2 * w + 1] = hi; }
    }
  }
  return out;
}

module.exports = { encode };
