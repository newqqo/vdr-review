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
const TURN = 0.8;        // a silence this long starts a new turn: a line typed for what was heard takes the last turn
const BACK = 15;         // seconds of listening that a new line can still be about
const AHEAD = 15;        // a phrase still going on is followed at most this far
const RECENT = 6;        // speech that ended longer ago, or before a silence this long, is not what is being typed
const NOTICED = 0.3;     // a phrase heard for less than this is not what is being typed
const LEAD = 0.1, TAIL = 0.15;
const NEAR = 0.5;        // a pause this close to where the text lengths part two lines is where they are parted; a longer one as far as it is long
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
 * The phrases a line typed at time t can be about: heard since `from`, the newest not long over, and none from before
 * a long silence. While the sound is
 * playing, a phrase still going on counts to its end; stopped, only what was heard counts.
 * @param {{ env: ArrayLike<number> | null | undefined, known?: ArrayLike<number> | null, rate: number, from: number, t: number, playing?: boolean, back?: number, level?: number }} at
 * @returns {Range[]}
 */
function heard({ env, known, rate, from, t, playing = false, back = BACK, level }) {
  const start = Math.max(0, from, t - back), all = phrases(env, known, rate, start, playing ? t + AHEAD : t, level);
  const list = all.filter(([s]) => t - s >= Math.min(NOTICED, t - start));
  const last = list[list.length - 1];
  if (!last || t - last[1] > RECENT) return [];
  let first = list.length - 1;
  while (first && list[first][0] - list[first - 1][1] <= RECENT) first--;
  return list.slice(first);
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
/**
 * The phrases divided over the lines typed for them, in that order; sizes says how much each line has to say (spoken).
 * With as many turns as lines or more, each line takes one of the last turns. Otherwise the sound is divided by size,
 * at the nearest pause where there is one: people who answer at once leave none.
 * @param {Range[] | number[][]} list @param {number[]} sizes @returns {Range[]}
 */
function share(list, sizes) {
  const lines = sizes.length, out = /** @type {Range[]} */ ([]);
  if (!list.length || !lines) return out;
  const turns = list.flatMap((p, i) => i && p[0] - list[i - 1][1] >= TURN ? [i] : []);
  if (turns.length >= lines) return turns.slice(-lines).map((s, i, all) => [opens(list[s][0], list[s - 1][1]), closes(list[(all[i + 1] ?? list.length) - 1][1], list[all[i + 1]]?.[0])]);
  let at = list[0][0], from = opens(at), left = sizes.reduce((a, b) => a + b, 0);
  for (const size of sizes.slice(0, -1)) {
    const rest = list.filter(p => p[1] > at).map(([s, e]) => /** @type {Range} */ ([Math.max(s, at), e]));
    let sound = rest.reduce((n, [s, e]) => n + e - s, 0) * size / left, i = 0;
    while (i < rest.length - 1 && sound > rest[i][1] - rest[i][0]) { sound -= rest[i][1] - rest[i][0]; i++; }
    const t = rest[i][0] + sound, pauses = rest.slice(1).map(([s], k) => ({ e: rest[k][1], s, away: Math.max(0, rest[k][1] - t, t - s) })).filter(p => p.away <= Math.max(NEAR, p.s - p.e));
    // Of the pauses near it, one twice as long may lie farther away.
    const pause = pauses.sort((a, b) => a.away - b.away - (Math.min(a.s - a.e, 1) - Math.min(b.s - b.e, 1)) / 2)[0];
    out.push([from, pause ? closes(pause.e, pause.s) : t]);
    from = pause ? opens(pause.s, pause.e) : t; at = pause ? pause.s : t; left -= size;
  }
  out.push([from, closes(list[list.length - 1][1])]);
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
