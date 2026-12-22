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
/**
 * The sound between two times, parted at every pause and at every bin that has not been read.
 * @param {ArrayLike<number> | null | undefined} env @param {ArrayLike<number> | null | undefined} known
 * @param {number} rate bins per second @param {number} from @param {number} to @returns {Range[]}
 */
function phrases(env, known, rate, from, to) {
  /** @type {Range[]} */
  const out = [];
  if (!env || !(to > from)) return out;
  const first = Math.max(0, Math.floor(from * rate)), end = Math.min(env.length, Math.ceil(to * rate));
  let start = -1, last = -1;
  for (let k = first; k <= end; k++) {
    const read = k < end && (!known || !!known[k]);
    if (read && env[k] > LEVEL) { if (start < 0) start = k; last = k; }
    else if (start >= 0 && (!read || (k - last) / rate > PAUSE)) {
      if ((last + 1 - start) / rate >= SHORT) out.push([Math.max(from, start / rate), Math.min(to, (last + 1) / rate)]);
      start = -1;
    }
  }
  return out;
}
/** What is left of the phrases outside the ranges. @param {Range[]} list @param {Range[]} taken @returns {Range[]} */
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
 * @param {{ env: ArrayLike<number> | null | undefined, known?: ArrayLike<number> | null, rate: number, from: number, t: number, playing?: boolean, back?: number }} at
 * @returns {Range[]}
 */
function heard({ env, known, rate, from, t, playing = false, back = BACK }) {
  const start = Math.max(0, from, t - back), all = phrases(env, known, rate, start, playing ? t + AHEAD : t);
  const list = all.filter(([s]) => t - s >= Math.min(NOTICED, t - start));
  const last = list[list.length - 1];
  if (!last || t - last[1] > RECENT) return [];
  let first = list.length - 1;
  while (first && list[first][0] - list[first - 1][1] <= RECENT) first--;
  return list.slice(first);
}
/**
 * The phrases divided over so many lines, in the order they were typed. One line takes the last turn. More lines
 * are parted at the turns, then at the longest pauses; where nothing parts them they share the same time.
 * @param {Range[]} list @param {number} lines @returns {Range[]}
 */
function share(list, lines) {
  if (!list.length || lines < 1) return [];
  const gaps = list.slice(1).map((p, i) => ({ at: i + 1, gap: p[0] - list[i][1] })), turns = gaps.filter(g => g.gap >= TURN);
  let first = 0, cuts = turns;
  if (turns.length >= lines) { cuts = turns.slice(turns.length - lines); first = cuts[0].at; cuts = cuts.slice(1); }
  else if (turns.length < lines - 1) cuts = turns.concat(gaps.filter(g => g.gap < TURN).sort((a, b) => b.gap - a.gap || a.at - b.at).slice(0, lines - 1 - turns.length));
  const starts = [first, ...cuts.map(c => c.at).sort((a, b) => a - b)];
  const out = starts.map((s, i) => {
    const e = (starts[i + 1] ?? list.length) - 1, before = s ? list[s - 1][1] : -Infinity, after = e + 1 < list.length ? list[e + 1][0] : Infinity;
    // A little room before and after, never past the middle of the pause to the next phrase.
    return /** @type {Range} */ ([Math.max(0, list[s][0] - LEAD, (before + list[s][0]) / 2), Math.min(list[e][1] + TAIL, (list[e][1] + after) / 2)]);
  });
  while (out.length < lines) out.push(/** @type {Range} */ (out[out.length - 1].slice()));
  return out;
}
/** A line from an imported subtitle that nobody has edited or confirmed yet. @param {Mark} c */
const draft = c => c.st === 0 && (!!c.srt_source || c.origNo != null);
/** The mark a line shows: 'new' (not listened yet), 'unclear' (set by hand), or '' for none. @param {Mark} c */
const mark = c => c.st >= 2 ? 'unclear' : draft(c) ? 'new' : '';
/** A line that still asks something of the reviewer. @param {Mark} c */
const open = c => draft(c) || !!c.timing_review || !!c.repetition_review;
const api = { phrases, without, heard, share, draft, mark, open, TURN };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRHeard = api;
})(typeof self !== 'undefined' ? self : this);
