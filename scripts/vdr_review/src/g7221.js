// G.722.1 (7 kHz mode, 24 and 32 kbit/s) decoder.
// Written from the text of ITU-T Rec. G.722.1 (05/2005) and its numeric tables.
(function (root) {
'use strict';

const REGIONS = 14;          // 500 Hz regions, 20 coefficients each
const REGION_SIZE = 20;
const FRAME = 320;           // samples and coefficients per frame
const HALF = 160;

// Table 1: expected bits per region for categories 0..7.
const EXPECTED_BITS = [52, 47, 43, 37, 29, 22, 16, 0];
// Tables 2 and 3: largest quantization index and vector dimension per category.
const KMAX = [13, 9, 6, 4, 3, 2, 1];
const VDIM = [2, 2, 2, 4, 4, 5, 5];
// Table 4: noise-fill level relative to the region rms, by category.
const NOISE_LEVEL = [0, 0, 0, 0, 0, 0.176777, 0.25, 0.707107];
// Reconstruction amplitudes (units of region rms), category 0..6, index 0..kmax.
const CENTROIDS = [
  [0, 0.392, 0.761, 1.12, 1.477, 1.832, 2.183, 2.541, 2.893, 3.245, 3.598, 3.942, 4.288, 4.724],
  [0, 0.544, 1.06, 1.563, 2.068, 2.571, 3.072, 3.562, 4.07, 4.62],
  [0, 0.746, 1.464, 2.18, 2.882, 3.584, 4.316],
  [0, 1.006, 2, 2.993, 3.985],
  [0, 1.321, 2.703, 3.983],
  [0, 1.657, 3.491],
  [0, 1.964],
];

// Prefix codes.  Each is complete; its leaves are listed in code order as
// [lengths: one hex digit (length - 1) per leaf, values: two base-36 digits
// per leaf].  Region rows 1..13 give the column d + 12 of difference d.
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

// Rebuild a prefix code as a binary tree.  tree[2*node + bit] is either the
// next internal node (> 0) or ~value (< 0) for a leaf.
function buildTree(lens, vals) {
  const count = lens.length;
  const tree = new Int16Array(2 * count);
  let nodes = 1, code = 0, len = 0;
  for (let i = 0; i < count; i++) {
    const l = parseInt(lens[i], 16) + 1;
    if (i > 0) code = l >= len ? (code + 1) << (l - len) : (code + 1) >> (len - l);
    len = l;
    let node = 0;
    for (let b = l - 1; b > 0; b--) {
      const slot = 2 * node + ((code >> b) & 1);
      if (tree[slot] === 0) tree[slot] = nodes++;
      node = tree[slot];
    }
    tree[2 * node + (code & 1)] = ~parseInt(vals.substr(2 * i, 2), 36);
  }
  return tree;
}

let regionTrees = null, vectorTrees = null;
function trees() {
  if (!regionTrees) {
    regionTrees = REGION_CODES.map(([l, v]) => buildTree(l, v));
    vectorTrees = VECTOR_CODES.map(([l, v]) => buildTree(l, v));
  }
}

// Quantized region rms for index i: 2^((i + 2) / 2).
function rmsValue(i) {
  return Math.pow(2, (i + 2) / 2);
}

// Categorization procedure (3.4 and the flow chart of clause 6).  Fills
// out[n * REGIONS + r] with the category of region r in categorization n.
function categorize(rmsIndex, availableBits, out) {
  let estimated = availableBits;
  if (estimated > 320) estimated = 320 + Math.floor((estimated - 320) * 5 / 8);

  // Largest offset in -32..31 whose expected bits reach estimated - 32.
  let offset = -32;
  for (let delta = 32; delta > 0; delta >>= 1) {
    let bits = 0;
    for (let r = 0; r < REGIONS; r++) {
      let c = (offset + delta - rmsIndex[r]) >> 1;
      c = c < 0 ? 0 : c > 7 ? 7 : c;
      bits += EXPECTED_BITS[c];
    }
    if (bits >= estimated - 32) offset += delta;
  }

  const maxCat = new Int8Array(REGIONS), minCat = new Int8Array(REGIONS);
  let bits = 0;
  for (let r = 0; r < REGIONS; r++) {
    let c = (offset - rmsIndex[r]) >> 1;
    c = c < 0 ? 0 : c > 7 ? 7 : c;
    maxCat[r] = minCat[r] = c;
    bits += EXPECTED_BITS[c];
  }
  let maxBits = bits, minBits = bits;
  const balance = new Int8Array(32);
  let maxPtr = 16, minPtr = 16;
  for (let n = 1; n < 16; n++) {
    let pick = -1;
    if (maxBits + minBits <= 2 * estimated) {
      // Raise the bit estimate: lower the category where offset - rms - 2*cat is smallest.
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
    // Lower the bit estimate: raise the category where offset - rms - 2*cat is largest.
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

  for (let r = 0; r < REGIONS; r++) out[r] = maxCat[r];
  for (let n = 1; n < 16; n++) {
    const base = n * REGIONS;
    for (let r = 0; r < REGIONS; r++) out[base + r] = out[base - REGIONS + r];
    out[base + balance[maxPtr++]]++;
  }
}

// DCT-IV of length 320 with scale sqrt(2/320), computed through a 160-point
// complex FFT with pre- and post-rotation.  It is its own inverse.
function makeDct4() {
  const N = FRAME, M = HALF;
  const preC = new Float64Array(M), preS = new Float64Array(M);
  const postC = new Float64Array(M), postS = new Float64Array(M);
  for (let p = 0; p < M; p++) {
    const a = -Math.PI * (4 * p + 1) / (4 * N);
    preC[p] = Math.cos(a); preS[p] = Math.sin(a);
    const b = -Math.PI * p / N;
    postC[p] = Math.cos(b); postS[p] = Math.sin(b);
  }
  const twC = new Float64Array(M), twS = new Float64Array(M);
  for (let j = 0; j < M; j++) {
    twC[j] = Math.cos(2 * Math.PI * j / M);
    twS[j] = -Math.sin(2 * Math.PI * j / M);
  }
  const scale = Math.sqrt(2 / N);
  const inRe = new Float64Array(M), inIm = new Float64Array(M);
  const outRe = new Float64Array(M), outIm = new Float64Array(M);

  // Decimation-in-time FFT: radix 2 down to an odd length, then a plain DFT.
  function fft(inOff, stride, n, outOff) {
    if (n & 1) {
      const step = M / n;
      for (let k = 0; k < n; k++) {
        let sr = 0, si = 0;
        for (let j = 0; j < n; j++) {
          const t = ((j * k) % n) * step;
          const xr = inRe[inOff + j * stride], xi = inIm[inOff + j * stride];
          sr += xr * twC[t] - xi * twS[t];
          si += xr * twS[t] + xi * twC[t];
        }
        outRe[outOff + k] = sr; outIm[outOff + k] = si;
      }
      return;
    }
    const h = n >> 1;
    fft(inOff, stride * 2, h, outOff);
    fft(inOff + stride, stride * 2, h, outOff + h);
    const step = M / n;
    for (let k = 0; k < h; k++) {
      const wr = twC[k * step], wi = twS[k * step];
      const i0 = outOff + k, i1 = i0 + h;
      const br = outRe[i1] * wr - outIm[i1] * wi;
      const bi = outRe[i1] * wi + outIm[i1] * wr;
      const ar = outRe[i0], ai = outIm[i0];
      outRe[i0] = ar + br; outIm[i0] = ai + bi;
      outRe[i1] = ar - br; outIm[i1] = ai - bi;
    }
  }

  return function dct4(x, y) {
    for (let p = 0; p < M; p++) {
      const a = x[2 * p], b = x[N - 1 - 2 * p];
      inRe[p] = a * preC[p] - b * preS[p];
      inIm[p] = a * preS[p] + b * preC[p];
    }
    fft(0, 1, M, 0);
    for (let k = 0; k < M; k++) {
      const re = outRe[k] * postC[k] - outIm[k] * postS[k];
      const im = outRe[k] * postS[k] + outIm[k] * postC[k];
      y[2 * k] = scale * re;
      y[N - 1 - 2 * k] = -scale * im;
    }
  };
}

// Window w(n) = sin(pi/640 * (n + 0.5)), 0 <= n < 320.
function makeWindow() {
  const w = new Float64Array(FRAME);
  for (let n = 0; n < FRAME; n++) w[n] = Math.sin(Math.PI / 640 * (n + 0.5));
  return w;
}

function decoder({ bitRate = 32000, wordOrder = 'be' } = {}) {
  if (bitRate !== 24000 && bitRate !== 32000) throw new RangeError('bitRate must be 24000 or 32000');
  if (wordOrder !== 'be' && wordOrder !== 'le') throw new RangeError("wordOrder must be 'be' or 'le'");
  trees();
  const frameBits = bitRate / 50;
  const frameBytes = bitRate / 400;
  const hiFirst = wordOrder === 'be';

  const bits = new Uint8Array(frameBits);
  const rmsIndex = new Int32Array(REGIONS);
  const categories = new Int8Array(16 * REGIONS);
  const category = new Int8Array(REGIONS);
  const coefs = new Float64Array(FRAME);
  const prevCoefs = new Float64Array(FRAME);
  const u = new Float64Array(FRAME);
  const uOld = new Float64Array(HALF);
  const out = new Int16Array(FRAME);
  const k = new Int32Array(5);   // quantization indices of one vector
  const win = makeWindow();
  const dct4 = makeDct4();
  const seed = new Int16Array([1, 1, 1, 1]);
  let havePrev = false, lastErased = false;
  let pos = 0;

  function readBits(n) {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | bits[pos++];
    return v;
  }

  // Returns the leaf value, or -1 when the frame ends inside the code word.
  function readCode(tree) {
    let node = 0;
    for (;;) {
      if (pos >= frameBits) return -1;
      const next = tree[2 * node + bits[pos++]];
      if (next < 0) return ~next;
      node = next;
    }
  }

  function random() {
    let w = (seed[0] + seed[3]) << 16 >> 16;
    if (w < 0) w += 1;
    seed[3] = seed[2]; seed[2] = seed[1]; seed[1] = seed[0]; seed[0] = w;
    return w;
  }

  const d = { frameBytes, flag: 0, ranOut: false, frame };

  function decodeFrame(bytes, offset) {
    for (let i = 0, k = 0; i < frameBytes; i += 2) {
      const word = hiFirst ? (bytes[offset + i] << 8) | bytes[offset + i + 1]
                           : (bytes[offset + i + 1] << 8) | bytes[offset + i];
      for (let b = 15; b >= 0; b--) bits[k++] = (word >> b) & 1;
    }
    pos = 0;

    // Amplitude envelope (4.1).
    rmsIndex[0] = readBits(5);
    for (let r = 1; r < REGIONS; r++) {
      rmsIndex[r] = rmsIndex[r - 1] + readCode(regionTrees[r - 1]) - 12;
    }
    const available = frameBits - pos - 4;
    const control = readBits(4);

    // Categorization (4.2).
    categorize(rmsIndex, available, categories);
    for (let r = 0; r < REGIONS; r++) category[r] = categories[control * REGIONS + r];

    // MLT coefficients (4.3), with the insufficient-bits rule (4.5).
    coefs.fill(0);
    let ranOut = false;
    for (let r = 0; r < REGIONS; r++) {
      const c = category[r];
      if (ranOut) { category[r] = 7; continue; }
      if (c === 7) continue;
      const base = r * REGION_SIZE;
      const scale = rmsValue(rmsIndex[r]);
      const vd = VDIM[c], radix = KMAX[c] + 1, tree = vectorTrees[c], cent = CENTROIDS[c];
      for (let v = 0; v < REGION_SIZE; v += vd) {
        let index = readCode(tree);
        if (index < 0) { ranOut = true; break; }
        let signs = 0;
        for (let j = vd - 1; j >= 0; j--) {
          k[j] = index % radix;
          index = (index / radix) | 0;
          if (k[j]) signs++;
        }
        if (frameBits - pos < signs) { ranOut = true; break; }
        for (let j = 0; j < vd; j++) {
          if (k[j]) coefs[base + v + j] = (bits[pos++] ? scale : -scale) * cent[k[j]];
        }
      }
      if (ranOut) {
        category[r] = 7;
        coefs.fill(0, base, base + REGION_SIZE);
      }
    }

    // Noise fill (4.4).
    for (let r = 0; r < REGIONS; r++) {
      const c = category[r];
      if (c < 5) continue;
      const amp = NOISE_LEVEL[c] * rmsValue(rmsIndex[r]);
      for (let h = 0; h < 2; h++) {
        let w = random();
        const start = r * REGION_SIZE + h * 10;
        for (let i = start; i < start + 10; i++) {
          if (c === 7 || coefs[i] === 0) {
            coefs[i] = w & 1 ? amp : -amp;
            w >>= 1;
          }
        }
      }
    }

    // Frame checks.
    let left = frameBits - pos;
    if (ranOut) left--;
    let flag = 0;
    if (left > 0) {
      for (let i = 0; i < left; i++) if (bits[pos + i] === 0) { flag |= 1; break; }
    } else if (left < 0 && control < 15) {
      flag |= 2;
    }
    for (let r = 0; r < REGIONS; r++) {
      if (rmsIndex[r] < -8 || rmsIndex[r] > 31) { flag |= 4; break; }
    }
    d.flag = flag;
    d.ranOut = ranOut;
  }

  function frame(bytes, offset = 0, erased = false) {
    if (erased) {
      if (havePrev && !lastErased) coefs.set(prevCoefs);
      else coefs.fill(0);
      lastErased = true;
      d.flag = 1;
      d.ranOut = false;
    } else {
      if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
      if (!bytes || offset < 0 || offset + frameBytes > bytes.length) throw new RangeError('frame needs ' + frameBytes + ' bytes');
      decodeFrame(bytes, offset);
      prevCoefs.set(coefs);
      havePrev = true;
      lastErased = false;
    }

    // Inverse MLT (4.7): DCT-IV, then window and overlap-add.
    dct4(coefs, u);
    for (let n = 0; n < HALF; n++) {
      const a = win[n] * u[HALF - 1 - n] + win[FRAME - 1 - n] * uOld[n];
      const b = win[HALF + n] * u[n] - win[HALF - 1 - n] * uOld[HALF - 1 - n];
      out[n] = clip(a);
      out[n + HALF] = clip(b);
    }
    for (let n = 0; n < HALF; n++) uOld[n] = u[n + HALF];
    return out;
  }

  return d;
}

function clip(x) {
  const v = Math.round(x);
  return v > 32767 ? 32767 : v < -32768 ? -32768 : v;
}

function decode(bytes, { bitRate = 32000, wordOrder = 'be' } = {}) {
  const d = decoder({ bitRate, wordOrder });
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  const frames = Math.floor(bytes.length / d.frameBytes);
  const pcm = new Int16Array(frames * FRAME);
  let errors = 0;
  for (let f = 0; f < frames; f++) {
    pcm.set(d.frame(bytes, f * d.frameBytes), f * FRAME);
    if (d.flag) errors++;
  }
  return { pcm, frames, errors };
}

const api = { decoder, decode };
root.VDRG7221 = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
