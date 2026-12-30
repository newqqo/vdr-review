// @ts-check
// 略過靜音與逐段播放：從目前位置起，下一段聲音在哪裡、播到哪裡為止。
// Skipping silence and playing stretch by stretch: where the next sound is and how far to play. next() is a pure
// function over the envelopes and create() drives the player with it. transcription() plans a compact WAV.
(function (/** @type {any} */ root) {
'use strict';
/** @typedef {{ env: ArrayLike<number>, known?: ArrayLike<number> | null }} Track */
/** @typedef {{ from: number, to: number, stop: boolean, first: number, last: number }} Stretch */
// What is skipped has to be silent for a voice far from the microphone as well, so this level is half that of the
// activity bands and of heard.js. Checked with published transcripts: every line on the microphone being played is kept.
const QUIET = 32, SPEECH = 64;
const REST = 2;                 // a silence shorter than this is played
const LEAD = 0.4, TAIL = 0.5;   // heard before and after the sound
const CLICK = 3;                // bins with sound; fewer are a click
const WORD = 0.2;               // seconds of speech in a stretch worth stopping after
const LONG = 20, CUT = 5;       // speech without a pause is parted after this long, at the quietest place of its last seconds
/** The pause that ends a stretch gets shorter the longer it has run: nobody keeps half a minute in mind. @param {number} s */
const pause = s => s < 3 ? 1.2 : s < 8 ? 0.8 : s < 14 ? 0.4 : 0.2;
/**
 * The next stretch from time t. Sound is known up to `until`; null when that does not settle it.
 * `parts` also ends a stretch at the pauses of speech, to stop there. first and last: the sound itself.
 * `from` is null when nothing is heard up to the end of the recording.
 * @param {{ tracks: Track[], rate: number, t: number, until: number, end: number, parts?: boolean }} at
 * @returns {Stretch | { from: null } | null}
 */
function next({ tracks, rate, t, until, end, parts = false }) {
  const start = Math.max(0, Math.floor(t * rate)), limit = Math.floor(Math.min(until, end) * rate), all = until >= end;
  const level = (/** @type {number} */ k) => { let v = 0; for (const { env } of tracks) if (env[k] > v) v = env[k]; return v; };
  let first = -1, last = -1, count = 0, begun = -1, loud = -1, spoken = 0;
  /** @param {number} to @param {boolean} stop @returns {Stretch} */
  const found = (to, stop) => {
    const lead = first / rate - LEAD;
    return { from: lead - t > 0.3 ? lead : t, to: Math.min(end, to), stop, first: Math.max(t, first / rate), last: Math.max(t, (last + 1) / rate) };
  };
  for (let k = start; k < limit; k++) {
    const v = level(k);
    if (v > QUIET) {
      if (first < 0) { first = k; count = 0; }
      last = k; count++;
    } else if (first >= 0 && (k - last) / rate >= REST) {
      if (count >= CLICK) return found((last + 1) / rate + TAIL, parts && spoken / rate >= WORD);
      first = last = begun = loud = -1; spoken = 0;
    }
    if (!parts) continue;
    if (v > SPEECH) { if (begun < 0) begun = k; loud = k; spoken++; }
    if (spoken / rate < WORD) continue;
    const run = (k + 1 - begun) / rate, rest = (k - loud) / rate;
    if (rest >= pause(run)) { last = loud; return found((loud + 1) / rate + Math.min(TAIL, rest / 2), true); }
    if (run >= LONG) {
      let at = k;
      for (let i = k; i > k - CUT * rate; i--) if (level(i) < level(at)) at = i;
      last = at;
      return found((at + 0.5) / rate, true);
    }
  }
  if (!all) return null;
  return first >= 0 && count >= CLICK ? found(end, false) : { from: null };
}
/**
 * Seconds of skip playback at 1×, up to the first gap in the selected envelopes or the requested end.
 * Unknown sound is never counted as silence. Treat the known interval as a recording of its own.
 * @param {{ tracks: Track[], rate: number, t: number, end: number }} at
 * @returns {{ until: number, seconds: number } | null}
 */
function estimate({ tracks, rate, t, end }) {
  if (!tracks.length || !(rate > 0 && t >= 0 && t < end)) return null;
  const start = Math.floor(t * rate);
  let limit = Math.ceil(end * rate);
  for (const { env, known } of tracks) {
    limit = Math.min(limit, env?.length ?? 0);
    if (known) {
      for (let k = start; k < limit; k++) if (!known[k]) { limit = k; break; }
    }
    if (limit <= start) return null;
  }
  const until = Math.min(end, limit / rate);
  let seconds = 0;
  while (t < until) {
    const span = next({ tracks, rate, t, until, end: until });
    if (!span || !('to' in span)) break;
    seconds += span.to - span.from;
    t = span.to;
  }
  return { until, seconds };
}
/**
 * Source samples to copy for transcription, exclusive ends. Keep one audible bin, a pair of faint bins, and any recorded
 * sound without a measured level (a file can be shorter than one bin). Confirmed gaps are
 * in seconds and in source order. Both margins and short pauses stop at a gap.
 * Only the sound within REST and two bins of a sample decides whether it is kept: a plan `from` one sample to another
 * agrees with the plan for the whole except that close to its two ends.
 * @param {Track & { rate: number, samples: number, gaps?: number[][], from?: number }} channel
 * @returns {[number, number][]}
 */
function transcription({ env, known, rate, samples, gaps = [], from = 0 }) {
  const hz = 20, margin = 0.75 * hz, rest = REST * hz;
  // VDRStream places the bins on the recording's clock. Rounding the step itself drifts at 22.05 kHz.
  const edge = (/** @type {number} */ k) => Math.round(k * rate / hz);
  /** @type {[number, number][]} */
  const out = [];
  /** One uninterrupted interval of recorded samples. @param {number} a @param {number} b */
  function covered(a, b) {
    if (b <= a) return;
    let first = -1, end = -1;
    function keep() {
      if (first < 0) return;
      // As in next(), play through the end if the closing pause is short.
      const to = b * hz < (end + rest) * rate ? b : edge(end + margin);
      out.push([Math.max(a, edge(first - margin)), to]);
    }
    const limit = Math.ceil(b * hz / rate);
    for (let k = Math.floor(a * hz / rate); k < limit; k++) {
      // Keep faint replies that rise above the background twice within 100 ms.
      // A single strong 50 ms bin still suffices. A lone faint fluctuation does not.
      if (k < env.length && (!known || known[k]) && env[k] <= QUIET) {
        const low = QUIET / 2;
        if (env[k] <= low || !(env[k - 2] > low || env[k - 1] > low || env[k + 1] > low || env[k + 2] > low)) continue;
      }
      if (edge(k) >= b || edge(k + 1) <= a) continue;
      if (first < 0 || k - end > rest) { keep(); first = k; }
      end = k + 1;
    }
    keep();
  }
  let at = from;
  for (const [a, b] of gaps) {
    covered(at, Math.min(samples, Math.round(a * rate)));
    at = Math.max(at, Math.round(b * rate));
  }
  covered(at, samples);
  return out;
}
/**
 * Drives the player: 'all' plays on, 'skip' jumps over silence, 'parts' also stops after each stretch of speech.
 * Playing on after such a stop goes to the next stretch, or back to the start of the same one while a line is typed.
 * @param {{ au: any, rate: number, end: number, tracks: () => Track[],
 *   analyse: (from: number, to: number, signal: AbortSignal) => Promise<any>, jump: (t: number) => void,
 *   busy: () => boolean, typing: () => boolean, over: () => void, changed?: () => void }} deps
 *   busy: one line is being played. over: nothing is heard from here to the end.
 */
function create({ au, rate, end, tracks, analyse, jump, busy, typing, over, changed = () => {} }) {
  let mode = 'all', timer = 0;
  /** @type {Stretch | null} the stretch being played or, stopped, the one just heard */
  let plan = null;
  /** @type {AbortController | null} */
  let search = null;
  /** @type {{ from: number, to: number } | null} the last jump over silence */
  let skipped = null;
  let own = NaN, settled = false;   // settled: nothing more to find from here
  const now = () => au.currentTime || 0;
  function halt() { clearTimeout(timer); search?.abort(); search = null; }
  /** Sound is analyzed without a break from t up to here. @param {number} t */
  function known(t) {
    const list = tracks();
    let k = Math.floor(t * rate);
    const limit = Math.min(Math.floor(end * rate), k + 60 * rate);
    while (k < limit && list.every(x => !x.known || x.known[k])) k++;
    return k / rate;
  }
  /** @param {number} t */
  function go(t) { own = t; jump(t); }
  /** Finds the stretch from t and plays it. @param {number} [t] */
  async function arrange(t = now()) {
    halt(); plan = null; settled = false;
    const mine = search = new AbortController(), { signal } = mine;
    let until = known(t), step = 30, failed = false;
    for (;;) {
      const got = next({ tracks: tracks(), rate, t, until, end, parts: mode === 'parts' });
      if (got) {
        if (!('to' in got)) { search = null; settled = true; if (now() < end - 0.5) { au.pause(); over(); } return; }
        // Found late, the sound may already be past it.
        if (now() > got.to) { t = now(); until = Math.max(until, known(t)); if (got.to < until) continue; }
        plan = got;
        if (got.from > now() + 0.2) { skipped = { from: now(), to: got.from }; go(got.from); }
        watch();
        // What follows is analyzed while this plays, so that going on takes no time.
        if (known(got.to) < Math.min(end, got.to + 30)) analyse(got.to, Math.min(end, got.to + 60), signal).catch(() => {});
        return;
      }
      // A file that cannot be read says nothing about the sound in it or after it: playback goes on and reports the file.
      if (failed) { search = null; settled = true; return; }
      const to = Math.min(end, Math.max(until, t) + step);
      try { await analyse(t, to, signal); } catch (e) { if (signal.aborted) return; failed = true; until = Math.max(until, known(t)); continue; }
      if (signal.aborted) return;
      until = Math.max(to, known(to)); step = Math.min(240, step * 2);
    }
  }
  // The browser reports the position about four times a second, too seldom at 8×, so the last stretch is timed.
  function watch() {
    clearTimeout(timer);
    if (mode === 'all' || au.paused || busy()) return;
    // One line or part was being played and was left, or its repeating switched off: on from here.
    if (!plan) { if (!search && !settled && !au.seeking) arrange(); return; }
    const left = (plan.to - now()) / (au.playbackRate || 1);
    if (left > 0.005) { if (left < 0.5) timer = setTimeout(watch, left * 1000); return; }
    if (mode === 'parts' && plan.stop) { au.pause(); changed(); } else arrange(plan.to);
  }
  function play() {
    if (mode === 'all' || busy()) return;
    const t = now();
    changed();
    if (!plan || t < plan.from - 0.05 || t > plan.to + 0.25) { arrange(t); return; }
    // Stopped by hand or gone back within the stretch: on to its end.
    if (t < plan.to - 0.25) { watch(); return; }
    if (mode === 'parts' && plan.stop && typing()) { go(plan.from); watch(); } else arrange(plan.to);
  }
  /**
   * The position was moved by someone else: the plan is dropped, unless it still covers the new place.
   * @param {any} [e]
   */
  function seeking(e) {
    if (mode === 'all' || e?.repeat || e?.reason === 'buffer') return;
    const t = now(), channel = e?.reason === 'channel';
    if (Math.abs(t - own) < 0.05) return;
    own = NaN; skipped = null;
    if (channel ? au.paused : plan && t >= plan.from - 0.05 && t < plan.to - 0.25) return;
    halt(); plan = null; settled = false;
  }
  /** @param {any} [e] */
  function seeked(e) {
    if (mode === 'all' || e?.repeat || e?.reason === 'buffer') return;
    seeking(e); own = NaN;
    if (au.paused || busy()) return;
    if (plan) watch(); else if (!search) arrange();
  }
  au.addEventListener('play', play);
  au.addEventListener('pause', halt);
  // The player reports the new time of a seek before the seek itself.
  au.addEventListener('timeupdate', () => { Promise.resolve().then(watch); });
  au.addEventListener('ratechange', watch);
  au.addEventListener('seeking', seeking);
  au.addEventListener('seeked', seeked);
  // The player goes back to its own time after this event, so a jump has to wait for that.
  au.addEventListener('mixchange', () => { Promise.resolve().then(() => seeked({ reason: 'channel' })); });
  return {
    get mode() { return mode; },
    /** @param {string} value */
    set(value) {
      mode = MODES.includes(value) ? value : 'all'; halt(); plan = skipped = null;
      if (mode !== 'all' && !au.paused && !busy()) arrange();
      changed();
    },
    /** Stopped after a stretch, with the next one a key away. */
    get stopped() { return mode === 'parts' && au.paused && !!plan?.stop && Math.abs(now() - plan.to) < 0.25; },
    /** The stretch at this time, for the times of a line typed for it. */
    at() { const t = now(); return mode !== 'all' && plan && t >= plan.from - 0.05 && t <= plan.to + 0.25 ? plan : null; },
    /** Just after a jump over silence, a line typed is still for what was heard before it. */
    before() { const t = now(); return mode === 'skip' && skipped && t >= skipped.to - 0.05 && t < skipped.to + LEAD + 0.6 ? skipped.from : null; },
  };
}
const MODES = ['all', 'skip', 'parts'];
const api = { next, estimate, transcription, create, QUIET, REST };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRStretch = api;
})(typeof self !== 'undefined' ? self : this);
