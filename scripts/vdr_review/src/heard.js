// @ts-check
// 聽打的起訖：剛聽到的那段話在哪裡、同一段打了幾句時怎麼分，以及一句要不要顯示標記。只有純函式，不碰畫面。
// Where the speech just heard starts and ends, how several lines typed for it share it, and which mark a line shows.
// Pure functions; editor.js applies them to the case.
(function (/** @type {any} */ root) {
'use strict';
/** @typedef {[number, number]} Range start and end in seconds */
/** @typedef {{ st: number, srt_source?: any, origNo?: any, timing_review?: any, repetition_review?: any }} Mark */
const LEVEL = 64;        // envelope level that counts as sound, as for the activity bands
const PAUSE = 0.15;      // a silence longer than this parts two phrases
const SHORT = 0.2;       // a phrase shorter than this is a click
const TURN = 0.8;        // a silence this long starts a new turn: with nothing typed yet, the last one is what was heard
const BACK = 30;         // seconds of listening that a new line can still be about
const AHEAD = 15;        // a phrase still going on is followed at most this far
const NOTICED = 0.3;     // a phrase heard for less than this is not what is being typed
const LEAD = 0.1, TAIL = 0.15;
const SYLLABLE = 0.2, BREATH = 0.35; // seconds it takes to say a syllable, and any line at all
const FASTEST = 0.13;    // nobody says a syllable in less
// What speaks against a place for a line, per second unless noted. Chosen on lines timed by ear in several recordings.
const LONGER = 0.4;      // times the logarithm of how much longer the sound is than the text; 1 for how much shorter
/** The longest pause inside a line: more when it parts two turns, and hardly ever longer than 1.5 s. @param {number} s */
const silence = s => 0.4 * Math.max(0, s - 0.3) + (s < TURN ? 0 : 0.4) + 2 * Math.max(0, s - 1.5);
const CUT = 0.7;         // each edge inside a phrase
const BETWEEN = 0.3;     // sound left out between two lines
// Sound passed over before the first line and left out after the last one, up to a limit. While the sound is playing
// the typing follows it, so that a line is about the latest.
const STOPPED = { before: 1.2, most: 1.1, after: 1.6, last: 2 }, LIVE = { before: 0.03, most: Infinity, after: 1.3, last: Infinity };
const TYPED = 0.5;       // the part of the sound that a line on another channel has
/**
 * The sound between two times, parted at every pause and at every bin that has not been read.
 * @param {ArrayLike<number> | null | undefined} env @param {ArrayLike<number> | null | undefined} known
 * @param {number} rate bins per second @param {number} from @param {number} to @param {number} [level] @returns {Range[]}
 */
function phrases(env, known, rate, from, to, level = LEVEL) {
  /** @type {Range[]} */
  const out = [];
  if (!env || !(to > from)) return out;
  const first = Math.max(0, Math.floor(from * rate)), end = Math.min(env.length, Math.ceil(to * rate));
  let start = -1, last = -1;
  for (let k = first; k <= end; k++) {
    const read = k < end && (!known || !!known[k]);
    if (read && env[k] > level) { if (start < 0) start = k; last = k; }
    else if (start >= 0 && (!read || (k - last) / rate > PAUSE)) {
      if ((last + 1 - start) / rate >= SHORT) out.push([Math.max(from, start / rate), Math.min(to, (last + 1) / rate)]);
      start = -1;
    }
  }
  return out;
}
/** What is left of the phrases outside the ranges. @param {Range[]} list @param {Range[] | number[][]} taken @returns {Range[]} */
function without(list, taken) {
  let left = list;
  for (const [a, b] of taken) left = left.flatMap(([s, e]) => b <= s || a >= e ? [/** @type {Range} */ ([s, e])]
    : /** @type {Range[]} */ ([[s, a], [b, e]]).filter(([x, y]) => y - x >= NOTICED));
  return left;
}
/**
 * The phrases a line typed at time t can be about: heard since `from`, however long the silence since. While the sound
 * is playing, a phrase still going on counts to its end; stopped, only what was heard counts.
 * @param {{ env: ArrayLike<number> | null | undefined, known?: ArrayLike<number> | null, rate: number, from: number, t: number, playing?: boolean, back?: number, level?: number }} at
 * @returns {Range[]}
 */
function heard({ env, known, rate, from, t, playing = false, back = BACK, level }) {
  const start = Math.max(0, from, t - back);
  return phrases(env, known, rate, start, playing ? t + AHEAD : t, level).filter(([s]) => t - s >= Math.min(NOTICED, t - start));
}
/**
 * About how long a text takes to say, in syllables: one for a digit and for each Chinese, Japanese or Korean character,
 * one for three letters of any other script. @param {string} text
 */
function spoken(text) {
  let n = 0;
  for (const c of text) n += /[\d\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c) ? 1 : /\p{L}/u.test(c) ? 1 / 3 : 0;
  return Math.max(1, n);
}
// A little room before and after a phrase, never past the middle of the pause to the next one.
const opens = (/** @type {number} */ s, before = -Infinity) => Math.max(0, s - LEAD, (before + s) / 2), closes = (/** @type {number} */ e, after = Infinity) => Math.min(e + TAIL, (e + after) / 2);
/** The last turn, for a line of which nothing is typed yet. @param {Range[] | number[][]} list @returns {Range} */
function newest(list) {
  let k = list.length - 1;
  while (k && list[k][0] - list[k - 1][1] < TURN) k--;
  return [opens(list[k][0], list[k - 1]?.[1]), closes(list[list.length - 1][1])];
}
/**
 * The phrases given to the lines typed for them, in that order; sizes says how much each line has to say (spoken), 0
 * for a line of which nothing is known. Each line gets the sound that takes about as long as its text, from pause to
 * pause where there are any: people who answer at once leave none. Sound that nobody typed is left out, and of two
 * places that fit the later one is taken only while the sound is playing, when the typing follows it.
 * @param {Range[] | number[][]} list @param {number[]} sizes
 * @param {{ playing?: boolean, others?: number[][] }} [more] others: the times of lines on the other channels heard
 * @returns {Range[]}
 */
function share(list, sizes, { playing = false, others = [] } = {}) {
  const lines = sizes.length;
  if (!list.length || !lines) return [];
  if (lines === 1 && !sizes[0]) return [newest(list)];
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
  // More sound than the texts take: spoken slowly, up to half as slowly again.
  const takes = sizes.map(n => BREATH + SYLLABLE * n), pace = Math.max(1, Math.min(1.5, sound / takes.reduce((a, b) => a + b, 0)));
  const left = playing ? LIVE : STOPPED;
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
  const total = (/** @type {Place} */ p) => p.cost + Math.min(left.last, left.after * (sound - p.to.x));
  let last = /** @type {Place | null} */ (null);
  for (const p of ends) if (p && (!last || total(p) < total(last))) last = p;
  const out = /** @type {Range[]} */ ([]);
  for (let p = last; p; p = p.before)
    out.unshift([p.from.cut ? p.from.t : opens(p.from.t, list[p.from.k - 1]?.[1]), p.to.cut ? p.to.t : closes(p.to.t, list[p.to.k + 1]?.[0])]);
  return out;
}
/** A line from an imported subtitle that nobody has edited or confirmed yet. @param {Mark} c */
const draft = c => c.st === 0 && (!!c.srt_source || c.origNo != null);
/** The mark a line shows: 'new' (not listened yet), 'unclear' (set by hand), or '' for none. @param {Mark} c */
const mark = c => c.st >= 2 ? 'unclear' : draft(c) ? 'new' : '';
/** A line that still asks something of the reviewer. @param {Mark} c */
const open = c => draft(c) || !!c.timing_review || !!c.repetition_review;
const api = { phrases, without, heard, spoken, share, draft, mark, open, TURN };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRHeard = api;
})(typeof self !== 'undefined' ? self : this);
