// @ts-check
// 聽打的時間：每個聲道播過哪些、那段話打了哪幾句，每句因此得到哪段時間。不碰畫面。
// The times of typed lines: what was played of each channel, which lines were typed for it, and what part of it each gets.
// It is told what happens and changes the lines; editor.js keeps the page, the undo list and the file.
(function (/** @type {any} */ root) {
'use strict';
/** @type {typeof import('./heard.js')} */
const HEARD = typeof module !== 'undefined' && module.exports ? require('./heard.js') : root.VDRHeard;
/** @type {typeof import('./stretch.js')} */
const STRETCH = typeof module !== 'undefined' && module.exports ? require('./stretch.js') : root.VDRStretch;
/** @typedef {[number, number]} Range start and end in seconds */
/** @typedef {{ id: number, start: number, end: number, text: string, ovl?: boolean }} Line */
/**
 * What was played of a channel. since: where the listening that a new line can be about began; a jump starts anew.
 * run: where playing went on from after the last jump or step. part: the last part heard without a break, up to that one.
 * elsewhere: for a channel heard only now, the channels heard before it and from where, until the next jump away.
 * @typedef {{ since: number, run: number, part: Range | null, elsewhere: { from: number, chs: string[] } | null }} Played
 */
/**
 * The last move back, as it was then: where it went to, what had just been played of each channel, their last parts, and
 * the number of the next line.
 * @typedef {{ at: number, pass: Record<string, Range>, parts: Record<string, Range | null>, id: number }} Back
 */
/** When a line was typed: the sound had come to t. same: it was said with the line before it. @typedef {{ t: number, playing: boolean, back: Back | null, same?: boolean }} Moment */
/** A line in a stretch. over: said at once with the one before. ahead: typed before the speech had come. at: when it was typed. range: the time it was given. @typedef {{ id: number, over: boolean, ahead: boolean, at: Moment, range?: Range }} Item */
/**
 * The speech that the last line of a channel was typed for, with all lines typed for it. at: where the sound was when the
 * last of them was finished. live: it was playing when the first was typed. ahead: all of them were typed before the speech came.
 * stopped: the end of the last phrase, when the sound was stopped in it, or had been before going back.
 * lent: the lines that end earlier for the first one, with both ends. before: the line before, typed while the sound ran
 * on, with the time it was given and its end now.
 * @typedef {{ ch: string, phrases: Range[], items: Item[], at: number | null, live: boolean, ahead: boolean, stopped: number | null,
 *   lent: [number, number, number][], before: { id: number, range: Range, now: number } | null }} Stretch
 */
/** What a line is about: speech, or a stretch it shares with the lines before. cut: where the line before ends. faint: only a low voice. bare: no speech, only the time that was played or the beeps of an alarm. @typedef {{ list?: Range[], again?: Stretch, ahead?: boolean, cut?: number, faint?: boolean, bare?: boolean }} About */
/** The line finished last. @typedef {{ ch: string, id: number, at: Moment, range: Range, after: { ch: string, id: number } | null }} Latest */
/** A deleted line, and where the sound was then. @typedef {{ ch: string, id: number, range: Range, t: number }} Gone */
/**
 * What undo needs. times: of the lines that a new one can move. typing: kept with that line still open. gone: the deleted line it took the time of.
 * @typedef {{ ch: string, stretch?: Stretch, added?: number, times?: [number, number, number, boolean][], data?: Line[], related?: [string, Line[]][],
 *   typing?: boolean, moved?: { to: string, stretch?: Stretch, last: Latest }, gone?: Gone }} Step
 */
/**
 * The line being typed. free: no speech was found for it, so its end follows the sound; loose: so it was when it was opened.
 * resumed: playing went on since. same: said with the line before it, or since. steps: where the sound was moved to by steps
 * since. again: one of them was back, and what was heard after it is not looked at yet. instead: it has the time of a line deleted.
 * @typedef {{ ch: string, id: number, at: Moment, last: number, free: boolean, loose: boolean, resumed: boolean, same: boolean,
 *   steps: number[], again: boolean, instead?: boolean, undo: Step }} Entry
 */
const { QUIET } = STRETCH, { max, min } = Math;
/** @param {Line} c @returns {Range} */
const span = c => [c.start, c.end];
/** @param {Range[]} list */
const until = list => list[list.length - 1][1];
/** @param {Line} c @param {Range} [range] */
const timed = (c, range) => !!range && c.start === range[0] && c.end === range[1];
/** @param {Line} a @param {Line} b */
const meet = (a, b) => a !== b && a.start < b.end && a.end > b.start;
/** The ends of two pieces of sound may touch; that is no common time yet. @param {Line} a @param {Line} b */
const together = (a, b) => a !== b && min(a.end, b.end) - max(a.start, b.start) > 0.3;
/**
 * channels: those heard now. channel: the one chosen for new lines. held: it was picked for this very line, whatever is heard on it.
 * lines: of a channel; they are changed and kept in order.
 * nextId: the number of the next line. end: of the recording. replay: the piece played again and again, once it was heard.
 * steps: stretch.js.
 * @param {{ channels: () => string[], channel: () => string, held?: () => boolean, lines: (ch: string) => Line[], nextId: () => number,
 *   sound: (ch: string) => { env: ArrayLike<number> | null | undefined, known?: ArrayLike<number> | null, tones?: ArrayLike<number> | null },
 *   rate: number, end: number, now: () => number, playing: () => boolean, replay: () => { from: number, to: number } | null,
 *   steps: { mode: string, at: () => { from: number, to: number, first: number, last: number } | null, before: () => number | null } }} deps
 */
function create({ channels, channel, held = () => false, lines, nextId, sound, rate, end, now, playing, replay, steps }) {
  /** @type {Record<string, Played>} of each channel heard now */
  let played = {};
  /** @type {Record<string, { t: number, id: number, was: Played, stretch?: Stretch }>} channels no longer heard, as they were then, until the next jump or step */
  let left = {};
  /** @type {Record<string, Stretch | undefined>} */
  let stretches = {};
  let reach = 0;    // how far playing got, or where the last jump or step went to
  let playedTo = 0; // the last time reached by playing
  /** @type {Back | null} */
  let back = null;
  /** @type {Latest | null} */
  let latest = null;
  /** @type {Gone | null} the line deleted last */
  let gone = null;
  /**
   * What "Overlap" put beside a line in this session: the line before, which need not meet it in time, and for one typed after
   * going back its own time, the one it took over and the stretch it was typed for.
   * @type {Map<number, { on: boolean, near: number, was?: Range, now?: Range, stretch?: Stretch }>}
   */
  const laid = new Map();
  const parts = () => Object.fromEntries(Object.entries(played).map(([ch, e]) => [ch, e.part]));
  const line = (/** @type {string} */ ch, /** @type {number} */ id) => lines(ch).find(c => c.id === id);
  const sort = (/** @type {string} */ ch) => lines(ch).sort((a, b) => a.start - b.start || a.end - b.end || a.id - b.id);
  const taken = (/** @type {string} */ ch, /** @type {number} */ from, /** @type {number} */ to) => lines(ch).filter(c => c.end >= from && c.start <= to).map(span);
  /** The end of the last line of these channels between two times, or the first time without one. @param {string[]} chs @param {number} from @param {number} t @param {number} [first] only lines from this number on */
  const typedUntil = (chs, from, t, first = 0) => chs.flatMap(lines).reduce((a, c) => c.id >= first && c.end <= t + 0.3 && c.end > a ? c.end : a, from);

  // ---- What is played ----
  /** Other channels are heard now. */
  function hearing() {
    const t = now(), before = played, names = Object.keys(before);
    const from = names.reduce((a, ch) => min(a, before[ch].elsewhere?.from ?? before[ch].since), t);
    played = {};
    for (const ch of channels()) {
      const l = left[ch];
      delete left[ch];
      if (before[ch]) played[ch] = before[ch];
      // Back on a channel with nothing played meanwhile: as if it had never been left, but for what was typed on another one.
      else if (l && Math.abs(t - l.t) < 0.05) {
        const since = typedUntil(names, l.was.since, t, l.id);
        played[ch] = { since, run: l.was.run, part: null, elsewhere: since > l.was.since ? { from: l.was.since, chs: names } : l.was.elsewhere };
        if (l.stretch) stretches[ch] = l.stretch;
      } else {
        const chs = new Set(names.flatMap(x => [x, ...before[x].elsewhere?.chs || []]));
        chs.delete(ch);
        played[ch] = { since: t, run: t, part: from < t ? [from, t] : null, elsewhere: { from, chs: [...chs] } };
      }
    }
    for (const ch of names) if (!played[ch]) left[ch] = { t, id: nextId(), was: before[ch], stretch: stretches[ch] };
    for (const ch of Object.keys(stretches)) if (!played[ch]) delete stretches[ch];
    if (back) back = { ...back, parts: parts() };
  }
  /** Stepping back within the same speech is hearing it again; further back is listening to something else. @param {number} t */
  function leave(t) {
    for (const [ch, e] of Object.entries(played)) {
      const s = stretches[ch];
      if (t >= (s ? s.phrases[0][0] - 3 : e.since)) continue;
      e.since = t;
      if (s) e.elsewhere = null;
      delete stretches[ch];
    }
  }
  /** The sound was moved to t, by a step to hear something again or by a jump. @param {number} t @param {boolean} [step] @param {Entry | null} [entry] the line that is open */
  function went(t, step = false, entry = null) {
    const all = Object.entries(played), pass = Object.fromEntries(all.map(([ch, e]) => [ch, /** @type {Range} */ ([e.run, reach])]));
    for (const [ch, e] of all) {
      const { run, part } = e;
      if (reach > run) e.part = part && run <= part[1] + 0.3 && reach >= part[0] - 0.3 ? [min(run, part[0]), max(reach, part[1])] : [run, reach];
      // Stepped on before anything was played: listening begins there.
      else if (t > reach && e.since >= reach - 0.05 && !stretches[ch]) e.since = t;
      e.run = t;
    }
    if (t < reach - 0.3) {
      back = { at: t, pass: back && reach < back.at + 0.3 ? back.pass : pass, parts: parts(), id: nextId() };
      if (entry) entry.again = true;
    }
    reach = t; left = {};
    if (step) {
      if (entry) entry.steps.push(t); else leave(t);
    // A jump to where playback stands hears nothing anew.
    } else if (Math.abs(t - playedTo) > 0.3) {
      for (const [, e] of all) { e.since = t; e.elsewhere = null; }
      stretches = {};
      if (back) back = { ...back, parts: parts() };
    }
  }

  // ---- What a line typed now is about ----
  /** @param {string} ch @returns {Moment} */
  function moment(ch) {
    const p = replay(), over = steps.before(), t = now(), live = playing();
    if (p) return { t: p.to, playing: false, back: null };
    if (over != null) return { t: over, playing: false, back: null };
    if (steps.mode !== 'parts') return { t, playing: live, back };
    // Stopping after each part, a step back within one leaves the line about as much of it as was heard; once some of it
    // was played again, about the sentence stopped in.
    const part = steps.at(), had = !live && part ? back?.parts[ch] : null, stop = had && t >= had[0] - 0.3 ? min(had[1], part.to) : t;
    const heard = stop <= t ? t : reach <= played[ch].run + 0.3 ? stop : hears(ch, { t: stop, playing: false }).find(([a, b]) => a < t && b > t)?.[1] ?? t;
    return { t: heard, playing: live, back: null };
  }
  /**
   * The phrases of a channel that a line typed at that moment can be about: heard since it was listened to, or since another
   * time, and not before `from`.
   * @param {string} ch @param {{ t: number, playing: boolean }} at @param {{ since?: number, from?: number, level?: number, tones?: null }} [more]
   */
  function hears(ch, { t, playing }, { since = played[ch].since, from = 0, ...more } = {}) {
    const p = replay(), part = p || (steps.mode === 'parts' ? steps.at() : null);
    return HEARD.heard({ ...sound(ch), rate, t, playing, ...(part ? { back: Infinity } : {}), ...more, from: max(p ? p.from : max(since, part?.from ?? 0), from) });
  }
  /**
   * Gone back to hear something again and typing before it comes: the speech ahead, when it was heard before, looked for from
   * where the lines typed since, on any channel heard, have got to. Not once anything has sounded since that none of them is about: then that is what
   * is being typed.
   * @param {string} ch @param {Moment} at @param {number} [need] all of it, with what has a line already, for so many lines
   */
  function ahead(ch, { t, back }, need = 0) {
    const had = back?.parts[ch];
    if (!had || t < back.at - 0.3 || t >= had[1]) return null;
    const typed = lines(ch).filter(c => c.id >= back.id).map(span), noted = 0.3;
    const to = channels().flatMap(lines).reduce((a, c) => c.id >= back.id ? max(a, c.end) : a, t) + HEARD.AHEAD;
    const list = hears(ch, { t: min(had[1], to), playing: true }), middle = list.filter(([s, e]) => s < back.at && e > t);
    const known = typed.length ? taken(ch, back.at, t) : [];
    if (t - back.at > noted && HEARD.without(hears(ch, { t, playing: false }, { from: back.at, tones: null, level: QUIET }), [...middle, ...known]).length) return null;
    // Speech just played that has no line yet comes before what was heard further on the time before.
    const [a, b] = back.pass[ch] || [t, t], due = HEARD.without(hears(ch, { t: b, playing: false }, { from: a }), taken(ch, a, b)).length;
    const next = list.filter(([s, e]) => e > t && (!due || s < b) && (s > t - noted || s < back.at));
    const untyped = HEARD.without(next, lines(ch).filter(c => c.id < back.id).map(span))[0];
    // One often stops as the next person begins to speak: of speech after the first that had no line then, only the beginning was heard.
    // That it had been heard further on some time before makes no difference.
    const much = (/** @type {Range} */ [s, e]) => untyped && s > untyped[0] + 0.01 ? max(noted, min(1, (e - s) / 2)) : noted, stop = due ? min(had[1], b) : had[1];
    const heardBy = (/** @type {(p: Range) => number} */ enough) => {
      const strange = next.findIndex(p => min(p[1], stop) - max(p[0], had[0]) < min(p[1] - p[0], enough(p)) - 0.01);
      return strange < 0 ? next : next.slice(0, strange);
    };
    const well = heardBy(much), begun = () => heardBy(() => noted);
    // More lines than phrases: then some of them are about the speech that was beginning.
    if (need) { const all = well.length < need ? begun() : well; return all.length ? all : null; }
    const left = (/** @type {Range[]} */ list) => list.length ? HEARD.without(list, taken(ch, list[0][0], until(list))) : [];
    let free = left(well);
    // All of that typed since going back: the next line is about the speech that was beginning.
    if (!free.length && typed.length) free = left(begun());
    // Another line for speech that has one takes the same time, if it comes at once.
    return free.length ? free : well.length && well[0][0] - t < 3 ? well : null;
  }
  /**
   * For a channel changed to: what was heard since, from its beginning, or else what was just played on the others: first
   * speech that has no line on any of them, as it sounds here, and as it sounded there where this one has nothing.
   * @param {string} ch @param {Moment} at @returns {Range[]}
   */
  function changedTo(ch, { t, playing }) {
    const { since, elsewhere } = played[ch];
    if (!elsewhere || elsewhere.from >= t) return [];
    const { from, chs } = elsewhere, typed = typedUntil(chs, from, t);
    const heard = hears(ch, { t, playing }, { since: min(typed, since) }).filter(p => p[1] > since + 0.1);
    if (heard.length) return heard;
    if (HEARD.without(hears(ch, { t, playing }, { level: QUIET }), taken(ch, since, t)).some(([a, b]) => b - a >= 0.5)) return [];
    const part = (/** @type {number} */ from) => {
      const here = hears(ch, { t, playing }, { since: from }), there = chs.flatMap(x => hears(x, { t, playing: false }, { since: from })).filter(([s]) => s < since - 0.3);
      for (const p of there.sort((a, b) => a[0] - b[0])) if (!here.some(q => q[0] < p[1] && q[1] > p[0])) here.push([p[0], min(p[1], since)]);
      return here.sort((a, b) => a[0] - b[0]);
    };
    const free = HEARD.untyped(hears(ch, { t, playing }, { since: from }), [ch, ...chs].flatMap(x => taken(x, from, t)), t);
    for (const list of [free, part(typed)]) if (list.length && t - until(list) <= 6) return list;
    // All of it typed on the others: the beeps heard here since, or the last of it once more.
    if (hears(ch, { t, playing }, { tones: null }).length) return [];
    const last = chs.flatMap(lines).find(c => c.end === typed);
    return last && t - last.end <= 6 ? part(last.start) : [];
  }
  /** How many of its lines have a part of their own. @param {Stretch} s */
  const own = s => s.items.filter(i => !i.over && line(s.ch, i.id)).length;
  /**
   * Heard again, stopped and typed: with nothing played or skipped since, the next line is about the rest of the same speech
   * and not about what came after it the time before. As many lines as phrases leave no rest; lines typed ahead go on ahead.
   * @param {Stretch} s @param {Moment} at
   */
  const standing = (s, { t, playing }) => !playing && !s.items.some(i => i.ahead) && s.at != null && t > s.at - 0.05 && t < s.at + 1.5
    && s.at > s.phrases[0][0] && played[s.ch].run < until(s.phrases) && own(s) < s.phrases.length;
  /**
   * Typed before the speech came, and then listened on: when the text is far too short for what was heard of its speech, the next
   * line is about the rest of that and not about what came after it the time before.
   * @param {Stretch} s @param {Moment} at
   */
  const listened = (s, { t }) => s.items.some(i => i.ahead) && HEARD.spare(s.phrases.filter(([a, b]) => a < t && b > played[s.ch].run), sizes(s));
  /**
   * Gone back to the line typed last, whose text is far too short for what it was given: the new one begins with the speech
   * that comes next there, and the line before ends in front of it. Gone back to its first words, they share it by their length.
   * @param {Stretch} s @param {Moment} at @returns {About | null}
   */
  function unfinished(s, at) {
    const { id, range: r } = s.items[s.items.length - 1], c = line(s.ch, id);
    if (!c || !timed(c, r) || at.t >= r[1]) return null;
    const mine = s.phrases.filter(p => p[1] > r[0] && p[0] < r[1]), list = HEARD.spare(mine, sizes(s).slice(-1)) ? ahead(s.ch, at, 1) : null;
    if (!list || list[0][1] <= r[0] || list[0][0] >= r[1]) return null;
    const said = mine.filter(p => p[1] <= list[0][0]);
    return said.length ? { list, ahead: true, cut: HEARD.closes(until(said), list[0][0]) } : { again: { ...s, ahead: false } };
  }
  /** The end of the last phrase, when the sound was stopped in it. @param {Range[]} list @param {number} t where it was stopped */
  const broken = (list, t) => t - until(list) < 1.5 / rate ? until(list) : null;
  /**
   * Typed one after another since going back, before the speech has come: all of them share what was heard there, as they do
   * without going back.
   * @param {Stretch} s @param {Moment} at @param {number} [more] lines to come @returns {Stretch | null}
   */
  function sharedAhead(s, at, more = 1) {
    const { t, back, same } = at;
    if (same || !back || !s.items[0]?.ahead || s.items[0].id < back.id || t >= s.phrases[0][1]) return null;
    const items = s.items.filter(i => (line(s.ch, i.id)?.end ?? 0) > t), other = lines(s.ch).filter(c => !items.some(i => i.id === c.id));
    const phrases = HEARD.without(ahead(s.ch, at, items.filter(i => !i.over).length + more) || [], other.map(span));
    return phrases.length ? { ...s, ahead: true, stopped: broken(phrases, back.parts[s.ch][1]), phrases, items } : null;
  }
  /** @param {string} ch @param {Moment} at @param {boolean} [here] only what sounded on it, and not on the channels heard before it @returns {About | null} */
  function about(ch, at, here = false) {
    const s = stretches[ch]?.items.length ? stretches[ch] : null, { t, playing } = at, { since, run } = played[ch];
    // Gone back a little and stopped before the line typed last: what was played there and has no line yet.
    const last = s ? line(ch, s.items[s.items.length - 1].id) : null;
    if (last && !at.same && run < t && t < last.start + 0.3) {
      const said = HEARD.without(hears(ch, at, { since: min(since, run) }).filter(p => p[1] > run + 0.3), [...taken(ch, 0, t), [last.start, Infinity]]);
      if (said.length) return { list: said };
    }
    const all = s && sharedAhead(s, at);
    if (all) return { again: all, ahead: true };
    const next = s && (standing(s, at) || listened(s, at)) ? null : ahead(ch, at), rest = next && s && unfinished(s, at);
    if (rest) return rest;
    if (next && !(at.same && last && next[0][0] > last.end - 0.3)) return { list: next, ahead: true };
    const part = steps.at(), p = replay(), changed = s || p || here ? [] : changedTo(ch, at);
    let list = changed.length ? changed : hears(ch, at), bare = !list.length, faint = false;
    // With nothing at the level of speech, a low voice.
    const low = (/** @type {number} */ from) => HEARD.without(hears(ch, at, { level: QUIET, from }), taken(ch, from, t));
    // Too quiet to count as speech, but what was played.
    if (!list.length && p) list.push([min(p.from + 0.3, p.to), max(p.from + 0.4, p.to - 0.3)]);
    if (!list.length && part && t - part.first > 0.3) list.push([part.first, playing ? part.last : min(t, part.last)]);
    if (s) {
      const to = until(s.phrases), more = HEARD.without(list, [[-Infinity, to]]);
      const free = more.length ? HEARD.untyped(more, taken(ch, more[0][0], t).filter(([a]) => a > to - 0.3), t) : [];
      if (more.length) return { list: free.length ? free : more, bare };
      // One long run of sound, and listening went on after the last line was finished in it: the rest of the run.
      if (t < to && s.at != null && s.at > s.phrases[0][0] && t - s.at > 1.5) return { list: [[s.at, playing ? to : t]], cut: s.at };
      if (s.at != null && t - s.at > 0.5) { const said = low(max(to, s.at)); if (said.length) return { list: said, faint: true }; }
      // Nothing new since: another line for the same speech, or, listening on for longer, one for no speech at all.
      if (at.same || t >= s.phrases[0][0]) {
        if (t - max(to, s.at ?? 0) <= 6) return { again: { ...s, ahead: false } };
        if (!p) { const beeps = HEARD.without(hears(ch, at, { tones: null }), [[-Infinity, to]]); return beeps.length ? { list: beeps, bare: true } : null; }
      }
    }
    if (!list.length) { list = low(0); faint = !(bare = !list.length); }
    // Nothing but the beeps of an alarm: then the line is about them.
    if (!list.length) list = hears(ch, at, { tones: null });
    if (!list.length) return null;
    const free = HEARD.untyped(list, taken(ch, list[0][0], until(list)), t);
    return free.length || t - until(list) <= 6 ? { list: free.length ? free : list, faint, bare } : null;
  }
  /**
   * The speech on a channel that a new line there would be about, as long as it needs one: not typed yet, or typed only just now.
   * A voice may sound on several channels: one that has a line on any of them needs none on another than the one chosen.
   * @param {string} ch @param {boolean} chosen @returns {{ ch: string, turn: Range, far: number, faint: boolean, done: number | null } | null}
   *   far: how long ago it was, or how far ahead. done: all of it was heard when its last line was finished, there.
   */
  function wanted(ch, chosen) {
    if (!played[ch]) return null;
    const at = moment(ch), found = about(ch, at, !chosen), all = found?.again?.phrases || found?.list;
    if (!found || found.bare) return null;
    const list = found.again || found.cut != null ? all : HEARD.untyped(all, (chosen ? [ch] : channels()).flatMap(x => taken(x, all[0][0], until(all))), at.t);
    if (!list.length) return null;
    const turn = list[found.ahead ? 0 : list.length - 1], done = found.again && !found.ahead ? found.again.at : null;
    return { ch, turn, far: max(turn[0] - at.t, at.t - turn[1], 0), faint: !!found.faint, done: done != null && since(all, done) ? null : done };
  }
  /** Whether any of the speech came after a time. @param {Range[]} list @param {number} t */
  const since = (list, t) => HEARD.without(list, [[-Infinity, t]]).length > 0;
  /** A line was deleted where the sound stood, and it was neither played nor moved since: the next one is that line typed anew. */
  const deleted = () => gone && !playing() && Math.abs(now() - gone.t) < 0.05 && !line(gone.ch, gone.id) && (held() || channels().includes(gone.ch)) ? gone : null;
  /**
   * The channel a new line goes to: the one chosen, or while no speech there needs a line, another one heard where some does.
   * Listening on after a line, what is said on another one since comes before a second line for the same speech, as it does on
   * one channel. Of several the one that spoke last, and of those that sounded at once the first.
   */
  function goesTo() {
    const own = channel(), old = deleted();
    if (old) return held() ? own : old.ch;
    const mine = held() ? null : wanted(own, true);
    if (held() || mine && mine.done == null) return own;
    const others = channels().filter(ch => ch !== own).map(ch => wanted(ch, false)).filter(x => !!x && (!mine || !x.faint && since([x.turn], mine.done)));
    if (!others.length) return own;
    const { turn: [from, to] } = others.reduce((a, b) => b.far < a.far ? b : a);
    return others.find(({ turn: [a, b] }) => a <= to && b >= from).ch;
  }

  // ---- What each line gets of it ----
  /** How lines share a stretch: what is typed on the other channels heard is less likely to be on this one as well. @param {Stretch} s */
  const sharing = s => ({ playing: s.live, ahead: s.ahead, others: channels().filter(x => x !== s.ch).flatMap(x => taken(x, s.phrases[0][0], until(s.phrases))) });
  /**
   * How much is said in each place of a stretch; lines spoken at once share one. A line still being typed, or the next
   * one, counts as at least an average one: its text is not known yet. Alone, it counts as 0, unknown.
   * @param {Stretch} s @param {number} [typing] @param {boolean} [next]
   */
  function sizes(s, typing, next = false) {
    const out = [];
    let open = -1;
    for (const [n, i] of s.items.entries()) {
      const size = HEARD.spoken(line(s.ch, i.id)?.text || '');
      if (n && i.over) out[out.length - 1] = max(out[out.length - 1], size); else out.push(size);
      if (i.id === typing) open = out.length - 1;
    }
    if (next) open = out.push(0) - 1;
    const rest = out.filter((x, k) => k !== open);
    if (open >= 0) out[open] = rest.length ? max(out[open], rest.reduce((a, b) => a + b, 0) / rest.length) : 0;
    return out;
  }
  /** Gives the lines of a channel their parts of its stretch. @param {string} ch @param {number} [typing] the line still being typed @returns {boolean} whether one of them has another time now */
  function place(ch, typing) {
    const s = stretches[ch];
    let moved = false;
    s.items = s.items.filter(i => line(ch, i.id));
    const ranges = HEARD.share(s.phrases, sizes(s, typing), { ...sharing(s), cut: s.stopped === until(s.phrases) });
    let k = -1;
    for (const [n, item] of s.items.entries()) {
      if (!n || !item.over) k++;
      const c = line(ch, item.id);
      // Times moved by hand since are left alone.
      if (item.range && !timed(c, item.range)) continue;
      const [a, b] = ranges[k], range = /** @type {Range} */ ([a, max(a + 0.1, min(b, end))]);
      moved ||= !timed(c, range);
      [c.start, c.end] = item.range = range;
    }
    // Typed while the sound ran on: what the last line left over up to a real break was still that line.
    const b = s.before, c = b && line(ch, b.id);
    if (c && c.start === b.range[0] && c.end === b.now) {
      let to = b.range[1];
      if (ranges.length === 1) for (const [x, y] of s.phrases) { if (x - to > HEARD.TURN || y > ranges[0][0] + 0.2) break; to = max(to, y); }
      moved ||= to !== b.now;
      c.end = b.now = to;
    }
    return moved;
  }
  /** @param {string} ch @param {About} about @param {Moment} at @returns {Stretch} */
  function begin(ch, { list, ahead = false, cut }, at) {
    const old = stretches[ch], item = old?.items[old.items.length - 1], c = item && line(ch, item.id), lent = /** @type {Stretch['lent']} */ ([]);
    if (cut != null && c && item.range && c.end === item.range[1] && cut > c.start + 0.1) {
      const { end } = c;
      for (const i of old.items) { const x = line(ch, i.id); if (x && i.range && x.end === end && i.range[1] === end) { x.end = i.range[1] = cut; lent.push([x.id, end, cut]); } }
    }
    return { ch, phrases: list, items: [], at: null, live: at.playing && !ahead, ahead, lent,
      stopped: ahead ? broken(list, at.back.parts[ch][1]) : at.playing ? null : broken(list, at.t),
      before: old?.live && cut == null && c && item.range ? { id: c.id, range: [...item.range], now: item.range[1] } : null };
  }
  /** Gives a line its part of what was heard on its channel, beside the lines typed for the same stretch. @param {string} ch @param {number} id @param {About} found @param {Moment} at @param {number} [typing] */
  function join(ch, id, found, at, typing) {
    const s = stretches[ch] = found.again || begin(ch, found, at);
    s.items = s.items.filter(i => i.id !== id);
    s.items.push({ id, over: false, ahead: !!found.ahead, at });
    place(ch, typing);
  }
  /** The line is finished: of the speech ahead, only what it took is done with. @param {Stretch} s @param {Line} c @param {number} t */
  function close(s, c, t) {
    s.at = t;
    if (s.ahead) s.phrases = s.phrases.filter((p, k) => !k || p[0] < c.end);
  }

  // ---- Lines ----
  /** @param {string} ch */
  function keep(ch) {
    const s = stretches[ch];
    return s && { ...s, phrases: s.phrases.map(([a, b]) => /** @type {Range} */ ([a, b])), items: s.items.map(i => ({ ...i })), before: s.before && { ...s.before } };
  }
  const copy = (/** @type {string} */ ch) => lines(ch).map(c => ({ ...c }));
  /** @param {string} ch @param {string} [other] another channel whose lines change @returns {Step} */
  const before = (ch, other) => ({ ch, stretch: keep(ch), data: copy(ch), ...(other && { related: [[other, copy(other)]] }) });
  /** The lines that a new one in a stretch can move, as they are now. @param {string} ch @param {Stretch} [s] @returns {NonNullable<Step['times']>} */
  const beside = (ch, s) => (s ? [...s.items.map(i => i.id), s.before?.id] : []).map(id => line(ch, id)).filter(Boolean).map(c => [c.id, c.start, c.end, c.ovl]);
  /**
   * Puts a new line where what was heard up to that moment was said. times: of the lines that this can move, as they were.
   * @param {string} ch @param {Line} c @param {Moment} at @param {boolean} same @returns {{ found: boolean, times: Step['times'] }}
   */
  function put(ch, c, at, same) {
    const t = max(0, min(max(0, end - 0.1), at.t)), found = about(ch, same ? { ...at, same } : at), s = found?.again || stretches[ch];
    const times = beside(ch, s);
    c.start = t; c.end = min(end, t + 2);
    lines(ch).push(c);
    if (found) join(ch, c.id, found, at, c.id); else delete stretches[ch];
    sort(ch);
    return { found: !!found, times };
  }
  /**
   * Opens a line for what was heard up to that moment, on the channel that new lines go to.
   * @param {Line} c @param {Moment} [at] @param {boolean} [same] said with the line before it, or since @returns {Entry}
   */
  function open(c, at = undefined, same = false) {
    const ch = goesTo(), old = same ? null : deleted();
    if (old) return retype(c, ch, old);
    const stretch = keep(ch), { found, times } = put(ch, c, at ||= moment(ch), same);
    return { ch, id: c.id, at, last: now(), free: !found, loose: !found, resumed: false, same, steps: [], again: false, undo: { ch, stretch, added: c.id, times } };
  }
  /** Gives a line the time of the deleted one, and its part of what was heard then. @param {Line} c @param {string} ch @param {Gone} old @returns {Entry} */
  function retype(c, ch, old) {
    const stretch = keep(ch), item = ch === old.ch && stretches[ch]?.items.find(i => i.id === old.id), times = beside(ch, item ? stretches[ch] : undefined);
    [c.start, c.end] = old.range;
    if (item) item.id = c.id;
    lines(ch).push(c); sort(ch);
    gone = null;
    return { ch, id: c.id, at: moment(ch), last: now(), free: false, loose: false, resumed: false, same: false, steps: [], again: false, instead: true,
      undo: { ch, stretch, added: c.id, times, gone: old } };
  }
  /**
   * Stepped back with the line open, to hear its words again: once some speech without a line was heard since, the line is
   * about what one typed now would be about.
   * @param {Entry} entry @param {Line} c @returns {boolean} whether its time was looked for anew
   */
  function reheard(entry, c) {
    if (!entry.again || entry.instead || c.ovl || !played[entry.ch]) return false;
    const { ch, steps, same, undo } = entry, at = moment(ch), all = lines(ch), { run, since } = played[ch];
    if (at.back) at.back = { ...at.back, id: c.id };
    // Enough of it to say something: a step often goes to the end of what was said before.
    const much = (/** @type {Range} */ [a, b]) => min(b, at.t) - max(a, run) >= max(0.3, min(1, (b - a) / 2));
    if (!HEARD.without(hears(ch, at, { since: min(since, run) }), all.filter(x => x !== c).map(span)).some(much)) return false;
    entry.again = false;
    const before = { stretches: { ...stretches }, lines: all.map(x => /** @type {const} */ ([x, x.start, x.end])), played: Object.values(played).map(e => /** @type {const} */ ([e, { ...e }])) };
    all.splice(all.indexOf(c), 1);
    restore(undo); stretches[ch] = keep(ch);
    steps.forEach(leave);
    const { found, times } = put(ch, c, at, same);
    if (found) {
      if (at.back) back = at.back;
      undo.times.push(...times.filter(([id]) => !undo.times.some(x => x[0] === id)));
      Object.assign(entry, { at, free: false, loose: false, resumed: false, steps: [] });
      return true;
    }
    stretches = before.stretches;
    for (const [x, start, end] of before.lines) Object.assign(x, { start, end });
    for (const [e, was] of before.played) Object.assign(e, was);
    sort(ch);
    return false;
  }
  /** Where a line ends while it is typed: with no speech found for it, where the sound got to. @param {Entry} entry @param {Line} c @param {boolean} [free] */
  const endOf = (entry, c, free = entry.free) => free ? min(end, max(c.start + 0.1, entry.last > c.start ? entry.last : c.start + 2)) : c.end;
  /** More was typed in it. Listening on with the line still open: what is said now belongs to it as well. @param {Entry} entry @param {Line} c @returns {boolean} whether it has another place now */
  function more(entry, c) {
    const again = reheard(entry, c);
    entry.last = max(entry.last, c.start, now());
    const s = stretches[entry.ch];
    if (s && !entry.free && !entry.instead && entry.resumed) {
      const said = HEARD.without(hears(entry.ch, moment(entry.ch)), [[-Infinity, until(s.phrases)]]);
      if (said.length) {
        const last = s.phrases[s.phrases.length - 1];
        // Beside other lines it may be about nothing but that: their lengths tell.
        if (own(s) > 1) {
          if (said[0][0] - last[1] < 0.1) last[1] = said.shift()[1];
          s.phrases.push(...said);
        } else last[1] = until(said);
        place(entry.ch, c.id);
      }
    }
    c.end = endOf(entry, c);
    return again;
  }
  /** The times that its text as it is now gives the line, and those typed for the same stretch. @param {Entry} entry @returns {boolean} whether one of them has another time now */
  function settle({ ch, id }) {
    if (!stretches[ch]?.items.some(i => i.id === id)) return false;
    const moved = place(ch);
    sort(ch);
    return moved;
  }
  /** Now that its text is known, the lines typed for the same stretch take their parts of it: these are returned. @param {Entry} entry @param {Line} c */
  function finish(entry, c) {
    reheard(entry, c);
    const { ch, id, at } = entry, s = stretches[ch], mine = !!s?.items.some(i => i.id === id);
    c.end = endOf(entry, c);
    settle(entry);
    if (s && !entry.instead) close(s, c, now());
    // The line before may have been deleted meanwhile: then it is the one before that.
    latest = { ch, id, at, range: span(c), after: latest && (line(latest.ch, latest.id) ? { ch: latest.ch, id: latest.id } : latest.after) };
    return mine ? s.items.map(i => line(ch, i.id)) : [];
  }
  /**
   * Moves a finished line. One just typed for the wrong channel is then as if it had been typed on the right one: it gets its
   * part of what was said there, and the lines before it get back what it had taken of the sound here.
   * @param {Line} c @param {string} from @param {string} to
   */
  function move(c, from, to) {
    const l = latest?.id === c.id ? latest : null, found = l && timed(c, l.range) ? about(to, l.at) : null, here = lines(from);
    const undo = { ...before(from, to), ...(l && { moved: { to, stretch: keep(to), last: { ...l } } }) };
    here.splice(here.indexOf(c), 1); lines(to).push(c);
    if (found) {
      join(to, c.id, found, l.at); close(stretches[to], c, l.at.t);
      if (stretches[from]?.items.some(i => i.id === c.id)) place(from);
    }
    if (l) { l.ch = to; l.range = span(c); }
    sort(from); sort(to);
    return undo;
  }
  /** After undo has put the lines back, or taken away the one added: the rest of the step. @param {Step} step */
  function restore({ ch, stretch, times = [], typing = false, moved, gone: old }) {
    for (const [id, start, end, ovl] of times) { const c = line(ch, id); if (c) Object.assign(c, { start, end, ovl }); }
    stretches[ch] = stretch;
    if (moved) { stretches[moved.to] = moved.stretch; latest = moved.last; }
    if (old) gone = old;
    if (typing && stretch) place(ch);
    sort(ch);
  }
  /**
   * "Overlap": the line was said at once with the one before it or, pressed again, was not.
   * @param {Line} c @param {string} ch @param {number} [typing]
   */
  function overlap(c, ch, typing) {
    const all = lines(ch), s = stretches[ch], mark = !c.ovl;
    if (s) s.items = s.items.filter(i => line(ch, i.id));
    const k = s ? s.items.findIndex(i => i.id === c.id) : -1;
    // The line typed just before this one, about the same moment.
    const w = k > 0 && s.items[k].over ? null : c.id === typing ? latest : latest?.id === c.id ? latest.after : null, o = w && line(w.ch, w.id);
    const near = o && o !== c && o.start < c.end + 6 && o.end > c.start - 6 ? o : null, other = near && w.ch !== ch ? w.ch : undefined, undo = before(ch, other);
    if (other) {
      // Two channels: both lines are marked, and each keeps the time of what was said on its own.
      c.ovl = mark;
      if (mark || !lines(other).some(x => x.ovl && meet(x, near))) near.ovl = mark;
      return undo;
    }
    const linked = (/** @type {Line} */ a, /** @type {Line} */ b) => { const x = laid.get(a.id); return !!x?.on && x.near === b.id; };
    // The lines this one is marked together with. Another marked line at the same time leaves them their mark.
    const partners = () => {
      const id = laid.get(c.id)?.near, both = all.filter(o => together(o, c) || o.id === id || linked(o, c));
      return both.length ? both : all.filter(o => meet(o, c));
    };
    const release = (/** @type {Line} */ o) => { if (!all.some(x => x !== c && x !== o && x.ovl && (meet(x, o) || linked(x, o) || linked(o, x)))) o.ovl = false; };
    const lend = (/** @type {boolean} */ back) => {
      for (const [id, whole, cut] of k === 0 ? s.lent : []) { const x = line(ch, id); if (x && x.end === (back ? cut : whole)) x.end = back ? whole : cut; }
    };
    if (k > 0) {
      const o = line(ch, s.items[k - 1].id);
      s.items[k].over = mark;
      // Of the speech ahead, what is enough for the lines that have a part of their own now.
      const found = sharedAhead(s, s.items[k].at, 0);
      if (found) { s.phrases = found.phrases; s.stopped = found.stopped; }
      place(ch, typing); sort(ch);
      c.ovl = mark || !!s.items[k + 1]?.over;
      if (mark) o.ovl = true; else release(o);
    } else if (mark) {
      lend(true);
      const mine = laid.get(c.id), typed = c.id === typing || latest?.id === c.id && timed(c, latest.range), shared = all.some(o => together(o, c));
      c.ovl = true;
      if (!timed(c, mine?.now)) laid.delete(c.id); else mine.on = true;
      // Gone back, the speech ahead was meant for it; what was said at once is behind, with the line before it.
      if (near && near.start < c.start && !shared && !(k === 0 && s.items.length > 1) && (timed(c, mine?.was) || typed && s?.items[k]?.ahead)) {
        laid.set(c.id, { on: true, near: near.id, was: span(c), now: span(near), stretch: k < 0 ? undefined : keep(ch) });
        [c.start, c.end] = span(near);
        if (k === 0) delete stretches[ch];
        sort(ch);
      } else if (near && !shared) laid.set(c.id, { on: true, near: near.id });
      for (const o of partners()) o.ovl = true;
    } else {
      const mine = laid.get(c.id), were = partners();
      c.ovl = false;
      if (mine) mine.on = false;
      if (timed(c, mine?.now)) {
        [c.start, c.end] = mine.was;
        if (mine.stretch && c.id === typing) stretches[ch] = mine.stretch;
        sort(ch);
      }
      for (const o of were) release(o);
      lend(false);
    }
    return undo;
  }

  // The page may ask before it has said that this channel is heard.
  const upcoming = () => { const ch = goesTo(); return played[ch] ? about(ch, moment(ch)) : null; };
  hearing();
  return {
    hearing, went, goesTo, open, endOf, more, settle, finish, move, overlap, keep, restore,
    /** Whether other channels are heard than it was told. */
    changed: () => channels().join() !== Object.keys(played).join(),
    /** Playing got to t. @param {number} t */
    reached(t) { reach = playedTo = t; },
    /** A line is about to be deleted; only one where the sound stands can be typed anew. @param {Line} c @param {string} ch */
    deleting(c, ch) { const t = now(); gone = t > c.start - 2 && t < c.end + 1 ? { ch, id: c.id, range: span(c), t } : null; },
    /** Whether speech after that line was heard out and has no line yet: the next words are no longer about that line. @param {Line} c */
    past(c) {
      const ch = goesTo(), t = now();
      return !!played[ch] && HEARD.without(hears(ch, { t, playing: false }, { from: c.end }), taken(ch, c.end, t)).some(([, e]) => e < t);
    },
    /** Another case is on the page. */
    forget() { stretches = {}; latest = gone = null; laid.clear(); },
    /** The line finished last. */
    get latest() { return latest; },
    /** The time the next line would get. @returns {Range | undefined} */
    next() {
      const old = deleted();
      if (old) return old.range;
      const found = upcoming(), s = found?.again;
      return s ? HEARD.share(s.phrases, sizes(s, undefined, true), sharing(s)).pop() : found ? HEARD.share(found.list, [0], { ahead: found.ahead })[0] : undefined;
    },
    /** The last turn of what it would be about. @returns {Range | undefined} */
    lastTurn() { const found = upcoming(); return found ? HEARD.share(found.again?.phrases || found.list, [0])[0] : undefined; },
  };
}
const api = { create };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRTyped = api;
})(typeof self !== 'undefined' ? self : this);
