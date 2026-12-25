// @ts-check
// 聽打的起訖：剛聽到的那段話在哪裡、同一段打了幾句時怎麼分，以及一句要不要顯示標記。只有純函式，不碰畫面。
// Where the speech just heard starts and ends, how several lines typed for it share it, and which mark a line shows.
// Pure functions; editor.js applies them to the case.
(function (/** @type {any} */ root) {
'use strict';
/** @typedef {[number, number]} Range start and end in seconds */
/** @typedef {{ st: number, srt_source?: any, srt_source_ref?: any, origNo?: any, timing_review?: any, repetition_review?: any }} Mark */
const LEVEL = 64;        // envelope level that counts as sound, as for the activity bands
const PAUSE = 0.15;      // a silence longer than this parts two phrases
const SHORT = 0.2;       // a phrase shorter than this is a click
const TURN = 0.8;        // a silence this long starts a new turn: with nothing typed yet, the last one is what was heard
const BACK = 60;         // seconds of listening that a new line can still be about: a few sentences with long silences between them
const AHEAD = 15;        // a phrase still going on is followed at most this far
const NOTICED = 0.3;     // a phrase heard for less than this is not what is being typed
const LEAD = 0.1, TAIL = 0.15;
const SYLLABLE = 0.2, BREATH = 0.35; // seconds it takes to say a syllable, and any line at all
const FASTEST = 0.13;    // nobody says a syllable in less
const SLOWLY = 1.5;      // nor takes longer than this many times as long as usual
// What speaks against a place for a line, per second unless noted. Chosen on lines timed by ear in several recordings.
const LONGER = 0.4;      // times the logarithm of how much longer the sound is than the text; 1 for how much shorter
/** The longest pause inside a line: more when it parts two turns, and hardly ever longer than 1.5 s. @param {number} s */
const silence = s => 0.4 * Math.max(0, s - 0.3) + (s < TURN ? 0 : 0.4) + 2 * Math.max(0, s - 1.5);
const CUT = 0.7;         // each edge inside a phrase
const BETWEEN = 0.3;     // sound left out between two lines
// Sound passed over before the first line and left out after the last one, up to a limit. While the sound is playing
// the typing follows it, so that a line is about the latest.
const STOPPED = { before: 1.2, most: 1.1, after: 1.6, last: 2 }, LIVE = { before: 0.03, most: Infinity, after: 1.3, last: Infinity };
// Going back to hear something again, one starts just before it: the next speech, with little against leaving out the rest.
const AGAIN = { before: 1.2, most: 1.1, after: 0.1, last: 0.3 };
const REST = 0.5;        // less sound than this after the last line is no line of its own, unless it was only starting: 1 more for leaving it out
const TYPED = 0.5;       // the part of the sound that a line on another channel has
// A beep is one frequency held for HELD s that sounds for BEEPING s altogether, with its repeats within NEAR s of it.
const HELD = 0.15, BEEPING = 0.6, NEAR = 2, SAME = 3; // SAME: steps of DSP.tones
// A buzzer or a hum has no single frequency, but its loudness stays within EVEN levels (2 dB) for STEADY s. A voice never does.
const EVEN = 25, STEADY = 1, FULL = 255;
/**
 * The bins from first to end that are the beep or the buzzer of an alarm and not speech.
 * @param {ArrayLike<number> | null | undefined} tones DSP.tones @param {ArrayLike<number>} env @param {number} rate
 * @param {number} first @param {number} end
 */
function beeps(tones, env, rate, first, end) {
  const out = new Set();
  if (!tones) return out;
  const reach = Math.ceil(NEAR * rate), last = Math.min(tones.length, end + reach), runs = [];
  for (let k = Math.max(0, first - reach) + 1, a = k - 1; k <= last; k++) {
    if (k < last && tones[k] && tones[a] && Math.abs(tones[k] - tones[a]) <= SAME) continue;
    if (tones[a] && k - a >= HELD * rate) runs.push([a, k]);
    a = k;
  }
  const found = runs.filter(([a, b]) => {
    let sum = 0;
    for (const [c, d] of runs) if (Math.abs(tones[a] - tones[c]) <= SAME && d > a - reach && c < b + reach) sum += d - c;
    return sum >= BEEPING * rate;
  });
  for (let k = Math.max(0, first - reach); k < last; k++) {
    // At the top of the scale the loudness is not known any more.
    let low = FULL, high = 0, n = k;
    for (; n < last && env[n] > LEVEL && env[n] < FULL; n++) {
      const l = Math.min(low, env[n]), h = Math.max(high, env[n]);
      if (h - l > EVEN) break;
      low = l; high = h;
    }
    if (n - k >= STEADY * rate) { found.push([k, n]); k = n - 1; }
  }
  for (const [a, b] of found) {
    // Its first and last instant are less than a whole bin of it.
    let from = a, to = b;
    for (let n = 0; n < 2 && from > 0 && env[from - 1] < env[from]; n++) from--;
    for (let n = 0; n < 2 && to < env.length && env[to] < env[to - 1]; n++) to++;
    for (let k = Math.max(from, first); k < Math.min(to, end); k++) out.add(k);
  }
  return out;
}
/**
 * The sound between two times, parted at every pause and at every bin that has not been read. With tones, beeps are
 * no sound.
 * @param {ArrayLike<number> | null | undefined} env @param {ArrayLike<number> | null | undefined} known
 * @param {number} rate bins per second @param {number} from @param {number} to @param {number} [level]
 * @param {ArrayLike<number> | null} [tones] @returns {Range[]}
 */
function phrases(env, known, rate, from, to, level = LEVEL, tones) {
  /** @type {Range[]} */
  const out = [];
  if (!env || !(to > from)) return out;
  const first = Math.max(0, Math.floor(from * rate)), end = Math.min(env.length, Math.ceil(to * rate)), beep = beeps(tones, env, rate, first, end);
  let start = -1, last = -1;
  for (let k = first; k <= end; k++) {
    const read = k < end && (!known || !!known[k]);
    if (read && env[k] > level && !beep.has(k)) { if (start < 0) start = k; last = k; }
    else if (start >= 0 && (!read || (k - last) / rate > PAUSE)) {
      if ((last + 1 - start) / rate >= SHORT) out.push([Math.max(from, start / rate), Math.min(to, (last + 1) / rate)]);
      start = -1;
    }
  }
  return out;
}
/** What is left of the phrases outside the ranges. @param {Range[]} list @param {Range[] | number[][]} taken @returns {Range[]} */
function without(list, taken) {
  if (!taken.length) return list;
  let left = list.map(([s, e]) => /** @type {Range} */ ([s, e]));
  // Of thousands of lines nearly all lie elsewhere.
  for (const [a, b] of taken) if (!left.every(([s, e]) => b <= s || a >= e)) left = left.flatMap(([s, e]) => b <= s || a >= e ? [/** @type {Range} */ ([s, e])]
    : /** @type {Range[]} */ ([[s, a], [b, e]]).filter(([x, y]) => y - x >= NOTICED));
  return left;
}
/**
 * What nobody has typed yet of the phrases, given the times of the lines. What a line leaves over of its own phrase is no
 * speech of someone else when it is too short to say anything in: subtitles and times set by hand often end a little before
 * or after the sound. Half of a short phrase is still that phrase: a line beside it may run a little into it. And someone may
 * only have been starting when the listening stopped, at t.
 * @param {Range[]} list @param {Range[] | number[][]} lines @param {number} [t] @returns {Range[]}
 */
function untyped(list, lines, t = Infinity) {
  return list.flatMap(p => without([p], lines).filter(([s, e]) => e - s >= Math.min((p[1] - p[0]) / 2, SCRAP) || e >= t - 0.05));
}
/**
 * The phrases a line typed at time t can be about: heard since `from`, however long the silence since. While the sound
 * is playing, a phrase still going on counts to its end; stopped, only what was heard counts.
 * @param {{ env: ArrayLike<number> | null | undefined, known?: ArrayLike<number> | null, tones?: ArrayLike<number> | null, rate: number, from: number, t: number, playing?: boolean, back?: number, level?: number }} at
 * @returns {Range[]}
 */
function heard({ env, known, tones, rate, from, t, playing = false, back = BACK, level }) {
  const start = Math.max(0, from, t - back);
  // A short word that ended before t was heard as a whole.
  return phrases(env, known, rate, start, playing ? t + AHEAD : t, level, tones)
    .filter(([s, e]) => t - s >= Math.min(NOTICED, t - start) || e <= t - 1 / rate);
}
/** What nobody said: a note in brackets, and the name of the speaker that a text begins with, up to its colon. */
const UNSAID = /（[^（）]*）|\([^()]*\)|\[[^[\]]*\]|【[^【】]*】|^\s*[^\d：:，。,、.!?！？]{1,20}[：:]/gu;
/**
 * About how long a text takes to say, in syllables: one for a digit and for each Chinese, Japanese or Korean character,
 * one for three letters of any other script. A text that is nothing but a note counts whole. @param {string} text
 */
function spoken(text) {
  const said = text.replace(UNSAID, '');
  let n = 0;
  for (const c of /[\p{L}\d]/u.test(said) ? said : text) n += /[\d\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c) ? 1 : /\p{L}/u.test(c) ? 1 / 3 : 0;
  return Math.max(1, n);
}
const lasting = (/** @type {number} */ size) => BREATH + SYLLABLE * size;
const SCRAP = lasting(2); // what a line leaves over of its phrase, shorter than two syllables take, is still that line
/**
 * Whether there are more phrases than lines and more sound than their texts take, however slowly spoken: then nobody has
 * typed some of the words yet. @param {Range[]} list @param {number[]} sizes
 */
function spare(list, sizes) {
  let left = 0;
  for (const [s, e] of list) left += e - s;
  for (const n of sizes) left -= SLOWLY * lasting(n);
  return list.length > sizes.length && left > 0;
}
// A little room before and after a phrase, never past the middle of the pause to the next one.
const opens = (/** @type {number} */ s, before = -Infinity) => Math.max(0, s - LEAD, (before + s) / 2), closes = (/** @type {number} */ e, after = Infinity) => Math.min(e + TAIL, (e + after) / 2);
/** The last turn, or the next one ahead, for a line of which nothing is typed yet. @param {Range[] | number[][]} list @param {boolean} [ahead] @returns {Range} */
function turn(list, ahead) {
  let k = ahead ? 0 : list.length - 1, n = ahead ? 0 : k;
  while (ahead ? n + 1 < list.length && list[n + 1][0] - list[n][1] < TURN : k && list[k][0] - list[k - 1][1] < TURN) ahead ? n++ : k--;
  return [opens(list[k][0], list[k - 1]?.[1]), closes(list[n][1], list[n + 1]?.[0])];
}
/**
 * The phrases given to the lines typed for them, in that order; sizes says how much each line has to say (spoken), 0
 * for a line of which nothing is known. Each line gets the sound that takes about as long as its text, from pause to
 * pause where there are any: people who answer at once leave none. Sound that nobody typed is left out, and of two
 * places that fit the later one is taken only while the sound is playing, when the typing follows it.
 * @param {Range[] | number[][]} list @param {number[]} sizes
 * @param {{ playing?: boolean, ahead?: boolean, cut?: boolean, others?: number[][] }} [more] ahead: the sound is still to
 * come, heard once before; cut: it was stopped in the middle of the last phrase; others: the times of lines on the other
 * channels heard
 * @returns {Range[]}
 */
function share(list, sizes, { playing = false, ahead = false, cut = false, others = [] } = {}) {
  const lines = sizes.length;
  if (!list.length || !lines) return [];
  if (lines === 1 && !sizes[0]) return [turn(list, ahead)];
  /** @typedef {{ t: number, k: number, x: number, open: boolean, close: boolean, cut: boolean }} Edge t in phrase k, x seconds of sound before it */
  /** @typedef {{ cost: number, from: Edge, to: Edge, before: Place | null }} Place */
  const typed = (/** @type {number} */ a, /** @type {number} */ b) => others.reduce((n, [s, e]) => n + Math.max(0, Math.min(b, e) - Math.max(a, s)), 0);
  let sound = 0;
  for (const [s, e] of list) sound += e - s;
  const step = Math.min(Math.max(0.1, sound / 150), sound / lines / 5), edges = /** @type {Edge[]} */ ([]);
  sound = 0;
  for (const [k, [s, e]] of list.entries()) {
    const x = (/** @type {number} */ t) => sound + Math.max(0, t - s - typed(s, t));
    edges.push({ t: s, k, x: sound, open: true, close: false, cut: false });
    for (let t = s + 3 * step; t < e - 3 * step; t += step) edges.push({ t, k, x: x(t), open: true, close: true, cut: true });
    edges.push({ t: e, k, x: sound = x(e), open: false, close: true, cut: false });
  }
  // More sound than the texts take: spoken slowly.
  const takes = sizes.map(lasting), pace = Math.max(1, Math.min(SLOWLY, sound / takes.reduce((a, b) => a + b, 0)));
  const left = ahead ? AGAIN : playing ? LIVE : STOPPED;
  // Line by line, the cheapest way to have it end at each edge.
  let ends = /** @type {(Place | null)[]} */ ([]);
  for (const [i, long] of takes.entries()) {
    const starts = edges.map(a => {
      if (!a.open) return null;
      if (!i) return { cost: (a.cut ? CUT : 0) + Math.min(left.most, left.before * a.x), before: null };
      let best = /** @type {{ cost: number, before: Place | null } | null} */ (null);
      for (const p of ends) {
        if (!p || p.to.t > a.t) continue;
        const cost = p.cost + BETWEEN * (a.x - p.to.x) + (a.cut && p.to !== a ? CUT : 0);
        if (!best || cost < best.cost) best = { cost, before: p };
      }
      return best;
    });
    ends = edges.map((b, n) => {
      let best = /** @type {Place | null} */ (null), gap = 0;
      for (let m = n - 1; b.close && m >= 0; m--) {
        const a = edges[m], start = starts[m], lasts = b.t - a.t;
        if (a.k < edges[m + 1].k) gap = Math.max(gap, edges[m + 1].t - a.t);
        if (!start || lasts < 2 * step) continue;
        const off = Math.log((lasts + 0.2) / (long * pace + 0.2));
        const cost = start.cost + (off > 0 ? LONGER * off : -off) + 2 * Math.max(0, Math.log(FASTEST * sizes[i] / lasts)) + silence(gap) + (b.cut ? CUT : 0) + TYPED * typed(a.t, b.t) / lasts;
        if (!best || cost < best.cost) best = { cost, from: a, to: b, before: start.before };
      }
      return best;
    });
  }
  const total = (/** @type {Place} */ p) => {
    const rest = sound - p.to.x, next = cut && !p.to.cut && p.to.k === list.length - 2; // someone else starting to speak
    return p.cost + Math.min(left.last, left.after * rest) + (rest > 0.01 && rest < REST && !next ? 1 : 0);
  };
  let last = /** @type {Place | null} */ (null);
  for (const p of ends) if (p && (!last || total(p) < total(last))) last = p;
  const out = /** @type {Range[]} */ ([]);
  for (let p = last; p; p = p.before)
    out.unshift([p.from.cut ? p.from.t : opens(p.from.t, list[p.from.k - 1]?.[1]), p.to.cut ? p.to.t : closes(p.to.t, list[p.to.k + 1]?.[0])]);
  return out;
}
/** A line from an imported subtitle that nobody has edited or confirmed yet. A case file names the subtitle by a number. @param {Mark} c */
const draft = c => c.st === 0 && (!!c.srt_source || c.srt_source_ref != null || c.origNo != null);
/** The mark a line shows: 'new' (not listened yet), 'unclear' (set by hand), or '' for none. @param {Mark} c */
const mark = c => c.st >= 2 ? 'unclear' : draft(c) ? 'new' : '';
/** A line that still asks something of the reviewer. @param {Mark} c */
const open = c => draft(c) || !!c.timing_review || !!c.repetition_review;
const api = { phrases, beeps, without, untyped, heard, spoken, spare, share, closes, draft, mark, open, TURN, AHEAD };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRHeard = api;
})(typeof self !== 'undefined' ? self : this);
