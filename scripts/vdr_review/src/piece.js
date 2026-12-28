// @ts-check
// 只播放一段：逐字稿的一句、波形上點的一段，或剛聽到的聲音。到結尾就停；「重複」開著就從頭再播。
// One piece of the sound played by itself: a line of the transcript, a part picked above the waveforms, or what was just
// heard. At its end playback stops or, while "Repeat" is on, begins the piece again. Nothing here changes the case.
(function (/** @type {any} */ root) {
'use strict';
/** @typedef {{ start: number, end: number }} Line */
/** @typedef {[number, number][]} Parts Ordered intervals of one subtitle in recording seconds. */
/** What is played: a line by its id, or one of the two that are no line. @typedef {number | 'part' | 'just'} What */
const PART = /** @type {const} */ ('part'), JUST = 'just';
// Transcription tools give some subtitles a moment instead of a length: the same start and end, for which 0.1 s is put in (srt.js), or less
// than it takes to say one syllable. The words are somewhere around that moment, so room for a short sentence is heard on both sides of it.
const SYLLABLE = 0.2, ROOM = 2;
/** What is heard on either side of such a line; times are kept to the millisecond. @param {Line} line */
const around = line => line.end - line.start < SYLLABLE - 0.0005 ? ROOM : 0;
/** Where playback begins for a line: a little before it. @param {Line} line */
const before = line => Math.max(0, line.start - (around(line) || 0.15));
/** Where it ends by itself. @param {Line} line */
const after = line => line.end + around(line);
/**
 * end: the length of the recording. line: a line listed now, as it is now. heard: what to repeat when no piece is being played.
 * jump: goes there and leaves the line being typed open; stepped: whether the player is where such a jump led.
 * play: starts playing. changed: "Repeat" is on, or no longer.
 * @param {{ au: any, end: number, line: (id: any) => Line | undefined, heard: () => number[], jump: (t: number) => void,
 *   stepped: (t: number) => boolean, play: () => void, changed: (repeating: boolean) => void }} page
 */
function create({ au, end, line, heard, jump, stepped, play, changed }) {
  const limit = end - 0.05, now = () => au.currentTime || 0;
  let what = /** @type {What | null} */ (null), from = 0, to = /** @type {number | null} */ (null);   // no `to`: playing goes on
  let early = false;                  // a step back made the line begin at `from`, before its own start
  let repeat = false, whole = false;  // whole: the piece has been heard to its end
  let parts = /** @type {Parts | null} */ (null), part = 0;
  let last = /** @type {{ what: What | null, from: number, early: boolean, to: number, parts: Parts | null } | null} */ (null), timer = /** @type {any} */ (0);
  const isPart = () => typeof what === 'string';
  /** A line begins at its own start, which may be corrected while it is heard; null when it is gone. @returns {number | null} */
  function begin() {
    if (parts || isPart()) return from;
    const c = line(what), own = c ? before(c) : null;
    return own != null && early ? Math.min(from, own) : own;
  }
  /** Playing goes on, and nothing is repeated. */
  function free() {
    clearTimeout(timer);
    to = what = parts = null; whole = false;
    if (repeat) { repeat = false; changed(false); }
  }
  /** Goes to a piece, which then ends by itself. @param {What} id @param {number} start @param {number} stop */
  function take(id, start, stop) {
    clearTimeout(timer);
    parts = null; what = id; from = start; early = false; to = Math.min(stop, limit); whole = false; au.currentTime = start;
  }
  /** A cut is an explicit seek in the original recording. Never use the silence detector to find the next part.
   * @param {Parts} ranges @param {number} index */
  function hear(ranges, index) {
    parts = ranges; part = index;
    from = ranges[index][0]; to = Math.min(ranges[index][1], limit);
    jump(from);
    // A short part can finish before the next timeupdate, including on a seek while already playing.
    clearTimeout(timer);
    if (!au.paused) timer = setTimeout(check, 0);
  }
  /** The selected line was replaced or its timing settled. Do not repeat a stale set of intervals. */
  function forgetParts() {
    if (last?.parts) last = null;
    if (parts) { free(); au.pause(); }
  }
  /**
   * At the end it stops, or begins again and answers true. The browser tells the position only about four times a second,
   * which is up to two seconds of sound at 8×, so the last stretch is timed.
   */
  function check() {
    clearTimeout(timer);
    if (to == null) return false;
    if (parts && (au.paused || au.seeking)) return false;
    const left = (to - au.currentTime) / (au.playbackRate || 1);
    if (left > 0.005) { if (left < 0.5 && !au.paused) timer = setTimeout(check, left * 1000); return false; }
    if (parts && line(what) && (part + 1 < parts.length || repeat)) {
      hear(parts, (part + 1) % parts.length);
      return true;
    }
    const back = repeat && !parts ? begin() : null;
    if (back == null) { last = { what, from, early, to, parts }; free(); au.pause(); return false; }
    if (!early) from = back;
    if (!isPart()) to = Math.min(after(/** @type {Line} */ (line(what))), limit);
    whole = true; jump(back);
    return true;
  }
  return {
    take, free, check, forgetParts,
    /** @param {number} id @param {Parts} ranges */
    listen(id, ranges) {
      if (!ranges.length) return;
      what = id; whole = early = false; hear(ranges, 0);
    },
    /** One-based part number, or zero for ordinary listening. @param {number} id */
    partOf: id => parts && id === what ? part + 1 : 0,
    /** After a jump of the player: one away from the piece ends it and its repeating, a step back before it makes it begin there. */
    moved() {
      if (to == null) return;
      const t = now(), own = begin() ?? 0, step = stepped(t);
      if (parts) {
        if (t < from - 0.001 || t >= to) free();
        return;
      }
      if (t >= to || !step && t < own - 0.3) free();
      else if (step && t < own) { from = t; early = true; }
    },
    /** "Repeat". Switched off, listening goes on as it did before: a part or a line still ends at its end. */
    toggle() {
      if (repeat) { repeat = false; if (au.paused || what === JUST) free(); changed(false); return; }
      if (to == null) {
        // The piece that has just ended is heard again; otherwise the sound just heard.
        if (last && Math.abs(now() - last.to) < 0.6 && (typeof last.what === 'string' || line(last.what))) ({ what, from, early, to, parts } = last);
        else { const [a, b] = heard(); what = JUST; from = Math.max(0, a - 0.3); early = false; to = Math.min(b + 0.3, limit); }
        if (parts) hear(parts, 0);
        else { whole = true; jump(/** @type {number} */ (begin())); }
      }
      repeat = true; changed(true);
      if (au.paused) play();
    },
    /** A new line is typed: the line being played goes on past its end, a part of the sound still ends. */
    typing() { if (parts) free(); else if (!isPart() && !repeat) to = null; },
    /** Another choice of channels: a line that is repeated and not listed any more goes on as the same time on the others. */
    relisted() { forgetParts(); if (repeat && !isPart() && !line(what)) what = PART; },
    /** Whether this line is being played by itself. @param {number} id */
    plays: id => !parts && id === what && !au.paused && to != null,
    /** Whether a part is being played, or has just ended. */
    inPart: () => what === PART && to != null || last?.what === PART && Math.abs(now() - last.to) < 0.6,
    /** The piece being repeated, once it has been heard: what is typed then is about all of it. */
    replay: () => repeat && whole && !parts && to != null ? { from: begin() ?? from, to } : null,
    get bounded() { return to != null; },
    get repeating() { return repeat; },
  };
}
const api = { create, around, before, after, PART };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRPiece = api;
})(typeof self !== 'undefined' ? self : this);
