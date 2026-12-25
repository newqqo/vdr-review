// 音訊工具：WAV 檔頭、語音頻段音量包絡（供波形顯示與依波形拆句）、有聲段偵測、船體幾何。
(function (root) {
  'use strict';
  const ENV_RATE = 20; // 包絡每秒20格（50毫秒）

  function wavHeader(samples, rate, channels = 1) { // samples: all channels together
    const h = new DataView(new ArrayBuffer(44));
    const w = (o, s) => { for (let k = 0; k < 4; k++) h.setUint8(o + k, s.charCodeAt(k)); };
    w(0, 'RIFF'); h.setUint32(4, 36 + samples * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, channels, true); h.setUint32(24, rate, true);
    h.setUint32(28, rate * 2 * channels, true); h.setUint16(32, 2 * channels, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, samples * 2, true);
    return new Uint8Array(h.buffer);
  }

  // MIT. Two parallel pairs of biquads, staggered two samples apart.
  function kernel() {
    // Rebuild with node scripts/vdr_review/wasm/build.js. No fetch or shared memory.
    const encoded = /* wasm:base64 */ 'AGFzbQEAAAABFARgA39/fwBgAX8AYAF/AGACf3wAAwUEAAECAwUEAQEBAQc3BQZtZW1vcnkCAAZmaWx0ZXIAAAdzYW1wbGVzAAEIYXVkaW9QQ00AAgxsaXN0ZW5pbmdQQ00AAwrRLASPESYBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AX8BfwF/AX8BfAF8QYDAACEjQcACISVBAP0ABAAhA0EA/QAEECEEQQD9AAQgIQVBAP0ABDAhBkEA/QAEQCEHQQD9AARQIQhBAP0ABGAhCUEA/QAEcCEKQQD9CgOAASETQQD9CgOIASEUQQD9CgOQASEVQQD9CgOYASEWQQD9CgOgASEXQQD9CgOoASEYQQD9CgOwASEZQQD9CgO4ASEaQQD9CgPAASEbQQD9CgPIASEcA0BEAAAAAAAAAAAhKCABIAJqISRBACECICMoAgBFBEAgAyELIAQhDCAFIQ0gBiEOIAchDyAIIRAgCSERIAohEiAjLgEAt0QAAAAAAAAAP6L9FCAJ/Q0AAQIDBAUGBxAREhMUFRYX/V79XyEfIAkgCv0NCAkKCwwNDg8QERITFBUWF/1e/V8hICATIB/98gEgFSAD/fIB/fABIBMgBf3yAf3wASAXIAf98gH98QEgGSAJ/fIB/fEBIBv98wEhISADIQUgHyEDIAchCSAhIQcgFCAg/fIBIBYgBP3yAf3wASAUIAb98gH98AEgGCAI/fIB/fEBIBogCv3yAf3xASAc/fMBISIgBCEGICAhBCAIIQogIiEIICL9IQG2uyEnICggJyAnoqAhKCAjQQJqISMgJEF/aiEkICMuAQC3RAAAAAAAAAA/ov0UIAn9DQABAgMEBQYHEBESExQVFhf9Xv1fIR8gCSAK/Q0ICQoLDA0ODxAREhMUFRYX/V79XyEgIBMgH/3yASAVIAP98gH98AEgEyAF/fIB/fABIBcgB/3yAf3xASAZIAn98gH98QEgG/3zASEhIAMhBSAfIQMgByEJICEhByAUICD98gEgFiAE/fIB/fABIBQgBv3yAf3wASAYIAj98gH98QEgGiAK/fIB/fEBIBz98wEhIiAEIQYgICEEIAghCiAiIQggIv0hAba7IScgKCAnICeioCEoICNBAmohIyAkQX9qISQgKEQAAAAAAAAAAGEEQCADIAv9USAEIAz9Uf1QIAUgDf1R/VAgBiAO/VH9UCAHIA/9Uf1QIAggEP1R/VAgCSAR/VH9UCAKIBL9Uf1Q/VNFBEACQANAICRBCEgNASAj/QAEAP1TDQEgI0EQaiEjICRBeGohJEEBDQALCwJAA0AgJEECSA0BICMoAgANASAjQQRqISMgJEF+aiEkQQENAAsLBSAkQQROIAf97AH9DAAAAAAAABAAAAAAAAAAEAD9TP1TRXEEQCAj/V0DAP1TRQRAQQQhJgNAICMuAQC3RAAAAAAAAAA/ov0UIAn9DQABAgMEBQYHEBESExQVFhf9Xv1fIR8gCSAK/Q0ICQoLDA0ODxAREhMUFRYX/V79XyEgIBMgH/3yASAVIAP98gH98AEgEyAF/fIB/fABIBcgB/3yAf3xASAZIAn98gH98QEgG/3zASEhIAMhBSAfIQMgByEJICEhByAUICD98gEgFiAE/fIB/fABIBQgBv3yAf3wASAYIAj98gH98QEgGiAK/fIB/fEBIBz98wEhIiAEIQYgICEEIAghCiAiIQggIv0hAba7IScgKCAnICeioCEoICNBAmohIyAkQX9qISQgJkF/aiEmICYNAAsgKEQAAAAAAAAAAGEgAyAL/VEgBCAM/VH9UCAFIA39Uf1QIAYgDv1R/VAgByAP/VH9UCAIIBD9Uf1QIAkgEf1R/VAgCiAS/VH9UP1TRXEEQAJAA0AgJEEGSA0BICMoAgAgI/1dAwT9U3INASAjQQxqISMgJEF6aiEkQQENAAsLCwsFIAwgDv1QIAT9UCAG/VD97AH9U0UgCCAQ/VEgCiAS/VH9UCAI/ewB/QwAAAAAAAAAAAAAAAAAAAAA/UogCv3sAf0MAAAAAAAAAAAAAAAAAAAAAP1K/U79Tf1Q/VNFcQRAAkADQCAkQQJIDQEgByAI/Q0ICQoLDA0ODxAREhMUFRYX/V79XyEdIAkgCv0NCAkKCwwNDg8QERITFBUWF/1e/V8hHiAdIB79UP3sAf1TRUUNASAdIQQgHiEGICMuAQC3RAAAAAAAAAA/ov0UIAn9DQABAgMEBQYHEBESExQVFhf9Xv1fIR8gEyAf/fIBIBUgA/3yAf3wASATIAX98gH98AEgFyAH/fIB/fEBIBkgCf3yAf3xASAb/fMBISEgAyEFIB8hAyAHIQkgISEHICNBAmohIyAjLgEAt0QAAAAAAAAAP6L9FCAJ/Q0AAQIDBAUGBxAREhMUFRYX/V79XyEfIBMgH/3yASAVIAP98gH98AEgEyAF/fIB/fABIBcgB/3yAf3xASAZIAn98gH98QEgG/3zASEhIAMhBSAfIQMgByEJICEhByAjQQJqISMgJEF+aiEkQQENAAsLCwsLCwsgJARAA0AgIy4BALdEAAAAAAAAAD+i/RQgCf0NAAECAwQFBgcQERITFBUWF/1e/V8hHyAJIAr9DQgJCgsMDQ4PEBESExQVFhf9Xv1fISAgEyAf/fIBIBUgA/3yAf3wASATIAX98gH98AEgFyAH/fIB/fEBIBkgCf3yAf3xASAb/fMBISEgAyEFIB8hAyAHIQkgISEHIBQgIP3yASAWIAT98gH98AEgFCAG/fIB/fABIBggCP3yAf3xASAaIAr98gH98QEgHP3zASEiIAQhBiAgIQQgCCEKICIhCCAi/SEBtrshJyAoICcgJ6KgISggI0ECaiEjICRBf2ohJCAkDQALCyAlICg5AwAgJUEIaiElIABBf2ohACAADQALQQAgA/0LBABBACAE/QsEEEEAIAX9CwQgQQAgBv0LBDBBACAH/QsEQEEAIAj9CwRQQQAgCf0LBGBBACAK/QsEcAvbESUBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF7AXsBewF/AX8Bf0GAwAAhI0GAgAIhJEEA/QAEACEBQQD9AAQQIQJBAP0ABCAhA0EA/QAEMCEEQQD9AARAIQVBAP0ABFAhBkEA/QAEYCEHQQD9AARwIQhBAP0KA4ABIRFBAP0KA4gBIRJBAP0KA5ABIRNBAP0KA5gBIRRBAP0KA6ABIRVBAP0KA6gBIRZBAP0KA7ABIRdBAP0KA7gBIRhBAP0KA8ABIRlBAP0KA8gBIRoDQCAjQf8BcUUgAEECTnEEQCAjKAIARQRAIAEhCSACIQogAyELIAQhDCAFIQ0gBiEOIAchDyAIIRAgIy4BALdEAAAAAAAAAD+i/RQgB/0NAAECAwQFBgcQERITFBUWF/1e/V8hHSAHIAj9DQgJCgsMDQ4PEBESExQVFhf9Xv1fIR4gESAd/fIBIBMgAf3yAf3wASARIAP98gH98AEgFSAF/fIB/fEBIBcgB/3yAf3xASAZ/fMBIR8gASEDIB0hASAFIQcgHyEFIBIgHv3yASAUIAL98gH98AEgEiAE/fIB/fABIBYgBv3yAf3xASAYIAj98gH98QEgGv3zASEgIAIhBCAeIQIgBiEIICAhBiAkICD9IQG2OAIAICRBBGohJCAjQQJqISMgAEF/aiEAICMuAQC3RAAAAAAAAAA/ov0UIAf9DQABAgMEBQYHEBESExQVFhf9Xv1fIR0gByAI/Q0ICQoLDA0ODxAREhMUFRYX/V79XyEeIBEgHf3yASATIAH98gH98AEgESAD/fIB/fABIBUgBf3yAf3xASAXIAf98gH98QEgGf3zASEfIAEhAyAdIQEgBSEHIB8hBSASIB798gEgFCAC/fIB/fABIBIgBP3yAf3wASAWIAb98gH98QEgGCAI/fIB/fEBIBr98wEhICACIQQgHiECIAYhCCAgIQYgJCAg/SEBtjgCACAkQQRqISQgI0ECaiEjIABBf2ohAEEBBEAgASAJ/VEgAiAK/VH9UCADIAv9Uf1QIAQgDP1R/VAgBSAN/VH9UCAGIA79Uf1QIAcgD/1R/VAgCCAQ/VH9UP1TRQRAICRBCGv9CgMAISICQANAIABBCEgNASAj/QAEAP1TDQEgJCAi/QsEACAkICL9CwQQICRBIGohJCAjQRBqISMgAEF4aiEAQQENAAsLAkADQCAAQQJIDQEgIygCAA0BICQgIv1bAwAAICRBCGohJCAjQQRqISMgAEF+aiEAQQENAAsLBSAAQQROIAX97AH9DAAAAAAAABAAAAAAAAAAEAD9TP1TRXEEQCAj/V0DAP1TRQRAQQQhJQNAICMuAQC3RAAAAAAAAAA/ov0UIAf9DQABAgMEBQYHEBESExQVFhf9Xv1fIR0gByAI/Q0ICQoLDA0ODxAREhMUFRYX/V79XyEeIBEgHf3yASATIAH98gH98AEgESAD/fIB/fABIBUgBf3yAf3xASAXIAf98gH98QEgGf3zASEfIAEhAyAdIQEgBSEHIB8hBSASIB798gEgFCAC/fIB/fABIBIgBP3yAf3wASAWIAb98gH98QEgGCAI/fIB/fEBIBr98wEhICACIQQgHiECIAYhCCAgIQYgJCAg/SEBtjgCACAkQQRqISQgI0ECaiEjIABBf2ohACAlQX9qISUgJQ0AC0EBIAEgCf1RIAIgCv1R/VAgAyAL/VH9UCAEIAz9Uf1QIAUgDf1R/VAgBiAO/VH9UCAHIA/9Uf1QIAggEP1R/VD9U0VxBEAgJEEYa/0ABAAhISAkQQhr/V0DACEiAkADQCAAQQZIDQEgIygCACAj/V0DBP1Tcg0BICQgIf0LBAAgJCAi/VsDEAAgJEEYaiEkICNBDGohIyAAQXpqIQBBAQ0ACwsLCwUgCiAM/VAgAv1QIAT9UP3sAf1TRSAGIA79USAIIBD9Uf1QIAb97AH9DAAAAAAAAAAAAAAAAAAAAAD9SiAI/ewB/QwAAAAAAAAAAAAAAAAAAAAA/Ur9Tv1N/VD9U0VxBEAgJEEIa/0KAwAhIgJAA0AgAEECSA0BICNB/wFxQfwBRg0BIAUgBv0NCAkKCwwNDg8QERITFBUWF/1e/V8hGyAHIAj9DQgJCgsMDQ4PEBESExQVFhf9Xv1fIRwgGyAc/VD97AH9U0VFDQEgGyECIBwhBCAjLgEAt0QAAAAAAAAAP6L9FCAH/Q0AAQIDBAUGBxAREhMUFRYX/V79XyEdIBEgHf3yASATIAH98gH98AEgESAD/fIB/fABIBUgBf3yAf3xASAXIAf98gH98QEgGf3zASEfIAEhAyAdIQEgBSEHIB8hBSAjQQJqISMgIy4BALdEAAAAAAAAAD+i/RQgB/0NAAECAwQFBgcQERITFBUWF/1e/V8hHSARIB398gEgEyAB/fIB/fABIBEgA/3yAf3wASAVIAX98gH98QEgFyAH/fIB/fEBIBn98wEhHyABIQMgHSEBIAUhByAfIQUgI0ECaiEjICQgIv1bAwAAICRBCGohJCAAQX5qIQBBAQ0ACwsLCwsLCwsgAARAICMuAQC3RAAAAAAAAAA/ov0UIAf9DQABAgMEBQYHEBESExQVFhf9Xv1fIR0gByAI/Q0ICQoLDA0ODxAREhMUFRYX/V79XyEeIBEgHf3yASATIAH98gH98AEgESAD/fIB/fABIBUgBf3yAf3xASAXIAf98gH98QEgGf3zASEfIAEhAyAdIQEgBSEHIB8hBSASIB798gEgFCAC/fIB/fABIBIgBP3yAf3wASAWIAb98gH98QEgGCAI/fIB/fEBIBr98wEhICACIQQgHiECIAYhCCAgIQYgJCAg/SEBtjgCACAkQQRqISQgI0ECaiEjIABBf2ohAAsgAA0AC0EAIAH9CwQAQQAgAv0LBBBBACAD/QsEIEEAIAT9CwQwQQAgBf0LBEBBACAG/QsEUEEAIAf9CwRgQQAgCP0LBHALnwQGAXsBewF7AXsBfwF/QYCAAiEFQYDAACEGA0AgBiAF/QAEACEBIAH9XyECIAL9DAAAAAAAAOBAAAAAAAAA4ED9DAAAAADA/99AAAAAAMD/30AgAv0MAAAAAAAAAAAAAAAAAAAAAP1J/VL98gH9DAAAAAAAAOA/AAAAAAAA4D/98AH9df38ASABIAH9DQgJCgsMDQ4PAAECAwQFBgf9XyECIAL9DAAAAAAAAOBAAAAAAAAA4ED9DAAAAADA/99AAAAAAMD/30AgAv0MAAAAAAAAAAAAAAAAAAAAAP1J/VL98gH9DAAAAAAAAOA/AAAAAAAA4D/98AH9df38Af0NAAECAwQFBgcQERITFBUWFyAF/QAEECEBIAH9XyECIAL9DAAAAAAAAOBAAAAAAAAA4ED9DAAAAADA/99AAAAAAMD/30AgAv0MAAAAAAAAAAAAAAAAAAAAAP1J/VL98gH9DAAAAAAAAOA/AAAAAAAA4D/98AH9df38ASABIAH9DQgJCgsMDQ4PAAECAwQFBgf9XyECIAL9DAAAAAAAAOBAAAAAAAAA4ED9DAAAAADA/99AAAAAAMD/30AgAv0MAAAAAAAAAAAAAAAAAAAAAP1J/VL98gH9DAAAAAAAAOA/AAAAAAAA4D/98AH9df38Af0NAAECAwQFBgcQERITFBUWF/2FAf0LBAAgBUEgaiEFIAZBEGohBiAAQXhqIQAgAA0ACwu/BQYBewF7AXsBewF/AX9BgIACIQZBgMAAIQcDQCAHIAb9AAQAIQIgAv1fIAH9FP3yAf0MAAAAAAAA8D8AAAAAAADwP/32Af0MAAAAAAAA8L8AAAAAAADwv/33Af0MAAAAAMD/30AAAAAAwP/fQP3yASEEIAT9dSEFIAUgBCAF/fEB/QwAAAAAAADgPwAAAAAAAOA//Uz9DAAAAAAAAPA/AAAAAAAA8D/9Tv3wAf38ASACIAL9DQgJCgsMDQ4PAAECAwQFBgf9XyAB/RT98gH9DAAAAAAAAPA/AAAAAAAA8D/99gH9DAAAAAAAAPC/AAAAAAAA8L/99wH9DAAAAADA/99AAAAAAMD/30D98gEhBCAE/XUhBSAFIAQgBf3xAf0MAAAAAAAA4D8AAAAAAADgP/1M/QwAAAAAAADwPwAAAAAAAPA//U798AH9/AH9DQABAgMEBQYHEBESExQVFhcgBv0ABBAhAiAC/V8gAf0U/fIB/QwAAAAAAADwPwAAAAAAAPA//fYB/QwAAAAAAADwvwAAAAAAAPC//fcB/QwAAAAAwP/fQAAAAADA/99A/fIBIQQgBP11IQUgBSAEIAX98QH9DAAAAAAAAOA/AAAAAAAA4D/9TP0MAAAAAAAA8D8AAAAAAADwP/1O/fAB/fwBIAIgAv0NCAkKCwwNDg8AAQIDBAUGB/1fIAH9FP3yAf0MAAAAAAAA8D8AAAAAAADwP/32Af0MAAAAAAAA8L8AAAAAAADwv/33Af0MAAAAAMD/30AAAAAAwP/fQP3yASEEIAT9dSEFIAUgBCAF/fEB/QwAAAAAAADgPwAAAAAAAOA//Uz9DAAAAAAAAPA/AAAAAAAA8D/9Tv3wAf38Af0NAAECAwQFBgcQERITFBUWF/2FAf0LBAAgBkEgaiEGIAdBEGohByAAQXhqIQAgAA0ACws=';
    const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
      : typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64')
      : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    return new WebAssembly.Instance(new WebAssembly.Module(code)).exports;
  }
  const wasm = kernel(), arena = wasm.memory.buffer;

  const state = new Float64Array(arena, 0, 16), taps = new Float64Array(arena, 128, 10);
  const energy = new Float64Array(arena, 320, 960), input = new Int16Array(arena, 8192);
  function setup(rate, f0, k) {
    const w0 = 2 * Math.PI * f0 / rate, cs = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2);
    taps[k] = k ? (1 - cs) / 2 : (1 + cs) / 2;
    taps[k + 2] = k ? 1 - cs : -(1 + cs);
    taps[k + 4] = -2 * cs;
    taps[k + 6] = 1 - al;
    taps[k + 8] = 1 + al;
  }
  function powers(pcm, rate, hop, db, first = 0, limit = db.length) {
    const n = db.length;
    if (!first) {
      state.fill(0);
      setup(rate, 300, 0);
      setup(rate, Math.min(3400, rate / 2 - 300), 1);
    }
    const capacity = Math.min(energy.length, Math.floor((input.length - 6) / hop));
    for (let k = first; k < limit; k += capacity) {
      // The first six steps have zero output. Read six samples
      // ahead, then drain the last six outputs with zero input.
      const count = Math.min(limit - k, capacity), warm = k ? 0 : 6;
      const end = (k + count) * hop;
      input.set(pcm.subarray(k * hop + 6 - warm, Math.min(n * hop, end + 6)));
      if (end === n * hop) input.fill(0, count * hop + warm - 6, count * hop + warm);
      wasm.filter(count, hop, warm);
      for (let j = 0; j < count; j++) db[k + j] = 10 * Math.log10(energy[j] / hop + 1e-10);
    }
    return db;
  }

  function biquad(x, rate, type, f0) { // RBJ cookbook，Q=0.7071，就地濾波
    const w0 = 2 * Math.PI * f0 / rate, cs = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2);
    let b0, b1, b2;
    if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; } else { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
    const a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i], y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
      x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
    }
  }

  function scalarBand(pcm, rate) {
    const x = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) x[i] = pcm[i] / 32768;
    biquad(x, rate, 'hp', 300); biquad(x, rate, 'hp', 300);
    const lp = Math.min(3400, rate / 2 - 300);
    biquad(x, rate, 'lp', lp); biquad(x, rate, 'lp', lp);
    return x;
  }
  // The listening filter is the waveform filter before energy accumulation.
  // Preserve the six-sample pipeline delay across blocks and flush even a
  // one-sample excerpt. Each call starts with fresh feedback.
  const filtered = new Float32Array(arena, 32768);
  function writePCM(x, out, offset = 0, start = 0, end = x.length, gain = null) {
    let i = start;
    if (x instanceof Float32Array && Number.isInteger(offset) && Number.isInteger(start) &&
        start >= 0 && start + offset >= 0 && end <= x.length && end + offset <= out.length) {
      while (i + 8 <= end) {
        const n = Math.min(end - i, filtered.length) & ~7;
        filtered.set(x.subarray(i, i + n));
        if (gain == null) wasm.audioPCM(n);
        else wasm.listeningPCM(n, gain);
        out.set(input.subarray(0, n), offset + i);
        i += n;
      }
    }
    for (; i < end; i++) {
      const v = gain == null ? x[i] : x[i] * gain;
      out[offset + i] = Math.round(Math.max(-1, Math.min(1, v)) * (gain == null && v < 0 ? 32768 : 32767));
    }
  }
  function voiceBand(pcm, rate) {
    if (!(pcm instanceof Int16Array)) return scalarBand(pcm, rate);
    const x = new Float32Array(pcm.length);
    state.fill(0);
    setup(rate, 300, 0);
    setup(rate, Math.min(3400, rate / 2 - 300), 1);
    for (let pos = 0; pos < x.length + 6; pos += filtered.length) {
      const count = Math.min(filtered.length, x.length + 6 - pos);
      const part = pcm.subarray(pos, pos + count);
      input.set(part);
      input.fill(0, part.length, count);
      wasm.samples(count);
      x.set(filtered.subarray(pos ? 0 : 6, count), Math.max(0, pos - 6));
    }
    return x;
  }
  // 300–3400 Hz 能量相對於20秒滾動第15百分位底噪的分貝數，映射為0–255（(dB−底噪−2)/22）
  function scalarPowers(pcm, rate, hop, n) {
    const x = scalarBand(pcm, rate);
    const db = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let e = 0;
      for (let i = k * hop, j = i + hop; i < j; i++) e += x[i] * x[i];
      db[k] = 10 * Math.log10(e / hop + 1e-10);
    }
    return db;
  }
  // Only one rank of each 20-second window is observable. Partition a
  // small reusable copy around a pivot and continue on the side holding
  // that rank. Keep typed-array sort for exceptional floats or bad pivots.
  function percentile(a, count, rank, ordered) {
    let lo = 0, hi = count - 1;
    for (let pass = 0; ordered && pass < 16; pass++) {
      if (lo >= hi) return a[rank];
      const pivot = a[(lo + hi) >> 1];
      let l = lo, h = hi;
      do {
        while (a[l] < pivot) l++;
        while (a[h] > pivot) h--;
        if (l <= h) {
          const t = a[l]; a[l++] = a[h]; a[h--] = t;
        }
      } while (l <= h);
      if (rank <= h) hi = h;
      else if (rank >= l) lo = l;
      else return a[rank];
    }
    return a.subarray(0, count).sort()[rank];
  }
  function noiseFloor(db, W, step) {
    const n = db.length, floorAt = [], a = new Float32Array(Math.min(n, 2*W));
    // Numeric < and > agree with Float32Array.sort except for NaNs and
    // signed zeros. Detect these once, outside the overlapping windows.
    let ordered = true;
    for (let k = 0; k < n; k++) if (Number.isNaN(db[k]) || Object.is(db[k], -0)) {
      ordered = false; break;
    }
    for (let k = 0; k < n + step; k += step) {
      const first = Math.max(0, k - W), last = Math.min(n, k + W);
      const len = last - first;
      a.set(db.subarray(first, last));
      floorAt.push(len ? percentile(a, len, Math.floor(len * 0.15), ordered) : -100);
    }
    return floorAt;
  }
  function envelope(pcm, rate) {
    const hop = Math.round(rate / ENV_RATE), n = Math.floor(pcm.length / hop);
    const db = pcm instanceof Int16Array && hop >= 6 && hop <= input.length - 6
      ? powers(pcm, rate, hop, new Float32Array(n)) : scalarPowers(pcm, rate, hop, n);
    return levels(db);
  }
  /** The tables of a transform of `size` points over a window of `n` samples. @type {Map<string, { window: Float64Array, cos: Float64Array, sin: Float64Array, order: Uint16Array }>} */
  const transforms = new Map();
  function transform(size, n) {
    const key = size + ':' + n;
    let t = transforms.get(key);
    if (!t) {
      t = { window: Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)), cos: new Float64Array(size / 2), sin: new Float64Array(size / 2), order: new Uint16Array(size) };
      for (let i = 0; i < size / 2; i++) { t.cos[i] = Math.cos(2 * Math.PI * i / size); t.sin[i] = -Math.sin(2 * Math.PI * i / size); }
      for (let i = 1, j = 0; i < size; i++) { let b = size >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; t.order[i] = j; }
      transforms.set(key, t);
    }
    return t;
  }
  const TONE_STEP = 15, TONE_FROM = 800; // Hz: below, one overtone of a voice can be nearly all of its sound
  /**
   * The bins of an envelope in which nearly all of the sound is one frequency, as in the beep of an alarm: that
   * frequency in steps of TONE_STEP, 0 for any other sound, one below TONE_FROM and bins not above `level`. Speech has several
   * harmonics that move; whether a tone is held or repeated is for the caller to see. The level is that of a low voice.
   * @param {Int16Array} pcm @param {number} rate @param {ArrayLike<number>} env the envelope of the same samples
   */
  function tones(pcm, rate, env, level = 48) {
    // About 8,000 samples a second are enough up to 3,400 Hz.
    const hop = Math.round(rate / ENV_RATE), every = Math.max(1, Math.floor(rate / 7300)), n = Math.floor(hop / every);
    const size = n <= 512 ? 512 : n <= 1024 ? 1024 : 2048, { window, cos, sin, order } = transform(size, n);
    const re = new Float64Array(size), im = new Float64Array(size), half = size / 2, hz = rate / every / size;
    const low = Math.ceil(300 / hz), high = Math.min(half - 1, Math.floor(3400 / hz)), wide = Math.ceil(2.2 * size / n);
    const out = new Uint8Array(env.length), power = new Float64Array(half);
    if (n < 100) return out;
    for (let k = 0; k < env.length;) {
      // Two bins at a time, one as the real and one as the imaginary part.
      while (k < env.length && env[k] <= level) k++;
      const a = k++;
      while (k < env.length && env[k] <= level) k++;
      const b = k++;
      if (a >= env.length) break;
      re.fill(0); im.fill(0);
      for (const [bin, part] of /** @type {[number, Float64Array][]} */ ([[a, re], [b, im]])) {
        if (bin >= env.length) continue;
        for (let i = 0, p = bin * hop; i < n; i++) {
          let v = 0;
          for (let j = 0; j < every; j++) v += pcm[p++];
          part[order[i]] = v * window[i];
        }
      }
      for (let len = 2; len <= size; len <<= 1) {
        const h = len >> 1, stride = size / len;
        for (let i = 0; i < size; i += len) for (let j = 0, w = 0; j < h; j++, w += stride) {
          const x = i + j, y = x + h, r = re[y] * cos[w] - im[y] * sin[w], s = re[y] * sin[w] + im[y] * cos[w];
          re[y] = re[x] - r; im[y] = im[x] - s; re[x] += r; im[x] += s;
        }
      }
      for (const bin of [a, b]) {
        if (bin >= env.length) continue;
        let top = low, all = 0, near = 0;
        for (let i = low; i <= high; i++) {
          const j = size - i, x = bin === a ? re[i] + re[j] : im[i] + im[j], y = bin === a ? im[i] - im[j] : re[j] - re[i];
          power[i] = x * x + y * y; all += power[i];
          if (power[i] > power[top]) top = i;
        }
        for (let i = Math.max(low, top - wide); i <= Math.min(high, top + wide); i++) near += power[i];
        if (near >= 0.8 * all && all > 0 && top * hz >= TONE_FROM) out[bin] = Math.max(1, Math.round(top * hz / TONE_STEP));
      }
    }
    return out;
  }
  // Native audio decoders return whole records to the page, sometimes
  // several minutes long. Yield only between complete bins. Save the exact
  // filter state and coefficients across each yield as another clip/export
  // can use the same Wasm instance. The noise floor still spans all bins.
  async function envelopeAsync(pcm, rate, pause) {
    const hop = Math.round(rate / ENV_RATE);
    if (!(pcm instanceof Int16Array) || !(hop >= 6 && hop <= input.length - 6)) return envelope(pcm, rate);
    const n = Math.floor(pcm.length / hop), db = new Float32Array(n);
    const step = Math.floor(524288 / hop);
    const feedback = new Uint8Array(arena, 0, taps.byteOffset + taps.byteLength);
    for (let k = 0; k < n; k += step) {
      if (k) {
        const saved = feedback.slice();
        await pause();
        feedback.set(saved);
      }
      powers(pcm, rate, hop, db, k, Math.min(n, k + step));
    }
    return levels(db);
  }
  function levels(db) {
    const n = db.length;
    const W = 10 * ENV_RATE, step = ENV_RATE, floorAt = noiseFloor(db, W, step);
    const out = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      const a = Math.floor(k / step), f = k / step - a;
      const fl = floorAt[a] * (1 - f) + (floorAt[Math.min(a + 1, floorAt.length - 1)]) * f;
      const v = (db[k] - fl - 2) / 22;
      out[k] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
    }
    return out;
  }

  // 有聲段（例：VHF 開口）：包絡超過門檻，已知空白小於 gap 秒合併，短於 minDur 捨棄。
  // known 可省略以保留舊行為；提供時，未分析／缺資料格一律斷開，不能當成安靜跨過。
  // With a previous result, only [changed[0], changed[1]) can differ. Include
  // enough unchanged bins on both sides to capture even a previously discarded
  // short burst that can now join its neighbour. Anything crossing this margin
  // already had a visible interval, or is still too short and cannot join.
  function segments(env, th = 64, gap = 1.5, minDur = 0.5, known, previous, changed) {
    let from = 0, to = env.length, left = 0, right = 0, carryStart = -1, carryEnd = -1;
    if (previous && changed) {
      const margin = Math.ceil((gap + minDur) * ENV_RATE) + 1;
      from = Math.max(0, changed[0] - margin);
      to = Math.min(env.length, changed[1] + margin);
      // Find old intervals intersecting the padded range. A band spanning
      // either edge remains connected there because the padding is unchanged.
      let hi = previous.length;
      while (left < hi) {
        const mid = (left + hi) >>> 1;
        if (previous[mid][1] <= from / ENV_RATE) left = mid + 1; else hi = mid;
      }
      right = left;
      while (right < previous.length && previous[right][0] < to / ENV_RATE) right++;
      if (left < right) {
        if (previous[left][0] < from / ENV_RATE) carryStart = Math.round(previous[left][0] * ENV_RATE);
        if (previous[right - 1][1] > to / ENV_RATE) carryEnd = Math.round(previous[right - 1][1] * ENV_RATE);
      }
    }
    const segs = left ? previous.slice(0, left) : [];
    let st = -1, last = -1;
    for (let k = from; k <= to; k++) {
      const unknown = k < to && known != null && !known[k];
      const on = k < to && !unknown && env[k] > th;
      if (on) {
        if (st < 0) { st = carryStart < 0 ? k : carryStart; carryStart = -1; }
        last = k;
      } else if (st >= 0 && (unknown || k === to || (k - last) / ENV_RATE > gap)) {
        if (k === to && carryEnd >= 0) last = carryEnd - 1;
        if ((last + 1 - st) / ENV_RATE >= minDur) segs.push([st / ENV_RATE, (last + 1) / ENV_RATE]);
        st = -1;
      }
    }
    if (changed && previous && right < previous.length) return segs.concat(previous.slice(right));
    return segs;
  }

  // ---- 船體幾何（公尺；x 東、y 北；艏向自北順時針）----
  function hullXY(x0, y0, hdg, s) {
    const A = s.A, B = s.B, C = s.C, D = s.D, L = A + B, h = hdg * Math.PI / 180;
    const sin = Math.sin(h), cos = Math.cos(h), bow = A - 0.12 * L;
    const point = (f, st) => [x0 + f * sin + st * cos, y0 + f * cos - st * sin];
    return [point(-B, -C), point(bow, -C), point(A, (D - C) / 2), point(bow, D), point(-B, D)];
  }
  function distances(vertices, edges, best) {
    // Each endpoint is also the start of the next edge. Project it once
    // onto each opposite segment, sharing the segment's squared length.
    // Reject only clear losses. Math.hypot still decides all close calls,
    // underflow and non-finite inputs, and supplies every returned distance.
    let bound = best > 1e-100 ? best * best * 1.001 : Infinity;
    for (let i = 0; i < edges.length; i++) {
      const a = edges[i], b = edges[(i + 1) % edges.length];
      const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
      for (let j = 0; j < vertices.length; j++) {
        const x = vertices[j][0] - a[0], y = vertices[j][1] - a[1];
        const t = L2 ? Math.max(0, Math.min(1, (x * vx + y * vy) / L2)) : 0;
        const dx = x - t * vx, dy = y - t * vy;
        if (dx * dx + dy * dy > bound && Number.isFinite(dx) && Number.isFinite(dy)) continue;
        best = Math.min(best, Math.hypot(dx, dy));
        bound = best > 1e-100 ? best * best * 1.001 : Infinity;
      }
    }
    return best;
  }
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function inside(p, poly) {
    let c = false;
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      const x1 = a[0], y1 = a[1], x2 = b[0], y2 = b[1];
      if ((y1 > p[1]) !== (y2 > p[1]) && p[0] < (x2 - x1) * (p[1] - y1) / (y2 - y1) + x1) c = !c;
    }
    return c;
  }
  function polyDist(P, Q) {
    for (let i = 0; i < P.length; i++) if (inside(P[i], Q)) return 0;
    for (let j = 0; j < Q.length; j++) if (inside(Q[j], P)) return 0;
    for (let i = 0; i < P.length; i++) for (let j = 0; j < Q.length; j++) {
      const p = P[i], q = P[(i + 1) % P.length], a = Q[j], b = Q[(j + 1) % Q.length];
      if (orient(p, q, a) * orient(p, q, b) < 0 && orient(a, b, p) * orient(a, b, q) < 0) return 0;
    }
    return distances(Q, P, distances(P, Q, Infinity));
  }

  // Keep tiny longitude differences untouched while taking the short path across ±180°.
  function wrapLon(lon) {
    if (lon >= -180 && lon <= 180) return lon;
    return ((lon + 180) % 360 + 360) % 360 - 180;
  }
  /** Metres in one degree of latitude, and of longitude at a latitude. @param {number} lat */
  const MLAT = 111132, lonScale = lat => 111320 * Math.cos(lat * Math.PI / 180);
  /** The longitude that is nearest to `ref`, outside ±180° where the two lie on either side of it: a map draws them together. @param {number} lon @param {number} ref */
  const lonNear = (lon, ref) => Math.abs(lon - ref) <= 180 ? lon : lon + (lon < ref ? 360 : -360);
  function trackLines(points) {
    const lines = [];
    let line;
    for (const point of points) {
      const prev = line?.at(-1);
      if (!prev || Math.abs(point[1] - prev[1]) > 180) {
        line = [];
        lines.push(line);
      }
      line.push(point);
    }
    return lines;
  }

  // 依時間內插 [t,lat,lon,...] 序列；前後兩點相隔超過 maxGap 毫秒則不內插
  function interp(arr, t, maxGap) {
    if (!arr || !arr.length || t < arr[0][0] || t > arr[arr.length - 1][0]) return null;
    let lo = 0, hi = arr.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m][0] <= t) lo = m; else hi = m; }
    const a = arr[lo], b = arr[hi];
    if (a[0] === t) return [a[1], a[2], a];
    if (b[0] === t) return [b[1], b[2], b];
    if (b[0] - a[0] > maxGap) return null;
    const w = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    return [a[1] + w * (b[1] - a[1]), wrapLon(a[2] + w * wrapLon(b[2] - a[2])), w < 0.5 ? a : b];
  }

  const api = { ENV_RATE, TONE_STEP, wavHeader, envelope, envelopeAsync, tones, voiceBand, writePCM, segments, hullXY, polyDist, interp, wrapLon, MLAT, lonScale, lonNear, trackLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DSP = api;
})(typeof self !== 'undefined' ? self : this);
