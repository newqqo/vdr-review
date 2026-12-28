// @ts-check
// 逐字稿句子的編輯：分割、合併、依標點或聲音拆句、抽出、補覆誦、疊話、修剪，覆誦與原句的關係，以及復原時改了什麼。
// 只改句子本身；按鈕、選取、訊息與存檔在 editor.js。可在 Node 載入。
// What an edit does to the lines of the transcript: splitting, joining, taking words out, readbacks, two people at once, silence cut
// off, the link from a readback to its line, and what a step back changed. Only the lines: the buttons, the selection, the messages
// and saving are in editor.js. Loads in Node.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && !!module.exports;
/** @type {typeof import('./heard.js')} */
const HEARD = inNode ? require('./heard.js') : root.VDRHeard;
/** @type {typeof import('./speakers.js')} */
const SPEAKERS = inNode ? require('./speakers.js') : root.VDRSpeakers;
/**
 * @typedef {{ id: number, start: number, end: number, spk: string, text: string, st: number, ovl: boolean, repOf?: number, [more: string]: any }} Line
 * @typedef {{ env: ArrayLike<number>, rate: number }} Sound the level of a channel, so many values a second
 */
/** The level from which a value counts as sound. */
const LOUD = 64;

/** A new line. The order of the names is the one in the case file. @param {number} id @param {Record<string, any>} own @returns {Line} */
const blank = (id, own) => ({ id, start: 0, end: 0, spk: '', text: '', orig: '', origNo: null, st: 0, ovl: false, ...own });
/** What a line made out of an imported one keeps of it: where that one came from. @param {Line} c */
function origin(c) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const key of ['srt_source', 'srt_range', 'srt_parts', 'timing_origin', 'repetition_review', 'repetition_origin']) if (Object.hasOwn(c, key)) out[key] = c[key];
  return { ...out, orig: c.orig, origNo: c.origNo };
}
/** The number of its speaker that a transcriber gave the line, for a part that is still said by the same one. @param {Line} c */
function numberOf(c) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const key of ['srt_speaker', 'srt_speaker_group']) if (Object.hasOwn(c, key)) out[key] = c[key];
  return out;
}
/**
 * One of the lines that take the place of another. The first is still that line, with its speaker and what it reads back; who said
 * the others is not known. @param {Line} c @param {number} k @param {() => number} nextId @param {{ start: number, end: number, text: string, ovl: boolean }} own
 * @returns {Line}
 */
const partOf = (c, k, nextId, { start, end, text, ovl }) => ({ id: k ? nextId() : c.id, ...(!k && c.repOf ? { repOf: c.repOf } : {}), start, end,
  spk: k ? '' : c.spk, text, ...origin(c), ...(k ? {} : numberOf(c)), st: c.st, ovl });

// ---- 文字 ----
// A full stop ends a sentence as well where a space and a letter follow a word: not in 10.5, No. 1 or Capt. Lee.
const STOP = /(\p{L}{2,}[\p{L}\d]*|\d)\.(?=\s+\p{L})/gu, SHORT = /^(?:no|nos|mr|mrs|ms|dr|capt|st|approx|vs|etc|dept|ref)$/i;
const WIDE = /[\u3001-\u3003\u3008-\u3011\u3014-\u301f\u30fb\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/;   // full-width punctuation
/** The sentences of a text, each with the marks after it; marks before the first word belong to it, so nothing is lost. @param {string} text */
const sentences = text => text.replace(STOP, (all, word) => SHORT.test(word) ? all : word + '.\0').split('\0')
  .flatMap(part => part.match(/^[。．？?！!]*[^。．？?！!]*[。．？?！!]*|[^。．？?！!]+[。．？?！!]*/g) || []).map(x => x.trim()).filter(Boolean);
/** Two texts as one, without a space beside a full-width comma or full stop: a sentence split there and put together again is as it was. @param {string} a @param {string} b */
const asOne = (a, b) => (a + (WIDE.test(a.slice(-1)) || WIDE.test(b.slice(0, 1)) ? '' : ' ') + b).trim();
/** The nearest place, up to eight characters away, after a space or a mark. @param {string} text @param {number} at */
function nearBreak(text, at) {
  const BREAK = /[\s。．.，,、？?！!；;：:]/;
  if (at <= 0 || at >= text.length || BREAK.test(text[at - 1]) || BREAK.test(text[at])) return at;
  for (let d = 1; d <= 8; d++) {
    if (at + d <= text.length && BREAK.test(text[at + d - 1])) return at + d;
    if (at - d > 0 && BREAK.test(text[at - d - 1])) return at - d;
  }
  return at;
}
/**
 * The cursor says where: only inside a word of letters written together it moves to the nearer end of the word, and a comma or
 * full stop right after it stays with what was said before. @param {string} text @param {number} at
 */
function wordEnd(text, at) {
  const word = /[\p{Script=Latin}\p{N}'’-]/u;
  if (at <= 0 || at >= text.length) return at;
  let a = at, b = at;
  if (word.test(text[at - 1]) && word.test(text[at])) {
    while (a > 0 && word.test(text[a - 1])) a--;
    while (b < text.length && word.test(text[b])) b++;
    if (a > 0 && (at - a < b - at || b >= text.length)) b = a;
  }
  while (b < text.length && /[。．.，,、？?！!；;：:]/.test(text[b])) b++;
  return b;
}
/** Upper or lower case and the width of letters make no difference in a name. @param {string} name */
const plain = name => name.normalize('NFKC').trim().toLowerCase();
/** The speaker of the list with this name. @param {string} name @param {string[]} speakers */
const known = (name, speakers) => speakers.find(x => plain(x) === plain(name));
/** A text that begins with one of the speakers and a colon: who that is and what was said. @param {string} text @param {string[]} speakers @returns {{ spk: string, text: string } | null} */
function saidBy(text, speakers) {
  const [, name, said] = /^([^：:]+)[：:]\s*(\S[^]*)$/.exec(text) || [], spk = name && known(name, speakers);
  return spk ? { spk, text: said } : null;
}
/** Where a text is to be cut: at the cursor, or near the middle when there is none. @param {string} text @param {number | null} cursor */
const cutAt = (text, cursor) => cursor == null ? nearBreak(text, Math.floor(text.length / 2)) : wordEnd(text, cursor);

// ---- 一句變成幾句 ----
/** Cuts a line at a place in its text and a time: it keeps the first part, the second is returned. @param {Line} c @param {number} at @param {number} time @param {() => number} nextId @returns {Line} */
function split(c, at, time, nextId) {
  const text = c.text || '', rest = { id: nextId(), start: time, end: c.end, spk: c.spk, text: text.slice(at).trim(), ...origin(c), ...numberOf(c), st: c.st, ovl: c.ovl };
  c.text = text.slice(0, at).trim(); c.end = time;
  return rest;
}
/** A line for each sentence, the time shared out by their length; null for a single one. @param {Line} c @param {() => number} nextId */
function bySentence(c, nextId) {
  const parts = sentences(c.text || ''), all = parts.reduce((n, x) => n + x.length, 0);
  if (parts.length < 2) return null;
  let from = c.start;
  return parts.map((text, k) => {
    const start = from;
    from = k === parts.length - 1 ? c.end : start + (c.end - c.start) * text.length / all;
    return partOf(c, k, nextId, { start, end: from, text, ovl: c.ovl });
  });
}
/**
 * A line for each stretch of sound of at least 0.2 s, 0.15 s of silence apart, from a little before the line to a little after it but
 * not into its neighbours. The sentences go to them in turn, what is left over to the last.
 * @param {Line} c @param {Line[]} others @param {Sound} sound @param {number} end the end of the period @param {() => number} nextId
 * @returns {{ count: number, sentences: number, lines: Line[] | null }} no lines when there is only one stretch
 */
function bySound(c, others, { env, rate }, end, nextId) {
  const before = others.reduce((m, o) => o.end <= c.start + 0.05 ? Math.max(m, o.end) : m, c.start - 0.6);
  const after = others.reduce((m, o) => o.start >= c.end - 0.05 ? Math.min(m, o.start) : m, c.end + 0.8);
  const to = Math.min(env.length - 1, Math.ceil(after * rate)), pause = Math.round(0.15 * rate), least = Math.round(0.2 * rate);
  /** @type {[number, number][]} */
  const found = [];
  let first = -1, last = -1;
  const close = () => { if (first >= 0 && last - first + 1 >= least) found.push([first, last]); first = -1; };
  for (let k = Math.max(0, Math.floor(before * rate)); k <= to; k++) {
    if (env[k] > LOUD) { if (first < 0) first = k; last = k; }
    else if (first >= 0 && k - last > pause) close();
  }
  close();
  const said = sentences(c.text || '');
  if (found.length < 2) return { count: found.length, sentences: said.length, lines: null };
  const lines = found.map(([a, b], k) => partOf(c, k, nextId, { start: Math.max(0, a / rate - 0.1), end: Math.min(end, (b + 1) / rate + 0.15), text: '', ovl: false }));
  said.forEach((x, k) => { const line = lines[Math.min(k, lines.length - 1)]; line.text = asOne(line.text, x); });
  return { count: found.length, sentences: said.length, lines };
}
/**
 * Takes the selected words out of a line, or those before the cursor, as a line of their own from `now`; null when there are none.
 * It ends before the next line, after 1.5 s at the latest. @param {Line} c @param {[number, number]} selected @param {number} now @param {Line[]} others
 * @param {number} end the end of the period @param {() => number} nextId @returns {Line | null}
 */
function extract(c, [from, to], now, others, end, nextId) {
  const text = c.text || '';
  if (from === to) from = 0;
  const piece = text.slice(from, to).trim();
  if (!piece) return null;
  const start = Math.min(now, Math.max(0, end - 0.4)), next = [c, ...others].reduce((m, o) => o.start > start ? Math.min(m, o.start) : m, start + 2.5);
  const until = Math.min(end, Math.max(start + 0.4, Math.min(start + 1.5, next)));
  c.text = (text.slice(0, from) + text.slice(to)).replace(/^[\s。，、]+/, '').trim();
  // The first words, said before the rest: the line begins after them.
  if (c.start < until && now < c.start + 0.05 && from === 0) c.start = Math.min(c.end - 0.1, Math.max(c.start, until));
  return { id: nextId(), start, end: until, spk: '', text: piece, ...origin(c), st: c.st, ovl: false };
}
/** The same words said back: from `now` when that is inside the line, which then ends there, or shortly after it; otherwise right after it. @param {Line} c @param {number} now @param {number} end @param {() => number} nextId */
function readback(c, now, end, nextId) {
  const long = Math.max(0.8, c.end - c.start), inside = now > c.start + 0.1 && now < c.end;
  const start = Math.min(inside || now >= c.end && now <= c.end + 4 ? now : c.end, end - 0.1);
  if (inside) c.end = now;
  return blank(nextId(), { start, end: Math.min(end, start + long), text: c.text || '', repOf: c.id });
}
/**
 * An empty line for what was said just before this one: from the end of the line listed above it, two seconds earlier at the most.
 * @param {Line} c @param {Line | undefined} over the line above @param {() => number} nextId @returns {Line}
 */
function above(c, over, nextId) {
  const start = Math.max(0, c.start - 2, Math.min(over ? over.end : 0, c.start - 0.1), over ? Math.min(over.start, c.start) : 0);
  return blank(nextId(), { start, end: Math.max(c.start, start + 0.1) });
}
/** Somebody else at the same time. @param {Line} c @param {() => number} nextId @returns {Line} */
function overlap(c, nextId) {
  c.ovl = true;
  return { id: nextId(), start: c.start, end: c.end, spk: '', text: '', ...origin(c), st: c.st === 1 ? 1 : 0, ovl: true };
}
/**
 * A line is to begin at `now`. Past its end, or further before it than the line is long and more than 5 s, that is another place:
 * the whole line goes there. Otherwise only its start moves.
 * @param {Line} c @param {number} now @param {number} end the end of the period @returns {boolean} whether the whole line has moved
 */
function startAt(c, now, end) {
  const long = c.end - c.start, whole = now > c.end - 0.1 || c.start - now > Math.max(5, long);
  c.start = Math.min(now, end - 0.1);
  if (whole) c.end = Math.min(end, c.start + Math.max(0.1, long));
  return whole;
}
/** The start and end brought to the first and last sound inside the line; false when there is none. @param {Line} c @param {Sound} sound */
function trim(c, { env, rate }) {
  let first = -1, last = -1;
  for (let k = Math.floor(c.start * rate); k <= Math.ceil(c.end * rate); k++) if (env[k] > LOUD) { if (first < 0) first = k; last = k; }
  if (first < 0) return false;
  c.start = Math.max(c.start, first / rate - 0.15); c.end = Math.min(c.end, last / rate + 0.3);
  return true;
}

// ---- 合併與覆誦 ----
/** @param {Record<string, Line[]>} state */
const readLinks = state => new Map(Object.values(state).flat().filter(c => c.repOf).map(c => [c.id, c.repOf]));
/** A line and all that it reads back, over any number of lines. @param {Record<string, Line[]>} state @param {number | undefined} id */
function readChain(state, id) {
  const links = readLinks(state), chain = new Set();
  for (; id && !chain.has(id); id = links.get(id)) chain.add(id);
  return chain;
}
/** The subtitles that a line was made of. @param {Line} c @param {(seconds: number) => string} utc */
function sourceParts(c, utc) {
  if (Array.isArray(c.srt_parts)) return c.srt_parts;
  if (!c.srt_source) return [];
  return [{ srt_source: c.srt_source, orig: c.orig, origNo: c.origNo, srt_range: c.srt_range, source_start_utc: utc(c.start), source_end_utc: utc(c.end) }];
}
/**
 * Puts the words, the time and the sources of `gone`, the line after `keep`, into `keep`; it is not taken out of its list here.
 * @param {Line} keep @param {Line} gone @param {Record<string, Line[]>} state @param {(seconds: number) => string} utc
 */
function join(keep, gone, state, utc) {
  const st = Math.max(keep.st, gone.st) >= 2 ? 2 : HEARD.draft(keep) || HEARD.draft(gone) ? 0 : 1;
  const parts = sourceParts(keep, utc).concat(sourceParts(gone, utc));
  if (parts.length) keep.srt_parts = parts;
  if (!keep.srt_source && gone.srt_source) keep.srt_source = gone.srt_source;
  keep.text = asOne((keep.text || '').trim(), (gone.text || '').trim());
  keep.end = Math.max(keep.end, gone.end);
  keep.st = st;
  if (SPEAKERS.rank(gone) > SPEAKERS.rank(keep)) SPEAKERS.take(keep, gone);
  if (gone.ovl) keep.ovl = true;
  if (!keep.repOf && gone.repOf && !readChain(state, gone.repOf).has(keep.id)) keep.repOf = gone.repOf;
  if (gone.repetition_review) keep.repetition_review ??= gone.repetition_review;   // still to be looked at
  if (gone.orig && gone.orig !== keep.orig) keep.orig = (keep.orig ? keep.orig + ' ｜ ' : '') + gone.orig;
}
/**
 * Lines that read back one that is gone: they read back the line that took its place, or are marked as having lost it.
 * @param {Record<string, Line[]>} state @param {Set<number>} gone @param {Line | null} instead
 * @param {(ch: string, lines: Line[]) => void} changing told of the lines of a channel before they change
 */
function relink(state, gone, instead, changing) {
  const chain = instead ? readChain(state, instead.id) : new Set();   // no line reads itself back
  for (const [ch, lines] of Object.entries(state)) {
    const linked = lines.filter(c => gone.has(/** @type {number} */(c.repOf)));
    if (!linked.length) continue;
    changing(ch, lines);
    for (const c of linked) {
      if (instead && !chain.has(c.id)) { c.repOf = instead.id; continue; }
      if (!instead) c.repetition_review = { previous_id: c.repOf, reason: 'deleted' };
      delete c.repOf;
    }
  }
}

// ---- 復原 ----
/**
 * What a step back changed, when it was one line: the name of what to say, and that line as it is now, or as it was when it is gone; or
 * how many lines, when it was the speaker of several. @param {Line[]} before @param {Line[]} after @returns {[string, Line | null, number?]}
 */
function undone(before, after) {
  const was = new Map(before.map(c => [c.id, c])), now = new Set(after.map(c => c.id)), gone = before.filter(c => !now.has(c.id)), back = after.filter(c => !was.has(c.id));
  if (gone.length + back.length === 1) return gone.length ? ['undoneLine', gone[0]] : ['undoneDelete', back[0]];
  if (gone.length) return ['undone', null];
  /** @type {[string, (c: Line) => any][]} */
  const parts = [['undoneText', c => c.text || ''], ['undoneTimes', c => c.start + '|' + c.end], ['undoneSpeaker', c => c.spk || ''],
    ['undoneMark', c => [HEARD.mark(c), !!c.ovl, c.repOf || 0].join()]];
  const old = (/** @type {Line} */ c) => /** @type {Line} */(was.get(c.id)), changed = after.filter(c => was.has(c.id) && parts.some(([, part]) => part(c) !== part(old(c))));
  const what = changed.length && parts.find(([, part]) => part(changed[0]) !== part(old(changed[0])));
  if (!what) return ['undone', null];
  if (changed.length === 1) return [what[0], changed[0]];
  return what[0] === 'undoneSpeaker' && changed.every(c => parts.every(([key, part]) => key === what[0] || part(c) === part(old(c)))) ? ['undoneSpeakers', null, changed.length] : ['undone', null];
}

const api = { blank, sentences, known, saidBy, cutAt, split, bySentence, bySound, extract, readback, above, overlap, startAt, trim, join, relink, undone };
if (inNode) module.exports = api; else root.VDRLines = api;
})(typeof window !== 'undefined' ? window : globalThis);
