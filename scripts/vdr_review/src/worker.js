// Each job starts from the record and its explicitly verified priming data.
// No codec state from another file or channel may carry over.
function reply(id, result, transfer = []) {
  if (id != null) result.id = id;
  self.postMessage(result, transfer);
}
function decodeG726({ ch, codeSize, total, parts, id }) {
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
    if (++done % 4 === 0) reply(id, { type: 'prog', ch, done, n: parts.length });
  }
  return { pcm };
}
function decode(job) {
  const { codec, bytes, path, prime } = job;
  switch (codec) {
    case 'speex': return VDRSpeex.decode(bytes, path, prime);
    case 'mp2': return VDRMp2.decode(bytes, path, prime);
    case 'mp3': return VDRMp3.decode(bytes, path, prime);
    case 'g7221': return VDRItu.decode(bytes, path);
    case 'ogg': return { pcm: job.pcm instanceof Float32Array ? VDRHldb.oggPcm(job.pcm) : job.pcm };
    case 'mix': return VDRListen.mix(job.parts, job.options);
    default: return decodeG726(job);
  }
}
self.onmessage = ({ data: job }) => {
  // build.py groups the optional modules into static initializers. A
  // startup error must still fail this worker and allow the usual retry,
  // never mark a verified recording as damaged.
  // Standalone callers can supply the decoder globals directly.
  if (typeof workerCodecs !== 'undefined' && Object.hasOwn(workerCodecs, job.codec)) {
    workerCodecs[job.codec]();
    delete workerCodecs[job.codec];
  }
  if (job.locale && self.VDRI18n) {
    try { self.VDRI18n.setLocale(job.locale); } catch (_) { /* Keep the previous locale on invalid input. */ }
  }
  try {
    const result = decode(job), { pcm } = result;
    const env = job.envelope === false ? null : DSP.envelope(pcm, job.rate), tones = env && DSP.tones(pcm, job.rate, env);
    reply(job.id, { type: 'done', ch: job.ch, ...result, pcm: pcm.buffer, env: env && env.buffer, tones: tones && tones.buffer },
      env ? [pcm.buffer, env.buffer, tones.buffer] : [pcm.buffer]);
  } catch (e) {
    const { message, i18nKey, i18nParams, i18nParamKeys } = e;
    reply(job.id, { error: { message, i18nKey, i18nParams, i18nParamKeys } });
  }
};
