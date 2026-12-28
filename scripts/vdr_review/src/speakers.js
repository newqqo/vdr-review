// @ts-check
// 轉錄軟體分出的講者：讀 TXT 裡的講者編號、對到同一份轉錄的字幕，以及把同一個編號的句子一起標成真正的講者。
// 句子跟著它的編號走，直到有人單獨改它的講者。只處理資料，可在 Node 載入。
// The speakers that a transcriber tells apart: the numbers in its TXT, the subtitles of the same transcription that they belong to, and
// naming all lines of a number at once. A line follows its number until somebody gives it a speaker of its own. Data only; loads in Node.
(function (/** @type {any} */ root) {
'use strict';
/**
 * @typedef {{ ms: number, who: string, text: string }} Said a line of the TXT: its start in the transcribed audio and who says it, '' when that is not known
 * @typedef {{ spk: string, srt_speaker?: string, srt_speaker_group?: string, [more: string]: any }} Line
 *   srt_speaker: what the transcriber called the speaker, kept as it was. srt_speaker_group: the number that the line follows, as it is
 *   shown until somebody names it; gone once the line has a speaker of its own.
 */

// ---- TXT ----
const SAID = /^\s*\[(\d+):(\d{2}):(\d{2})(?:[.,](\d{1,3}))?\]\s*([^:：]{1,200})[:：](.*)$/, TIMED = /^\s*\[\d+:\d{2}:\d{2}[^\]]*\]/;
/**
 * Its lines, such as "[00:00:03.960] Guest-1: Steady." A row without a time goes on with the line before. A time without a speaker is
 * of a transcription that did not tell them apart, where words before a colon are no name: it has none. @param {string} text @returns {Said[]}
 */
function parse(text) {
  const said = /** @type {Said[]} */ ([]);
  for (const row of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    const m = SAID.exec(row);
    if (m) said.push({ ms: ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +(m[4] || '').padEnd(3, '0'), who: /^\s*unknown\s*$/i.test(m[5]) ? '' : m[5].trim(), text: m[6].trim() });
    else if (TIMED.test(row)) return [];
    else if (said.length && row.trim()) said[said.length - 1].text += '\n' + row.trim();
  }
  return said;
}
/**
 * The line of the TXT for each subtitle: it begins at the same millisecond, and has the same words where several do.
 * @param {Said[]} said @param {{ s: number, text: string }[]} cues `s` in seconds of the same audio
 * @returns {(Said | null)[] | null} null when the two are not of one transcription. One has the same lines in both of its files, apart
 *   from those deleted since; another shares hardly any.
 */
function fit(said, cues) {
  const key = (/** @type {number} */ ms, /** @type {string} */ text) => ms + ' ' + text.replace(/\s+/g, ''), exact = new Map(), alone = new Map();
  for (const x of said) {
    if (!exact.has(key(x.ms, x.text))) exact.set(key(x.ms, x.text), x);
    alone.set(x.ms, alone.has(x.ms) ? null : x);
  }
  let same = 0;
  const found = cues.map(({ s, text }) => {
    const ms = Math.round(s * 1000), match = exact.get(key(ms, text));
    if (match) same++;
    return match || alone.get(ms) || null;
  });
  return same && same * 2 >= Math.min(said.length, cues.length) ? found : null;
}
/**
 * What the speakers of a TXT are called. Guest-1 is nobody's name: it becomes a number, with the channel, for speaker 1 of another channel
 * is somebody else. A real name stays. @param {Iterable<string>} labels @param {string} channel @param {(number: number) => string} numbered
 * @param {Set<string>} taken the groups of other transcriptions: the numbers begin again in each
 * @returns {Map<string, { spk: string, srt_speaker: string, srt_speaker_group: string }>}
 */
function names(labels, channel, numbered, taken) {
  const all = [...new Set(labels)].filter(Boolean);
  for (let turn = 1; ; turn++) {
    const out = new Map(all.map(who => {
      const n = /^(?:guest|speaker|講者|讲者|说话人|話者)[\s_-]*(\d{1,6})$/i.exec(who)?.[1];
      const group = channel + ' ' + (n ? numbered(+n) : who) + (turn > 1 ? ' (' + turn + ')' : '');
      return [who, { spk: n ? group : who, srt_speaker: who, srt_speaker_group: group }];
    }));
    if (![...out.values()].some(x => taken.has(x.srt_speaker_group))) return out;
  }
}

// ---- 句子的講者 ----
/** Shown by its number only: nobody has said yet who it is. @param {Line} c */
const unnamed = c => !!c.spk && c.spk === c.srt_speaker_group;
/** The lines that follow the same number, this one among them; none when it follows none. @param {Line} c @param {Line[]} lines */
const group = (c, lines) => c.srt_speaker_group ? lines.filter(x => x.srt_speaker_group === c.srt_speaker_group) : [];
/** The speaker of this line alone, which no longer follows its number. @param {Line} c @param {string} spk */
function setOne(c, spk) { c.spk = spk; delete c.srt_speaker_group; }
/** The speaker of all lines of a number. Cleared, they are shown by the number again. @param {Line[]} lines @param {string} spk */
function setAll(lines, spk) { for (const c of lines) c.spk = spk || c.srt_speaker_group || ''; }
/** Which of two speakers says more: a name, a number, nothing. @param {Line} c */
const rank = c => !c.spk ? 0 : unnamed(c) ? 1 : 2;
/** The channel and the speaker of a line; a number has the channel in it already. @param {string} channel @param {Line} c */
const onChannel = (channel, c) => [unnamed(c) && c.spk.startsWith(channel + ' ') ? '' : channel, c.spk].filter(Boolean).join(' ');
/** Gives a line the speaker of another, and the number that one follows. @param {Line} to @param {Line} from */
function take(to, from) {
  to.spk = from.spk;
  if (from.srt_speaker != null) to.srt_speaker = from.srt_speaker;
  if (from.srt_speaker_group != null) to.srt_speaker_group = from.srt_speaker_group; else delete to.srt_speaker_group;
}

const api = { parse, fit, names, unnamed, group, setOne, setAll, rank, onChannel, take };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRSpeakers = api;
})(typeof self !== 'undefined' ? self : this);
