// Long recordings are indexed, not expanded into one PCM buffer per channel.
// Only short reads and a bounded record LRU hold decoded audio in memory.
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
const MAX_RANGE_SECONDS = 120;
// HLD-B stores 5-minute Ogg files; one decoded record of that length is allowed (reads still stay within MAX_RANGE_SECONDS,
// and the cache keeps its bound: a 5-minute 22.05 kHz record is about 13 MB, so the played and the compared channel still fit).
const MAX_OGG_RECORD_SECONDS = 900;
const DEFAULT_CACHE_BYTES = 32 * 1024 * 1024;
const AAC_FRAME = 1024, STAMP_STEP_S = 0.01;
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

// Records can overlap, even completely. AAC placement may also move a
// timestamp backwards. Monotone bounds let us skip whole prefixes/suffixes
// without assuming either starts or ends are sorted. Still test the actual
// lead and length in record order: decoding a predecessor may change them.
function rangeIndex(list) {
  const ends = new Float64Array(list.length), starts = new Float64Array(list.length);
  let end = -Infinity, start = Infinity;
  for (let i = 0; i < list.length; i++) {
    // JRC accepts up to a one-sample index discrepancy. Round outwards on
    // both sides of that comparison. Other codecs require an exact length.
    const r = list[i], j = list.length - 1 - i;
    ends[i] = end = Math.max(end, r.offset + r.samples + 2);
    starts[j] = start = Math.min(start, list[j].offset);
  }
  return (a, b) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ends[mid] <= a) lo = mid + 1; else hi = mid;
    }
    const first = lo;
    hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] >= b) hi = mid; else lo = mid + 1;
    }
    return [first, lo];
  };
}

function insertReceipt(list, current) {
  const compare = r => r.offset - current.offset || r.file.localeCompare(current.file);
  if (!list.length || compare(list[list.length - 1]) <= 0) { list.push(current); return; }
  // Stable upper bound, including duplicate paths.
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (compare(list[m]) <= 0) lo = m + 1; else hi = m;
  }
  list.splice(lo, 0, current);
}

function coverage(intervals, duration) {
  const iv = intervals.map(([a, b]) => [Math.max(0, a), Math.min(duration, b)])
    .filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  return sortedCoverage(iv, duration);
}
function sortedCoverage(iv, duration) {
  const gaps = [], overlaps = [];
  let end = 0;
  for (const [a, b] of iv) {
    if (a - end > 0.000001) gaps.push([end, a]);
    if (end - a > 0.000001) overlaps.push([a, Math.min(end, b)]);
    end = Math.max(end, b);
  }
  if (duration - end > 0.000001) gaps.push([end, duration]);
  return { gaps, overlaps };
}
async function digest(buffer) {
  if (root.VDRProject?.sha256) return root.VDRProject.sha256(buffer);
  if (!root.crypto?.subtle) throw coreError('stream.shaUnavailable');
  const hash = await root.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

// Use the same indexing and error path for synchronous callers and the page.
// Only the page supplies a yield point. Never expose a half-built timeline.
function createStore(options) { return buildStore(options).next().value; }
async function createStoreAsync(options) {
  const store = buildStore(options, root.VDRProject?.createYieldPoint?.());
  for (;;) {
    const next = store.next();
    if (next.done) return next.value;
    await next.value;
  }
}
function* buildStore({ audio, W0, W1, decodeAudio, decodeG726 = decodeAudio, onUpdate = () => {}, maxCacheBytes = DEFAULT_CACHE_BYTES,
  collectEnvelopes = true, cacheLongRecords = false, decoderLimit = 1 }, pause) {
  const duration = (W1 - W0) / 1000;
  if (!Number.isFinite(duration) || duration <= 0) throw coreError('stream.time');
  if (!Number.isSafeInteger(maxCacheBytes) || maxCacheBytes < 0) throw coreError('stream.cache');
  const channels = {}, records = {}, envOwners = {}, changedBins = {}, cache = new Map();
  const bounds = {}, disjoint = {};
  // A new export opens a new store. The shared FURUNO PCM cache never proves
  // that a source file (or its predecessor) was read during this operation.
  const verifiedBlocks = new Map();
  let alive = true, queue = Promise.resolve(), cacheBytes = 0, peakCacheBytes = 0, largest = 0;
  let decodedRecords = 0, cacheHits = 0, maxReadSeconds = 0, activeDecoders = 0, peakActiveDecoders = 0;
  let envelopeRequests = 0, envelopeDecodedRecords = 0, envelopeReusedRecords = 0;
  let envelopeCancelledRequests = 0, activeEnvelopeRequests = 0;
  const envRate = root.DSP.ENV_RATE, envLength = collectEnvelopes ? Math.ceil(duration * envRate) : 0;
  // Several microphones usually share a timestamp. Cache only the strings
  // used during this build, never the file handles or their contents.
  const stamps = new Map();
  function stamp(time) {
    let iso = stamps.get(time);
    if (iso === undefined) { iso = new Date(time).toISOString(); stamps.set(time, iso); }
    return iso;
  }
  for (const ch of Object.keys(audio).sort()) {
    const files = audio[ch].slice().sort((a, b) => a.start - b.start || a.path.localeCompare(b.path));
    if (!files.length) continue;
    const { rate, codec } = files[0];
    if (!Number.isInteger(rate) || rate <= 0 || !['aac', 'g726', 'vorbis', 'pcm', 'ogg', 'mp2', 'speex', 'mp3', 'g7221'].includes(codec)
        || files.some(f => f.rate !== rate || f.codec !== codec)) throw coreError('stream.mixedFormat', { channel: ch });
    if (files.some(f => !Number.isFinite(f.duration) || f.duration <= 0 || f.duration > (codec === 'ogg' || codec === 'mp2' || codec === 'speex' || codec === 'mp3' || codec === 'g7221' ? MAX_OGG_RECORD_SECONDS : MAX_RANGE_SECONDS)))
      throw coreError('stream.longRecord', { channel: ch });
    // An AAC decoder returns one frame of codec delay before the audio it decodes: decoded sample AAC_FRAME is the
    // audio at the record's stamp, and the first frame has no history. JRC's own converter drops that frame too, so
    // the record is placed one frame early and its first frame is never played on its own.
    const prime = codec === 'aac' ? AAC_FRAME : 0;
    // Resolve repeated AAC frames on the complete recording before selecting the
    // window. Otherwise the first timestamp of every clip resets the rounding
    // accumulated at earlier joins. Only intersecting records need decoding.
    const origin = files[0].start, windowStart = Math.round((W0 - origin) * rate / 1000);
    const windowSamples = Math.round(duration * rate), list = [], sources = [];
    let previousEnd = null;
    for (const f of files) {
      const wait = pause?.(); if (wait) yield wait;
      const samples = Math.round(f.duration * rate);
      const stamped = Math.round((f.start - origin) * rate / 1000) - prime;
      let offset = stamped, lead = 0;
      if (codec === 'aac' && previousEnd != null) {
        const overlap = previousEnd - offset, frames = Math.round(overlap / AAC_FRAME);
        if (frames >= 1 && frames <= 4 && Math.abs(overlap - frames * AAC_FRAME) <= Math.ceil(rate * STAMP_STEP_S)) {
          lead = frames * AAC_FRAME;
          offset = previousEnd - lead;
        }
      }
      previousEnd = offset + samples;
      const adjustment = offset - stamped;
      offset -= windowStart;
      if (offset + Math.max(prime, lead) >= windowSamples || offset + samples <= 0) continue;
      largest = Math.max(largest, samples * 2);
      const source = { file: f.path, bytes: f.size ?? f.file.size, start_utc: stamp(f.start),
        codec, sample_rate: rate, samples, duration_s: f.duration, sha256: f.sha256,
        verified: false, decoded: false };
      if (prime) { source.decoder_delay_samples = prime; source.placement_adjustment_samples = adjustment; }
      if (lead) source.lead_duplicate_samples = lead;
      if (codec === 'vorbis') source.furuno = { block_id: f.block.id, member: f.member, input: f.side === 0 ? 'left' : 'right' };
      else if (codec === 'pcm') source.furuno = { block_id: f.blockId, member: f.member };
      else if (codec === 'ogg') source.hldb = { md5: f.md5, name_time_utc: stamp(f.nameT) };
      else if (codec === 'mp2') source.mp2 = { name_time_utc: stamp(f.nameT), trailing_bytes: f.trailing, previous_file_frame: null };
      else if (codec === 'speex') source.speex = { name_time_utc: stamp(f.nameT), mode: f.mode, frame_bytes: f.frameBytes, previous_file_frames: null };
      else if (codec === 'mp3') source.vee = { ...f.vee, channel: f.channelId, stamp_utc: stamp(f.stamp), previous_period_frames: null };
      else if (codec === 'g7221') source.g7221 = { folder_time_utc: stamp(f.nameT), blocks: f.frames, blocks_not_g7221: f.erasedBlocks, frames_failing_checks: null };
      sources.push(source);
      list.push({ f, source, key: ch + ':' + list.length, offset, samples, status: 'pending',
        receipt: null, rank: list.length + 1, lead, prime, copied: [] });
    }
    if (!list.length) continue;
    records[ch] = list;
    bounds[ch] = rangeIndex(list);
    channels[ch] = { rate, codec, env: new Uint8Array(envLength),
      envKnown: new Uint8Array(envLength), tones: new Uint8Array(envLength), sources, decoder: [],
      qa: { gaps: [], overlaps: [], bad: [], indexedOnly: true, pending_records: list.length } };
    // Zero denotes an unclaimed bin. The largest possible owner is the
    // last one-based rank in this channel's selected window.
    const Owners = list.length <= 255 ? Uint8Array : list.length <= 65535 ? Uint16Array : Uint32Array;
    envOwners[ch] = new Owners(envLength);
    refreshQA(ch);
  }
  if (!Object.keys(channels).length) throw coreError('stream.noAudio');
  // Only independent records may be prepared concurrently. Keep one decoder
  // free for playback. AAC lead decisions and paired FURUNO blocks stay serial.
  const independent = Object.values(channels).every(c => ['g726', 'ogg', 'mp2', 'speex', 'mp3', 'g7221'].includes(c.codec));
  const aheadLimit = collectEnvelopes && independent && Number.isInteger(decoderLimit)
    ? Math.max(0, Math.min(3, decoderLimit - 1, Math.floor(DEFAULT_CACHE_BYTES / largest))) : 0;
  let waveTail = null, head = null;
  let activeWaveDecoders = 0, peakWaveDecoders = 0, peakRangeDecoders = 0;
  // The normal LRU still determines exactly which reads require fresh file
  // verification. For long records, retain evictions for up to two positions
  // per channel. Only the interactive store may opt into this extra memory.
  const longRecords = Object.values(channels).every(c => ['ogg', 'mp2', 'speex'].includes(c.codec));
  const replay = new Map();
  const maxReplayBytes = collectEnvelopes && cacheLongRecords && longRecords && largest >= 4 * 1024 * 1024 && largest <= maxCacheBytes
    ? Math.min(80 * 1024 * 1024, Math.max(0, 2 * Object.keys(channels).length - Math.floor(maxCacheBytes / largest)) * largest) : 0;
  let replayBytes = 0, peakReplayBytes = 0, replayHits = 0;
  function assertAlive() { if (!alive) throw coreError('stream.closed'); }
  function notify(ch) {
    const range = changedBins[ch];
    changedBins[ch] = null;
    if (alive) onUpdate(ch, channels[ch], range);
  }
  // Repeated lead samples come from the previous record, unless that record could not be used; then only the
  // AAC delay frame is skipped. A FURUNO block decoded without its predecessor lacks its first samples: r.gap,
  // a real gap, not silence.
  function leadUsed(ch, r) { return r.lead > 0 && records[ch][r.rank - 2]?.status !== 'bad'; }
  function leadOf(ch, r) { if (r.gap) return r.gap; return leadUsed(ch, r) ? r.lead : r.prime; }
  // The samples of a record that hold sound, on the time line of the channel: without its lead and, in an .itu file, without the
  // runs of blocks that are no sound (f.lost). Those stay a gap, zero-filled like any other.
  function pieces(r, lead) {
    const out = [], end = r.offset + r.samples;
    let at = r.offset + lead;
    for (const [x, y] of r.f.lost) { if (r.offset + x > at) out.push([at, r.offset + x]); at = Math.max(at, r.offset + y); }
    if (end > at) out.push([at, end]);
    return out;
  }
  function gapEdges(qa) {
    // Keep even sub-frame boundary padding in the receipt. UI warnings can
    // distinguish this from a dropout in the middle of a recording.
    const first = qa.gaps[0], tail = qa.gaps[qa.gaps.length - 1];
    qa.start_gap_s = first?.[0] === 0 ? first[1] : 0;
    qa.end_gap_s = tail?.[1] === duration ? duration - tail[0] : 0;
    qa.internal_gaps = qa.gaps.slice(qa.start_gap_s ? 1 : 0, qa.gaps.length - (qa.end_gap_s ? 1 : 0));
  }
  function refreshQA(ch) {
    const c = channels[ch], list = records[ch];
    const iv = [];
    let pending = 0, repeated = 0, missing = 0, ordered = true, separate = true;
    let start = 0, end = 0;
    for (const r of list) {
      if (r.status === 'pending') pending++;
      const usesLead = leadUsed(ch, r);
      if (usesLead) repeated++;
      if (r.gap) missing++;
      if (r.status === 'bad') continue;
      const lead = r.gap || (usesLead ? r.lead : r.prime);
      if (r.f.lost) {
        separate = false;
        for (const [x, y] of pieces(r, lead)) {
          const a = Math.max(0, x / c.rate), b = Math.min(duration, y / c.rate);
          if (b > a) { if (a < start) ordered = false; iv.push([a, b]); start = a; }
        }
        continue;
      }
      const a = Math.max(0, (r.offset + lead) / c.rate), b = Math.min(duration, (r.offset + r.samples) / c.rate);
      if (!(b > a)) continue;
      if (a < start) ordered = false;
      if (a < end) separate = false;
      iv.push([a, b]); start = a; end = b;
    }
    disjoint[ch] = separate && iv.length === list.length;
    if (!ordered) iv.sort((a, b) => a[0] - b[0]);
    const qa = sortedCoverage(iv, duration);
    gapEdges(qa);
    Object.assign(c.qa, qa, {
      indexedOnly: pending > 0, pending_records: pending, repeated_lead_records: repeated,
      ...(c.codec === 'vorbis' ? { undecodable_lead_records: missing } : {})
    });
  }
  // A shorter AAC decode or missing Vorbis lead changes at most two
  // adjacent gaps when all indexed intervals stay nonempty and disjoint.
  // Rejections, overlaps, and records which disappear at a window edge
  // still go through the complete sorted coverage calculation.
  function updateBoundary(ch, r, missingDelta) {
    if (!disjoint[ch]) return false;
    const { rate, qa } = channels[ch], list = records[ch];
    const prev = list[r.rank-2], next = list[r.rank];
    const left = prev ? (prev.offset + prev.samples) / rate : 0;
    const right = next ? (next.offset + leadOf(ch, next)) / rate : duration;
    const a = Math.max(0, (r.offset + leadOf(ch, r)) / rate);
    const b = Math.min(duration, (r.offset + r.samples) / rate);
    if (!(left <= a && a < b && b <= right)) return false;
    const gaps = qa.gaps.slice();
    let lo = 0, hi = gaps.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (gaps[mid][0] < left) lo = mid + 1; else hi = mid;
    }
    while (hi < gaps.length && gaps[hi][0] < right) hi++;
    const replacement = [];
    if (a - left > 0.000001) replacement.push([left, a]);
    if (right - b > 0.000001) replacement.push([b, right]);
    gaps.splice(lo, hi - lo, ...replacement);
    qa.gaps = gaps;
    gapEdges(qa);
    if (missingDelta) qa.undecodable_lead_records += missingDelta;
    return true;
  }
  function updateEnvelope(ch, r, decoded, readyEnvelope, readyTones) {
    // Export stores only need the PCM. A playback store keeps waveform bins
    // after PCM eviction, but must recalculate if a lead or boundary changed.
    if (!collectEnvelopes) return;
    const c = channels[ch], lead = leadOf(ch, r);
    if (r.envLead === lead && r.envSamples === decoded.length) return;
    const env = readyEnvelope ? new Uint8Array(readyEnvelope)
      : root.DSP.envelope(decoded.subarray(lead), c.rate);
    const tones = readyEnvelope && readyTones ? new Uint8Array(readyTones) : root.DSP.tones(decoded.subarray(lead), c.rate, env);
    r.envLead = lead; r.envSamples = decoded.length;
    // Seeks can decode records out of order. Index rank preserves the same
    // last-record-wins overlap rule even after an earlier record is re-decoded.
    // A bin of the page is a twentieth of a second of the recording; a level covers a whole number of samples (1103 at
    // 22.05 kHz) counted from the start of its file. Each bin takes the level at its place, so that the picture keeps
    // to the sound over a long file and a file whose length is no multiple of a bin leaves no unread bin at its end.
    const step = c.rate / envRate, hop = Math.round(step), from = r.offset + lead;
    const lo = Math.max(0, Math.round(from / step));
    // The last bin of the loaded range is read as well when only a part of it is inside.
    const to = r.offset + decoded.length, hi = !env.length ? lo : to >= Math.round(duration * c.rate) ? c.env.length : Math.min(c.env.length, Math.round(to / step));
    if (hi > lo) {
      // A lead can change during a re-decode that has no notification of
      // its own. Accumulate until the same update as the original full scan.
      const prior = changedBins[ch];
      changedBins[ch] = prior ? [Math.min(prior[0], lo), Math.max(prior[1], hi)] : [lo, hi];
    }
    for (let p = lo; p < hi; p++) if (r.rank >= envOwners[ch][p]) {
      const k = Math.max(0, Math.min(env.length - 1, Math.ceil((p * step - from) / hop - 0.5)));
      c.env[p] = env[k]; c.tones[p] = tones[k]; c.envKnown[p] = 1; envOwners[ch][p] = r.rank;
    }
  }
  function keep(key, pcm) {
    if (pcm.byteLength > maxCacheBytes) return;
    if (replay.has(key)) {
      replayBytes -= replay.get(key).byteLength;
      replay.delete(key);
    }
    while (cacheBytes + pcm.byteLength > maxCacheBytes && cache.size) {
      const oldest = cache.keys().next().value;
      const evicted = cache.get(oldest);
      cacheBytes -= evicted.byteLength; cache.delete(oldest);
      if (evicted.byteLength <= maxReplayBytes && maxReplayBytes) {
        while (replayBytes + evicted.byteLength > maxReplayBytes) {
          const first = replay.keys().next().value;
          replayBytes -= replay.get(first).byteLength;
          replay.delete(first);
        }
        replay.set(oldest, evicted); replayBytes += evicted.byteLength;
        peakReplayBytes = Math.max(peakReplayBytes, replayBytes);
      }
    }
    cache.set(key, pcm); cacheBytes += pcm.byteLength;
    peakCacheBytes = Math.max(peakCacheBytes, cacheBytes);
  }
  // Straight-through export visits every record in order. Rebuild the full
  // coverage only if decoding changed a boundary. Re-decoding after eviction
  // does not count the same record twice.
  async function decodedRecord(ch, r, pcm, boundaryChanged, wholeEnvelope, missingDelta = 0, wholeTones = null) {
    const c = channels[ch], first = r.status === 'pending';
    const lead = leadOf(ch, r);
    const binCount = Math.floor(r.samples / Math.round(c.rate / envRate));
    let env = !lead && wholeEnvelope?.byteLength === binCount ? wholeEnvelope : null, tones = env && wholeTones?.byteLength === binCount ? wholeTones : null;
    if (collectEnvelopes && !env && r.samples - lead > 524288 && root.VDRProject?.yieldTask &&
        (r.envLead !== lead || r.envSamples !== r.samples)) {
      env = await root.DSP.envelopeAsync(pcm.subarray(lead, r.samples), c.rate, root.VDRProject.yieldTask);
      tones = new Uint8Array(env.length);
      for (let k = 0, hop = Math.round(c.rate / envRate); k < env.length; k += 1200) {
        await root.VDRProject.yieldTask();
        tones.set(root.DSP.tones(pcm.subarray(lead + k * hop, r.samples), c.rate, env.subarray(k, k + 1200)), k);
      }
      assertAlive();
    }
    r.status = 'decoded'; decodedRecords++;
    r.source.verified = true;
    r.source.decoded = true;
    r.source.decoded_samples = r.samples - (r.gap || 0);
    if (first) insertReceipt(c.decoder, r.receipt);
    updateEnvelope(ch, r, pcm.subarray(0, r.samples), env, tones);
    if (boundaryChanged && !updateBoundary(ch, r, missingDelta)) refreshQA(ch);
    else if (first) {
      c.qa.pending_records--;
      c.qa.indexedOnly = c.qa.pending_records > 0;
    }
    if (first || boundaryChanged) { notify(ch); assertAlive(); }
    if (maxReplayBytes) r.primeHash = r.f.prev?.sha256;
    keep(r.key, pcm);
    return pcm;
  }
  // A window has one current record and a few uncommitted preparations.
  // Treat errors as values until the request reaches the record in order.
  function prepare(ch, r) {
    const job = {};
    job.ready = prepareRecord(ch, r, decodeAudio, job).catch(fatal => ({ fatal }));
    return job;
  }
  function promote(key) {
    const pcm = cache.get(key);
    cache.delete(key);
    cache.set(key, pcm);
    return pcm;
  }
  // Called only inside the range queue. Playback can finish the current
  // waveform turn itself when it needs its results or the LRU might evict.
  // The turn's failures belong to the scan, not to an unrelated seek.
  async function finishHead() {
    const turn = head;
    head = null;
    try {
      const result = await turn.job.ready;
      assertAlive();
      if ('fatal' in result) throw result.fatal;
      const pcm = await acceptRecord(turn.ch, turn.r, result, turn.badAt);
      if (pcm) envelopeDecodedRecords++;
      turn.kind = pcm ? 'decoded' : 'rejected';
      // The playhead touched these entries *after* the scan's reserved
      // position. No eviction is allowed to race that position (see decode).
      if (pcm && turn.touched) for (const key of turn.touched) promote(key);
    } catch (error) { turn.failure = error; }
  }
  async function decode(ch, r) {
    assertAlive();
    if (r.status === 'bad') return null;
    if (head && (head.r === r || replay.has(r.key) ||
        (cache.has(r.key) && cacheBytes + head.reserved > maxCacheBytes))) {
      await finishHead();
      assertAlive();
      if (r.status === 'bad') return null;
    }
    if (cache.has(r.key)) { cacheHits++; return promote(r.key); }
    if (replay.has(r.key) && r.f.sha256 === r.source.sha256 && r.f.prev?.sha256 === r.primeHash) {
      await verifiedFile(r.f);
      if (r.f.prev && channels[ch].codec !== 'ogg') await verifiedFile(r.f.prev);
      assertAlive();
      const pcm = replay.get(r.key);
      keep(r.key, pcm); replayHits++;
      return pcm;
    }
    if (channels[ch].codec === 'vorbis') return decodeVorbis(ch, r);
    // A cancelled scan's speculative reads are already obsolete even if the
    // current record is still waiting for storage. Never lend them to a seek.
    const job = head && r.status === 'pending' && !head.signal?.aborted && head.ahead.get(r);
    const result = job && !job.failedPlayback ? await job.ready : await prepareRecord(ch, r);
    assertAlive();
    if ('fatal' in result) {
      if (job) job.failedPlayback = true;
      throw result.fatal;
    }
    if (head && result.pcm && cacheBytes + head.reserved + result.pcm.byteLength > maxCacheBytes) {
      await finishHead();
      assertAlive();
    }
    return acceptRecord(ch, r, result);
  }
  async function verifiedFile(f) {
    let buffer;
    try { buffer = await f.file.arrayBuffer(); } catch (error) { throw I18N.lostFile(error, f.path); }
    assertAlive();
    const hash = await digest(buffer); assertAlive();
    if (!f.sha256 || hash.toLowerCase() !== f.sha256.toLowerCase())
      throw coreError('stream.hashMismatch', { path: f.path });
    return new Uint8Array(buffer);
  }
  // Keep file verification, decoder state and the result private to this job.
  // Mutations to QA, receipts, envelopes and the LRU happen only in acceptRecord.
  async function prepareRecord(ch, r, worker = decodeAudio, job = null) {
    const { codec, rate } = channels[ch], { f } = r, { path, prev } = f;
    const bytes = await verifiedFile(f);
    const envelope = collectEnvelopes && r.envSamples == null;
    if (codec === 'pcm') {
      if (bytes.length !== r.samples * 2) return { error: coreError('stream.indexMismatch') };
      // The verified ArrayBuffer is a private snapshot. Reads copy samples
      // out of the LRU, so it can serve directly as little-endian PCM.
      if (LITTLE_ENDIAN) return { pcm: new Int16Array(bytes.buffer) };
      const dv = new DataView(bytes.buffer), pcm = new Int16Array(r.samples);
      for (let i = 0; i < r.samples; i++) pcm[i] = dv.getInt16(2 * i, true);
      return { pcm };
    }
    // DM100: MP2 needs one prior synthesis frame. Speex replays the entire
    // previous file for its noise seeds and pulse phase, then primes its filters.
    let prime = null, primedBy = null;
    if (prev && (codec === 'mp2' || codec === 'speex')) {
      const pb = await verifiedFile(prev);
      prime = codec === 'speex' ? pb : new Uint8Array(pb.buffer, prev.lastFrame, prev.frameSize);
    }
    let rec;
    if (codec === 'aac' || codec === 'g726') {
      try {
        rec = root.VDR.readAudioRecord(bytes, ch);
        if (rec.rate !== rate || rec.codec !== codec || (codec === 'aac' && rec.start !== f.start)
            || Math.abs(rec.duration - f.duration) > 1 / rate) throw coreError('stream.indexMismatch');
      } catch (error) { return { error }; }
    }
    activeDecoders++; peakActiveDecoders = Math.max(peakActiveDecoders, activeDecoders);
    if (job) peakWaveDecoders = Math.max(peakWaveDecoders, ++activeWaveDecoders);
    else peakRangeDecoders = Math.max(peakRangeDecoders, activeDecoders - activeWaveDecoders);
    try {
      if (rec) {
        const part = { off: 0, payload: rec.payload.slice().buffer, samples: rec.samples, name: path };
        // AAC always drops at least the delay frame. Filter only the final trimmed samples.
        if (codec === 'aac') return { ...await root.VDRMedia.decodeAAC([part], rate, rec.samples, () => {}, false), declared: rec.samples };
        if (typeof decodeG726 !== 'function') throw coreError('stream.decoder');
        // Past this point a G.726 failure is fatal, never a bad-file warning.
        if (job) job.headerOK = true;
        const request = { ch, rate, codeSize: 3, total: rec.samples, parts: [part], envelope };
        return { ...await decodeG726(ch, request, () => {}), declared: rec.samples };
      }
      if (codec === 'ogg') {
        const pcm = await root.VDRHldb.decodeOgg(bytes.buffer, rate, path, !!worker);
        assertAlive();
        if (!worker) return { pcm };
        if (pcm.length !== r.samples) return { error: coreError('stream.indexMismatch') };
        return await worker(ch, { codec, pcm, rate, envelope });
      }
      // A .vee slice contains all channels. Extract this channel only, including
      // its reservoir/IMDCT priming frames from the verified predecessor.
      let input = bytes;
      if (codec === 'mp3') {
        if (prev) {
          const pb = await verifiedFile(prev);
          const pf = root.VDRVee.channelFrames(pb, prev.channelId, prev.path);
          const n = Math.min(root.VDRMp3.PRIME_FRAMES, pf.frames);
          prime = pf.bytes.subarray((pf.frames - n) * pf.frameSize);
          primedBy = { file: prev.path, frames: prime.length / f.frameSize };
        }
        const cf = root.VDRVee.channelFrames(bytes, f.channelId, path);
        if (cf.frames !== f.frames) throw coreError('stream.indexMismatch');
        input = cf.bytes;
      }
      let out;
      if (worker) {
        // Avoid copying a whole previous file for a single priming frame.
        if (prime && prime.byteLength !== prime.buffer.byteLength) prime = prime.slice();
        const size = input.byteLength, history = prime?.byteLength;
        try { out = await worker(ch, { codec, bytes: input, rate, path, prime, envelope, samples: r.samples }); }
        catch (error) {
          assertAlive();
          if (!error.workerFailure) throw error;
          // An external decoder may have transferred the inputs. Never
          // retry on detached data, or trust a new read without its hash.
          if (input.byteLength !== size || prime?.byteLength !== history) return prepareRecord(ch, r, null, job);
        }
      }
      if (!out) {
        const decoder = { mp2: root.VDRMp2, speex: root.VDRSpeex, mp3: root.VDRMp3, g7221: root.VDRItu }[codec];
        out = decoder.decode(input, path, prime);
      }
      if (codec === 'speex' && prev && out.primed) {
        const frames = Math.min(root.VDRSpeex.PRIME_FRAMES, prev.frames);
        primedBy = { file: prev.path, frames, state_replayed_frames: prev.frames - frames };
      }
      return { ...out, primedBy };
    } catch (error) {
      if (rec || error.i18nKey === 'core.stream.hashMismatch' || error.i18nKey === 'core.fileLost') throw error;
      // A failed worker start/transfer is not a damaged recording. Re-read
      // and verify detached input before trying the original local codec.
      assertAlive();
      if (worker && error.workerFailure) return prepareRecord(ch, r, null, job);
      return { error };
    } finally {
      if (job) activeWaveDecoders--;
      activeDecoders--;
    }
  }
  function acceptRecord(ch, r, result, badAt) {
    const c = channels[ch], { codec } = c, { path: file, prev } = r.f;
    const pcm = result.error ? null : result.pcm instanceof Int16Array ? result.pcm : new Int16Array(result.pcm);
    if (!pcm || (result.declared == null && pcm.length !== r.samples)) {
      r.status = 'bad'; r.source.verified = true;
      const issue = { file, start_utc: r.source.start_utc, reason: (result.error || coreError('stream.indexMismatch')).message };
      c.qa.bad.splice(badAt ?? c.qa.bad.length, 0, issue);
      refreshQA(ch); notify(ch); return null;
    }
    let changed = false;
    if (result.declared != null) {
      if (pcm.length > result.declared || pcm.length < result.declared - 1024) throw coreError('stream.decodedLength', { path: file });
      // decodeAAC pads to its allocation; coverage and envelopes use the actual count.
      const decoded = result.decoded?.[0], actual = decoded ? Math.min(pcm.length, decoded.samples) : pcm.length;
      changed = actual !== r.samples;
      r.samples = actual;
      r.receipt ||= { file, samples: actual, declared_samples: result.declared,
        offset: r.offset, decoder_samples: decoded?.decoder_samples ?? actual };
    } else {
      const { frames, primedBy } = result;
      const receipt = { file, ...(codec === 'pcm' ? { member: r.f.member } : {}),
        samples: r.samples, declared_samples: r.samples, offset: r.offset, decoder_samples: pcm.length };
      if (codec === 'mp2') {
        r.source.mp2.previous_file_frame = prev ? prev.path : null;
        Object.assign(receipt, { frames, previous_file_frame: r.source.mp2.previous_file_frame });
      } else if (codec === 'speex') {
        r.source.speex.previous_file_frames = primedBy;
        Object.assign(receipt, { frames, previous_file_frames: primedBy });
      } else if (codec === 'mp3') {
        r.source.vee.previous_period_frames = primedBy;
        Object.assign(receipt, { frames, channel: r.f.channelId, previous_period_frames: primedBy });
      } else if (codec === 'g7221') {
        r.source.g7221.frames_failing_checks = result.errors;
        Object.assign(receipt, { frames, blocks_not_g7221: result.erased, frames_failing_checks: result.errors });
      }
      r.receipt ||= receipt;
    }
    const whole = pcm.length === r.samples && (result.declared == null || result.declared === r.samples);
    return decodedRecord(ch, r, pcm, changed, whole ? result.env : null, 0, whole ? result.tones : null);
  }
  // FURUNO: one block holds both inputs of a pair; furuno.js re-hashes every block it reads (and the previous
  // block it borrows the last packet from) and returns PCM aligned to the record's own sample count.
  async function decodeVorbis(ch, r) {
    const c = channels[ch];
    let out;
    activeDecoders++; peakActiveDecoders = Math.max(peakActiveDecoders, activeDecoders);
    try { out = await root.VDRFuruno.decodeRecord(r.f, { digest, verifiedBlocks }); }
    catch (e) {
      if (e.i18nKey === 'core.stream.hashMismatch' || e.i18nKey === 'core.furuno.read') throw e;
      assertAlive();
      r.status = 'bad'; r.source.verified = verifiedBlocks.get(r.f.path)?.sha256 === r.f.sha256;
      c.qa.bad.push({ file: r.f.path, start_utc: r.source.start_utc, reason: e.message });
      refreshQA(ch); notify(ch); return null;
    } finally { activeDecoders--; }
    assertAlive();
    const pcm = out.pcm;
    if (pcm.length !== r.samples) throw coreError('stream.decodedLength', { path: r.f.path });
    const changed = (r.gap || 0) !== out.missing;
    const missingDelta = Number(!!out.missing) - Number(!!r.gap);
    r.gap = out.missing;
    Object.assign(r.source.furuno, { previous_block_packet: out.stitched, undecodable_lead_samples: out.missing });
    r.receipt ||= { file: r.f.path, member: r.f.member, side: r.f.side, samples: pcm.length - out.missing, declared_samples: r.samples,
      offset: r.offset, leading_gap_samples: out.missing, decoder_samples: out.decoderSamples, previous_block_packet: out.stitched };
    return decodedRecord(ch, r, pcm, changed, null, missingDelta);
  }
  function checkSignal(signal) {
    if (signal?.aborted) { const error = coreError('stream.cancelled'); error.name = 'AbortError'; throw error; }
  }
  async function read(ch, startSec, endSec, signal) {
    assertAlive();
    checkSignal(signal);
    const c = channels[ch]; if (!c) throw coreError('stream.channel', { channel: ch });
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec
        || endSec - startSec > MAX_RANGE_SECONDS + 1e-8) throw coreError('stream.range');
    const start = Math.max(0, Math.min(duration, startSec)), end = Math.max(0, Math.min(duration, endSec));
    const a = Math.round(start * c.rate), b = Math.round(end * c.rate);
    if (b <= a) throw coreError('media.emptyClip');
    maxReadSeconds = Math.max(maxReadSeconds, (b - a) / c.rate);
    const pcm = new Int16Array(b - a), intervals = [], receipts = [], sources = [], copies = [], unread = [];
    const [first, limit] = bounds[ch](a, b);
    for (let i = first; i < limit; i++) {
      const r = records[ch][i];
      if (r.offset + leadOf(ch, r) >= b || r.offset + r.samples <= a) continue;
      checkSignal(signal);
      const decoded = await decode(ch, r); assertAlive();
      // Even a seek cancelled inside the decoder has already touched the
      // serial LRU. Preserve its position without committing range coverage.
      if (head && decoded && cache.has(r.key)) {
        head.touched ||= new Set();
        head.touched.delete(r.key); head.touched.add(r.key);
      }
      checkSignal(signal);
      if (!decoded) { unread.push(r.f.path); continue; }
      const lead = leadOf(ch, r);
      let used = false;
      for (const [x, y] of r.f.lost ? pieces(r, lead) : [[r.offset + lead, r.offset + r.samples]]) {
        const from = Math.max(a, x), to = Math.min(b, y);
        if (to <= from) continue;
        pcm.set(decoded.subarray(from - r.offset, to - r.offset), from - a);
        copies.push([r, from, to]);
        intervals.push([(from - a) / c.rate, (to - a) / c.rate]);
        used = true;
      }
      if (used) { receipts.push(r.receipt); sources.push(r.source); }
    }
    // This range returns a snapshot of bad files. A prior same-channel
    // header can still add a warning even when playback finished first.
    if (head?.ch === ch && !head.job.headerOK) {
      await finishHead();
      assertAlive(); checkSignal(signal);
    }
    // A cancelled or failed read never returns its PCM. Commit the coverage
    // only after every source in this range has been processed successfully.
    for (const [r, from, to] of copies) {
      // Track actual copies, excluding padding and undecodable lead samples.
      // Merge repeat reads of a source, but keep overlaps between sources.
      const used = r.copied;
      let lo = from, hi = to;
      for (let i = used.length - 1; i >= 0; i--) {
        if (used[i][1] < lo || used[i][0] > hi) continue;
        lo = Math.min(lo, used[i][0]); hi = Math.max(hi, used[i][1]);
        used.splice(i, 1);
      }
      used.push([lo, hi]);
    }
    return { pcm, rate: c.rate, start: a / c.rate, end: b / c.rate,
      qa: { ...coverage(intervals, pcm.length / c.rate), bad: c.qa.bad.slice() }, decoder: receipts, sources, unread };
  }
  function exportCoverage(ch) {
    const c = channels[ch];
    if (!c) throw coreError('stream.channel', { channel: ch });
    const total = Math.round(duration * c.rate);
    const { gaps, overlaps } = coverage(records[ch].flatMap(r => r.copied), total);
    const zero = gaps.reduce((n, [a, b]) => n + b - a, 0);
    const seconds = ([a, b]) => [a / c.rate, b / c.rate];
    return { gaps: gaps.map(seconds), overlaps: overlaps.map(seconds),
      covered_samples: total - zero, zero_filled_samples: zero, verified_blocks: [...verifiedBlocks.values()] };
  }
  function enqueue(task) {
    const result = queue.then(task);
    queue = result.catch(() => {}); return result;
  }
  function readRange(ch, start, end, options = {}) {
    // Serializing entire ranges also bounds simultaneous native AAC decoders and
    // avoids allocating one queued range-sized buffer for every rapid seek.
    return enqueue(() => read(ch, start, end, options.signal));
  }
  // Start and commit one waveform turn through the same queue as playback.
  // Only waiting for the private worker result happens outside the queue.
  async function analyze(ch, r, scan, signal) {
    const turn = await enqueue(async () => {
      assertAlive(); checkSignal(signal);
      if (r.status === 'decoded') return { kind: 'reused' };
      if (r.status === 'bad') return { kind: 'rejected' };
      if (!scan) {
        const pcm = await decode(ch, r);
        if (pcm) envelopeDecodedRecords++;
        return { kind: pcm ? 'decoded' : 'rejected' };
      }
      const { ahead, visible } = scan;
      // Playback can consume a speculative failure before its scheduled
      // turn. Retry that read in order, just as the serial store would.
      if (ahead.get(r)?.failedPlayback) ahead.set(r, prepare(ch, r));
      while (ahead.size < aheadLimit && scan.next < visible.length) {
        const item = visible[scan.next++];
        if (item.r.status === 'pending') ahead.set(item.r, prepare(item.ch, item.r));
      }
      // G.726 headers tolerate a one-sample discrepancy with the index.
      const reserved = 2 * (r.samples + 2);
      return head = { ch, r, signal, ahead, reserved, job: ahead.get(r), badAt: channels[ch].qa.bad.length };
    });
    if (turn.job) {
      await turn.job.ready;
      await enqueue(() => { if (head === turn) return finishHead(); });
      if ('failure' in turn) throw turn.failure;
    }
    assertAlive(); checkSignal(signal);
    return turn.kind;
  }
  async function ensureEnvelopes(requestedChannels, startSec, endSec, options = {}) {
    assertAlive();
    const names = requestedChannels == null ? Object.keys(channels)
      : typeof requestedChannels === 'string' ? [requestedChannels] : requestedChannels;
    if (!collectEnvelopes || !Array.isArray(names) || names.some(ch => typeof ch !== 'string' || !channels[ch]))
      throw coreError('stream.waveChannel');
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec)
      throw coreError('stream.waveTime');
    const selected = [...new Set(names)], start = Math.max(0, Math.min(duration, startSec));
    const end = Math.max(0, Math.min(duration, endSec)), signal = options.signal;
    if (end <= start) throw coreError('stream.waveEmpty');
    const summary = { channels: selected, start, end, records: 0,
      decodedRecords: 0, reusedRecords: 0, rejectedRecords: 0 };
    const ahead = aheadLimit ? new Map() : null;
    let release, mine;
    envelopeRequests++; activeEnvelopeRequests++;
    try {
      checkSignal(signal);
      // Build only small metadata references, never a range-sized PCM buffer.
      // Time-major order lets all visible tracks acquire the first minute before
      // proceeding to later minutes. Original duration includes known AAC tails.
      const visible = [];
      for (const ch of selected) {
        const rate = channels[ch].rate, a = start * rate, b = end * rate;
        const [first, limit] = bounds[ch](a, b);
        for (let i = first; i < limit; i++) {
          const r = records[ch][i];
          if (r.offset + leadOf(ch, r) < b && r.offset + r.samples > a) visible.push({ ch, r });
        }
      }
      // A fully analysed view has no callbacks or asynchronous work:
      // only the counts are observable. Preserve the full time-major order
      // whenever any record can still need I/O, including cancellations.
      const pending = visible.some(item => item.r.status === 'pending');
      if (pending) {
        visible.sort((a, b) => a.r.f.start - b.r.f.start || a.ch.localeCompare(b.ch) || a.r.rank - b.r.rank);
      }
      summary.records = visible.length;
      let scan, lastYield = Date.now();
      if (aheadLimit && pending) {
        const previous = waveTail;
        waveTail = mine = new Promise(resolve => { release = resolve; });
        if (previous) await previous;
        scan = { visible, ahead, next: 0 };
      }
      for (const { ch, r } of visible) {
        assertAlive(); checkSignal(signal);
        let kind;
        if (r.status === 'decoded') kind = 'reused';
        else if (r.status === 'bad') kind = 'rejected';
        else {
          kind = await analyze(ch, r, scan, signal);
          if (!scan || Date.now() - lastYield >= 12) {
            if (root.VDRProject?.yieldTask) await root.VDRProject.yieldTask();
            else await new Promise(resolve => root.setTimeout(resolve, 0));
            lastYield = Date.now();
          }
        }
        ahead?.delete(r);
        if (kind === 'decoded') summary.decodedRecords++;
        else if (kind === 'reused') { summary.reusedRecords++; envelopeReusedRecords++; }
        else summary.rejectedRecords++;
      }
      assertAlive(); checkSignal(signal);
      return summary;
    } catch (e) {
      if (e.name === 'AbortError') envelopeCancelledRequests++;
      throw e; // In particular, SHA-256 mismatches must remain fatal.
    } finally {
      activeEnvelopeRequests--;
      if (release) {
        // Drain outstanding work before starting another lookahead window,
        // without holding up playback or publishing any discarded results.
        Promise.all([...ahead.values()].map(job => job.ready)).then(() => {
          if (waveTail === mine) waveTail = null;
          release();
        });
      }
    }
  }
  return { channels, duration, W0, W1, maxRangeSeconds: MAX_RANGE_SECONDS, readRange, ensureEnvelopes, exportCoverage,
    stats: () => ({ cacheBytes, peakCacheBytes, maxCacheBytes, decodedRecords, cacheHits,
      cacheRecords: cache.size, maxReadSeconds, activeDecoders, peakActiveDecoders,
      envelopeRequests, envelopeDecodedRecords, envelopeReusedRecords,
      envelopeCancelledRequests, activeEnvelopeRequests,
      ...(aheadLimit ? { decoderLimit: aheadLimit + 1, peakWaveDecoders, peakRangeDecoders } : {}),
      ...(maxReplayBytes ? { replayBytes, peakReplayBytes, maxReplayBytes, replayHits } : {}) }),
    destroy() {
      alive = false; cache.clear(); replay.clear(); verifiedBlocks.clear();
      cacheBytes = replayBytes = 0;
    }
  };
}

// A native <audio> plays short WAV chunks, while every consumer sees one stable
// global timeline. Seeks/channel changes invalidate stale asynchronous reads.
function createPlayer({ element, store, channel, status = () => {}, onUpdate = () => {}, chunkSeconds = 60, mix = (parts, options) => root.VDRListen.mix(parts, options) }) {
  if (!element || !store.channels[channel]) throw coreError('stream.playerChannel');
  if (!Number.isFinite(chunkSeconds) || chunkSeconds < 1 || chunkSeconds > MAX_RANGE_SECONDS) throw coreError('stream.bufferLength');
  const listeners = new Map(), nativeListeners = [];
  let currentChannel = channel, current = null, next = null, pending = null, generation = 0;
  let anchor = 0, desiredPlaying = false, loading = false, dead = false, error = null, nativeSeekReason = 'user';
  let preloadPromise = null, preloadToken = 0, preloadController = null, loadController = null;
  element.controls = false; element.preload = 'auto';
  const clamp = t => Math.max(0, Math.min(store.duration, Number.isFinite(+t) ? +t : 0));
  function emit(type, reason, repeat = false) {
    const event = { type, target: api, currentTarget: api };
    if (reason) event.reason = reason;
    if (repeat) event.repeat = true;
    for (const item of [...(listeners.get(type) || [])]) {
      if (item.once) api.removeEventListener(type, item.fn);
      // As with the browser's own events, an error in one listener is reported and stops neither the others nor the sound.
      try { item.fn.call(api, event); } catch (e) { queueMicrotask(() => { throw e; }); }
    }
    onUpdate(api);
  }
  function globalTime() {
    if (loading || !current) return anchor;
    if (current.end === store.duration && (element.ended || element.currentTime >= current.pcmDuration)) return store.duration;
    return clamp(current.start + (element.currentTime || 0));
  }
  function revoke(part) { if (part?.url) root.URL.revokeObjectURL(part.url); }
  function clearNext() {
    preloadToken++; preloadController?.abort(); preloadController = null;
    revoke(next); next = null; preloadPromise = null;
  }
  function fail(e) {
    if (dead) return;
    if (error === e && !desiredPlaying && !loading) return;
    anchor = globalTime(); error = e; desiredPlaying = false; loading = false;
    loadController?.abort(); clearNext(); element.pause(); revoke(current); current = null;
    status(typeof I18N.errorText === 'function' ? I18N.errorText(e) : e.message || String(e),
      e.i18nKey ? { key: e.i18nKey, params: e.i18nParams, paramKeys: e.i18nParamKeys } : null); emit('error'); emit('pause');
  }
  // Channels heard with the current one, the ear of each, and the enhancement (listen.js). Playback only.
  let extra = [], sides = {}, enhanced = false;
  const plain = ch => !enhanced && !extra.length && (sides[ch] || 'both') === 'both';
  async function makeMix(ch, start, signal) {
    const Listen = root.VDRListen, until = Math.min(store.duration, start + chunkSeconds);
    const from = name => enhanced ? Listen.warmStart(start, store.channels[name].rate) : start;
    // A slower channel can have no sample left in the last instant of the recording.
    const has = name => { const r = store.channels[name].rate; return Math.round(until * r) > Math.round(from(name) * r); };
    const names = [ch, ...extra.filter(has)], even = enhanced, ears = names.map(name => sides[name] || 'both');
    const tail = even ? Math.min(store.duration, until + Listen.TAIL_SECONDS) : until;
    // readRange() queues the reads, so one after another costs no more than all at once.
    const read = await Promise.all(names.map(name => store.readRange(name, from(name), tail, { signal })));
    if (dead || signal?.aborted) return null;
    const main = read[0], begin = Math.round(start * main.rate) / main.rate, end = Math.round(until * main.rate) / main.rate;
    const sound = await mix(read.map((r, i) => ({ pcm: r.pcm, rate: r.rate, side: ears[i], lead: start - r.start })), { seconds: end - begin, enhanced: even });
    if (dead || signal?.aborted) return null;
    return { start: begin, end, ...sound };
  }
  async function makeChunk(ch, start, signal) {
    const result = plain(ch) ? await store.readRange(ch, start, Math.min(store.duration, start + chunkSeconds), { signal }) : await makeMix(ch, start, signal);
    if (dead || signal?.aborted) return null;
    const wide = result.channels || 1;
    const blob = new root.Blob([root.DSP.wavHeader(result.pcm.length, result.rate, wide), result.pcm], { type: 'audio/wav' });
    // A shared timeline can end between two samples of the active channel.
    // Do not preload an empty sub-sample tail after its final playable sample.
    const end = Math.round(result.end * result.rate) === Math.round(store.duration * result.rate)
      ? store.duration : result.end;
    return { channel: ch, start: result.start, end, pcmDuration: result.pcm.length / wide / result.rate, url: root.URL.createObjectURL(blob) };
  }
  function preload() {
    if (dead || loading || !current || current.end >= store.duration || preloadPromise || next) return;
    const token = ++preloadToken, ch = currentChannel, start = current.end;
    preloadController = new root.AbortController();
    preloadPromise = makeChunk(ch, start, preloadController.signal).then(part => {
      if (dead || token !== preloadToken || ch !== currentChannel || !current || current.end !== start) { revoke(part); return; }
      next = part;
    }).catch(e => { if (!dead && token === preloadToken) {
      const message = typeof I18N.errorText === 'function' ? I18N.errorText(e) : e.message;
      const params = { ...(e.i18nParams || {}), message };
      const paramKeys = e.i18nKey ? { ...e.i18nParamKeys, message: e.i18nKey } : undefined;
      status(ui('stream.nextBuffer', params), { key: 'core.stream.nextBuffer', params, paramKeys });
    } })
      .finally(() => { if (token === preloadToken) preloadPromise = null; });
  }
  function waitMetadata(url, token, signal) {
    return new Promise((resolve, reject) => {
      const loaded = () => { cleanup(); resolve(token === generation && !dead); };
      const failed = () => { cleanup(); reject(coreError('stream.wavFailed')); };
      const canceled = () => { cleanup(); resolve(false); };
      const timer = root.setTimeout(() => { cleanup(); reject(coreError('stream.timeout')); }, 30000);
      const cleanup = () => {
        root.clearTimeout(timer); element.removeEventListener('loadedmetadata', loaded);
        element.removeEventListener('error', failed); signal.removeEventListener('abort', canceled);
      };
      element.addEventListener('loadedmetadata', loaded, { once: true });
      element.addEventListener('error', failed, { once: true });
      signal.addEventListener('abort', canceled, { once: true });
      element.src = url; element.load();
    });
  }
  async function prepareAt(time, force = false, reason = 'user') {
    if (dead) throw coreError('stream.playerClosed');
    const target = clamp(time), ch = currentChannel;
    if (!force && !loading && current?.channel === ch && target >= current.start && target < current.end) {
      anchor = target; nativeSeekReason = reason; element.currentTime = target - current.start; emit('timeupdate', 'jump'); emit('seeked', reason); return;
    }
    const token = ++generation; loadController?.abort(); loadController = new root.AbortController();
    const signal = loadController.signal;
    anchor = target; loading = true; error = null; nativeSeekReason = reason;
    element.pause(); emit('seeking', reason); emit('timeupdate', 'jump'); status(ui('stream.preparing'), { key: 'core.stream.preparing', params: {} });
    const rate = store.channels[ch].rate;
    const start = Math.round(target * rate) >= Math.round(store.duration * rate) ? Math.max(0, store.duration - chunkSeconds)
      : reason === 'buffer' ? target : Math.floor(target / chunkSeconds) * chunkSeconds;
    // With slow storage, the previous chunk may end before its preload
    // finishes. Join that read instead of aborting and starting it over.
    if (preloadPromise && current?.channel === ch && target >= current.end && target < current.end + chunkSeconds) {
      await preloadPromise;
      if (dead || token !== generation) return;
    }
    // A previous chunk can end on a sample-rounded boundary; reuse a preloaded
    // chunk by its actual start instead of re-rounding the native timeline.
    let part = null;
    if (next?.channel === ch && target >= next.start && target < next.end) { part = next; next = null; }
    clearNext();
    if (!part) part = await makeChunk(ch, start, signal);
    if (dead || token !== generation) { revoke(part); return; }
    const old = current; current = part;
    let accepted;
    try { accepted = await waitMetadata(part.url, token, signal); }
    finally { revoke(old); }
    if (!accepted) return;
    element.currentTime = Math.min(part.end - part.start, Math.max(0, target - part.start));
    loading = false; anchor = target; status('', null); emit('loadedmetadata'); emit('seeked', reason); emit('timeupdate');
    if (!desiredPlaying) return;
    // A jump to the end stops there, as playing up to it does.
    if (target >= store.duration) { desiredPlaying = false; emit('pause'); emit('ended'); return; }
    await element.play();
    if (desiredPlaying) preload();
  }
  function prepare(time = globalTime(), force = false, reason = 'user') {
    if (!arguments.length && loading && pending) return pending;
    const operation = prepareAt(time, force, reason), token = generation;
    pending = operation.catch(e => {
      if (e.name === 'AbortError' || token !== generation || dead) return;
      fail(e); throw e;
    });
    // The currentTime property setter cannot return a promise. Mark this as
    // handled while leaving the returned promise rejectable for explicit calls.
    pending.catch(() => {}); return pending;
  }
  function listen(type, fn) { element.addEventListener(type, fn); nativeListeners.push([type, fn]); }
  const api = {
    get currentTime() { return globalTime(); },
    set currentTime(t) { prepare(clamp(t)); },
    get duration() { return store.duration; },
    get paused() { return !desiredPlaying; },
    get ended() { return !desiredPlaying && globalTime() >= store.duration; },
    get seeking() { return loading; },
    get readyState() { return loading ? 0 : element.readyState; },
    get error() { return error; },
    get channel() { return currentChannel; },
    /** Where playing begins again after the end; the start when not given. @type {(() => number) | null} */
    again: null,
    get playbackRate() { return element.playbackRate; },
    set playbackRate(v) { element.playbackRate = v; emit('ratechange'); },
    get volume() { return element.volume; }, set volume(v) { element.volume = v; },
    get muted() { return element.muted; }, set muted(v) { element.muted = !!v; },
    async play() {
      if (dead) throw coreError('stream.playerClosed');
      if (globalTime() >= store.duration) await prepare(api.again?.() ?? 0);
      // Stopped just where one piece of sound ends: the browser would start that piece again.
      else if (!loading && current && globalTime() >= current.end) await prepare(current.end, true, 'buffer');
      if (!desiredPlaying) { desiredPlaying = true; emit('play'); }
      try {
        if (loading) await pending;
        else if (!current) await prepare(globalTime());
        if (desiredPlaying && !loading) await element.play();
        preload();
      } catch (e) {
        // A pause or a jump before the browser has started the sound ends this request; it is not a failure,
        // and what was asked for since then goes on.
        if (e.name === 'AbortError') return;
        fail(e); throw e;
      }
    },
    pause() {
      anchor = globalTime(); const changed = desiredPlaying; desiredPlaying = false; element.pause();
      if (changed) emit('pause');
    },
    async setChannel(ch) {
      if (!store.channels[ch]) throw coreError('stream.channel', { channel: ch });
      if (ch === currentChannel) return pending;
      // Going to a channel that is already heard keeps the same ones audible: the two change places.
      const t = globalTime(), at = extra.indexOf(ch);
      if (at >= 0) extra[at] = currentChannel;
      currentChannel = ch; clearNext();
      return prepare(t, true, 'channel');
    },
    get mix() { return { extra: [...extra], sides: { ...sides }, enhanced }; },
    /** Which channels are heard with the current one, the ear of each ('both', 'left', 'right') and the enhancement. */
    async setMix(next) {
      const wanted = [...new Set(next.extra ?? extra)].filter(ch => ch !== currentChannel);
      for (const ch of wanted) if (!store.channels[ch]) throw coreError('stream.channel', { channel: ch });
      const before = JSON.stringify([extra, sides, enhanced]), t = globalTime();
      extra = wanted; sides = { ...(next.sides ?? sides) }; enhanced = !!(next.enhanced ?? enhanced);
      if (JSON.stringify([extra, sides, enhanced]) === before) return pending;
      clearNext(); emit('mixchange');
      // Like the next piece of the same sound: the position stays and a line being typed is left open.
      return prepare(t, true, 'buffer');
    },
    prepare,
    addEventListener(type, fn, options = {}) {
      if (!listeners.has(type)) listeners.set(type, []);
      if (!listeners.get(type).some(item => item.fn === fn)) listeners.get(type).push({ fn, once: !!options.once });
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(item => item.fn !== fn));
    },
    destroy() {
      if (dead) return;
      anchor = globalTime(); dead = true; generation++; loadController?.abort(); desiredPlaying = false; loading = false;
      element.pause(); clearNext(); revoke(current); current = null;
      for (const [type, fn] of nativeListeners) element.removeEventListener(type, fn);
      element.removeAttribute('src'); element.load(); listeners.clear();
    }
  };
  listen('timeupdate', () => {
    if (dead || loading || !current) return;
    anchor = globalTime(); emit('timeupdate');
    if (desiredPlaying && current.end - anchor <= 12) preload();
  });
  // Every seek above has already emitted its own seeked. The native element
  // reports the same seek again when it finishes, which can be much later on
  // a busy machine, so mark it as a repeat rather than a new seek.
  listen('seeked', () => { if (!dead && !loading) emit('seeked', nativeSeekReason, true); });
  listen('playing', () => { if (!dead && !loading && desiredPlaying) emit('playing'); });
  listen('error', () => {
    if (dead || loading || !current) return; // Initial load errors are handled by waitMetadata.
    const code = element.error?.code;
    fail(coreError(code ? 'stream.interruptedCode' : 'stream.interrupted', { code }));
  });
  listen('ended', () => {
    if (dead || loading || !current) return;
    anchor = current.end;
    if (anchor >= store.duration) { desiredPlaying = false; emit('timeupdate'); emit('pause'); emit('ended'); return; }
    if (desiredPlaying) prepare(anchor, true, 'buffer');
  });
  return Object.assign(api, { ready: prepare(0) });
}
const api = { createStore, createStoreAsync, createPlayer, coverage, MAX_RANGE_SECONDS, DEFAULT_CACHE_BYTES };
root.VDRStream = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
