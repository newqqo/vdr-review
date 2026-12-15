// 背景解碼：把一個聲道在時段內的各分鐘檔解碼、依檔名時間放到正確位置（缺漏處補靜音），並計算音量包絡。
self.onmessage = (e) => {
  const { ch, rate, codeSize, total, parts } = e.data;
  if (e.data.locale && self.VDRI18n) {
    try { self.VDRI18n.setLocale(e.data.locale); } catch (_) { /* locale errors must not change decoding */ }
  }
  // MIT. A single record at offset zero already has its own transferable
  // PCM. Allocate a second buffer only for cropping, mixing or padding.
  const single = Array.isArray(parts) && parts.length === 1 && parts[0]?.off === 0 &&
    Number.isSafeInteger(total) && total >= 0 && total <= 0x7fffffff;
  let pcm = single ? null : new Int16Array(total);
  let done = 0;
  for (const p of parts) {
    const s = G726.decode(new Uint8Array(p.payload), codeSize);
    if (single && s.length === total) pcm = s;
    else {
      if (single) pcm = new Int16Array(total);
      const from = Math.max(0, -p.off), to = Math.min(s.length, total - p.off);
      if (to > from) pcm.set(s.subarray(from, to), p.off + from);
    }
    if (++done % 4 === 0) self.postMessage({ type: 'prog', ch, done, n: parts.length });
  }
  const env = DSP.envelope(pcm, rate);
  self.postMessage({ type: 'done', ch, pcm: pcm.buffer, env: env.buffer }, [pcm.buffer, env.buffer]);
};
