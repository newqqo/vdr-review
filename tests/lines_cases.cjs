'use strict';
// Fixed Node entry point for test_vdr_lines.py: what the buttons of a line do to the transcript (lines.js). Invented lines and sound.
const path = require('node:path');
const L = require(path.resolve(__dirname, '../scripts/vdr_review/src/lines.js'));
const RATE = 20, LOST = { previous_id: 7, reason: 'deleted' }, FILE = { name: 'made.srt', sha256: 'a' }, OTHER = { name: 'other.srt', sha256: 'b' };
const line = (id, start, end, text, more = {}) => ({ id, start, end, spk: 'A', text, orig: '', origNo: null, st: 1, ovl: false, ...more });
/** Numbers for new lines, and how many were taken. */
const numbers = (from = 50) => { const next = () => from++; next.used = () => from - 50; return next; };
/** A level with sound in the given ranges of seconds. */
function sound(length, ...ranges) {
  const env = new Uint8Array(length * RATE);
  for (const [a, b, level = 180] of ranges) env.fill(level, Math.round(a * RATE), Math.round(b * RATE));
  return { env, rate: RATE };
}
const round = v => JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));
/** Start, end and text of lines. */
const brief = lines => round(lines.map(c => [c.start, c.end, c.text]));
const utc = s => 'at ' + s;

const cases = {
  sentences() {
    return ['左舵十度。右滿舵！好？', 'Midships. Steady so. ', 'No. 1 tug, stop. Capt. Lee is here.', 'Now 10.5 knots. Coming to 0.8. OK?', '。先停', '，，', '', 'one two']
      .map(L.sentences);
  },
  cut() {
    const at = (text, ...cursors) => cursors.map(k => text.slice(0, L.cutAt(text, k)) + '|' + text.slice(L.cutAt(text, k)));
    return {
      // The cursor stays where it is among characters, and goes to the nearer end of a word written with letters.
      characters: at('左舵十度右滿舵', 4), word: at('hard a port now', 6, 8, 9, 13), first: at('steady', 2), last: at('all stop', 6),
      mark: at('左舵十度，右滿舵', 4), ends: ['abc', '好'].map(t => [L.cutAt(t, 0), L.cutAt(t, t.length)]),
      // Without a cursor: near the middle, after a space or a mark when there is one within eight characters.
      middle: at('stand by the engine', null), early: at('好，左舵十度右滿舵', null), none: at('左舵十度右滿舵把定', null),
    };
  },
  speaker() {
    const names = ['Captain', 'Pilot', '船長', 'VTS'], by = text => L.saidBy(text, names);
    return { named: ['Captain: hard to port', ' captain ： hard to port', '船長：左舵：十度', 'ＶＴＳ:go ahead'].map(by),
      // Nobody of the list, nothing said after it, or no colon.
      none: ['Mate: aye', 'Captain:', 'Captain, hard to port', 'At 12:30 we go', ': aye', ''].map(by) };
  },
  begins() {
    const to = (now, start = 10, end = 12) => { const c = line(3, start, end, 'aye'), whole = L.startAt(c, now, 100); return [whole, c.start, c.end]; };
    return { inside: to(11), before: to(7), far: to(4), long: to(4, 10, 20), further: to(4, 20, 30), after: to(15), edge: to(11.95), last: round(to(99.95)) };
  },
  above() {
    const c = line(3, 10, 12, 'aye', { spk: '船長', ovl: true, repOf: 1 }), next = numbers(), put = (over, own = c) => brief([L.above(own, over, next)])[0].slice(0, 2);
    return { gap: put(line(2, 5, 9, 'x')), wide: put(line(2, 1, 3, 'x')), touching: put(line(2, 5, 10, 'x')), across: put(line(2, 5, 14, 'x')), same: put(line(2, 10, 11, 'x')),
      first: put(undefined), early: put(undefined, line(3, 0.5, 2, 'aye')), zero: put(undefined, line(3, 0, 2, 'aye')), blank: L.above(c, undefined, numbers()) };
  },
  split() {
    const c = line(3, 10, 16, '左舵十度。 右滿舵', { spk: '船長', srt_source: FILE, srt_range: [10, 16], orig: 'x', origNo: 7, st: 2, ovl: true, repOf: 1 }), next = numbers();
    const rest = L.split(c, 5, 13, next);
    return { first: c, rest, keys: Object.keys(rest), used: next.used() };
  },
  parts() {
    const next = numbers(), c = line(3, 10, 20, '左舵十度。好。右滿舵右滿舵', { spk: '船長', repOf: 1, origNo: 7, timing_origin: { reason: 'x' } });
    return { parts: round(L.bySentence(c, next)), used: next.used(), single: [L.bySentence(line(4, 1, 2, '好。'), next), L.bySentence(line(4, 1, 2, ''), next)], after: next.used() };
  },
  sound() {
    const next = numbers(), c = line(3, 10, 16, '左舵。右舵。把定。', { spk: '船長', repOf: 1, ovl: true });
    const by = (level, others = [], text = c.text) => { const r = L.bySound({ ...c, text }, others, level, 30, next); return [r.count, r.sentences, r.lines && brief(r.lines)]; };
    const voices = sound(30, [10.2, 11.5], [12, 13], [13.5, 13.6], [14, 15.4]);
    return {
      three: by(voices), kept: L.bySound(c, [], voices, 30, next).lines.map(o => [o.id >= 50, o.spk, o.repOf || 0, o.ovl]),
      // Two stretches for three sentences: what is left over goes to the last. Four stretches and one sentence: three are empty.
      left: by(sound(30, [10.2, 11.5], [12, 15])), few: by(voices, [], '左舵'),
      // Sound before and after the line counts, up to the line beside it.
      around: by(sound(30, [9.5, 10.5], [16.2, 16.7])), beside: by(sound(30, [9.5, 10.5], [16.2, 16.7]), [line(1, 8, 10, ''), line(2, 16.1, 18, '')]),
      // A pause of 0.15 s does not part, one of 0.2 s does; sound up to level 64 is none, and shorter than 0.2 s a click.
      pause: [by(sound(30, [11, 12], [12.15, 13]))[0], by(sound(30, [11, 12], [12.2, 13]))[0]], low: by(sound(30, [11, 12, 64], [13, 14, 65]))[0], click: by(sound(30, [11, 11.15], [13, 13.2]))[0],
      single: by(sound(30, [11, 12])), none: by({ env: [], rate: RATE }),
      // The sound goes on to the end of the period: so does the line, and no longer.
      last: brief(L.bySound(line(3, 10, 14, ''), [], sound(14, [10.2, 11.5], [12, 14]), 14, next).lines),
    };
  },
  taken() {
    const out = (c, selected, now, others = [], end = 100) => { const next = numbers(), piece = L.extract(c, selected, now, others, end, next); return [piece && brief([piece])[0], brief([c])[0], next.used()]; };
    const c = more => line(3, 10, 16, '左舵十度，右滿舵', more);
    const full = c({ spk: '船長', srt_source: FILE, orig: 'x', origNo: 7, st: 2, ovl: true, repOf: 1 });
    return {
      inside: out(c(), [2, 4], 12), first: out(c(), [0, 4], 10), typed: out(c(), [4, 4], 9.8), later: out(c(), [0, 4], 13),
      // Nothing before the cursor, or only a space, is nothing to take out, and no number is used.
      none: [out(c(), [0, 0], 12), out(line(3, 10, 16, ' 好'), [1, 1], 12)],
      // It ends before the next line, but lasts 0.4 s, and stays inside the period.
      next: out(c(), [2, 4], 12, [line(4, 13, 14, '')]), close: out(c(), [2, 4], 12, [line(4, 12.1, 14, '')]), last: out(c(), [2, 4], 99.9),
      kept: L.extract(full, [2, 4], 12, [], 100, numbers()),
    };
  },
  readback() {
    const at = (now, end = 100, more = {}) => { const c = line(3, 10, 14, '左舵十度', more), said = L.readback(c, now, end, numbers()); return [brief([c])[0], brief([said])[0]]; };
    return {
      inside: at(12.5), begin: at(10.05), after: at(15), late: at(19), before: at(3), end: at(14, 15), short: at(10, 100, { end: 10.2 }),
      line: L.readback(line(3, 10, 14, '左舵十度', { srt_source: FILE, orig: 'x', st: 2, ovl: true }), 3, 100, numbers()),
    };
  },
  overlap() {
    const c = line(3, 10, 14, '左舵十度', { srt_source: FILE, orig: 'x', origNo: 7, repOf: 1 });
    return { other: L.overlap(c, numbers()), marked: c.ovl, unclear: L.overlap(line(3, 1, 2, '', { st: 2 }), numbers()).st };
  },
  trim() {
    const to = (level, a = 10, b = 16) => { const c = line(3, a, b, ''); return [L.trim(c, level), ...brief([c])[0].slice(0, 2)]; };
    return { both: to(sound(30, [11, 12], [13, 14])), near: to(sound(30, [10.05, 15.95])), none: to(sound(30, [2, 5])), low: to(sound(30, [11, 12, 64])), unread: to({ env: [], rate: RATE }) };
  },
  join() {
    const two = (a, b, more = {}, less = {}) => { const keep = line(1, 10, 12, a, more), gone = line(2, 12, 15, b, less); L.join(keep, gone, { A1: [keep, gone] }, utc); return keep; };
    const texts = (...pairs) => pairs.map(([a, b]) => two(a, b).text);
    const one = two('左舵', '十度', { spk: '', srt_source: FILE, srt_range: [10, 12], orig: '左舵', origNo: 4 }, { spk: 'B', srt_source: OTHER, orig: '十度', origNo: 5, ovl: true });
    return {
      texts: texts(['左舵，', '十度'], ['左舵', '。好'], ['port', 'ten'], ['', '好'], ['好', ''], ['left,', 'right']), one, longer: two('', '', { end: 20 }).end,
      // One not heard clearly makes both so; one still to confirm leaves both to confirm.
      marks: [[1, 1], [1, 2], [2, 0], [0, 1]].map(([a, b]) => two('', '', { st: a, origNo: 1 }, { st: b, origNo: 2 }).st),
      parts: two('', '', { srt_parts: [{ orig: 'p' }] }, { srt_parts: [{ orig: 'q' }] }).srt_parts, own: 'srt_parts' in two('', ''), source: two('', '', {}, { srt_source: OTHER }).srt_source.name,
      // What the second read back stays, unless that is the first, which would read back itself.
      reads: [two('', '', {}, { repOf: 9 }).repOf, two('', '', { repOf: 8 }, { repOf: 9 }).repOf, two('', '', {}, { repOf: 1 }).repOf ?? null], lost: [two('', '', {}, { repetition_review: LOST }), two('', '', { repetition_review: LOST }, {}), two('', '', {}, {})].map(c => c.repetition_review || null), same: two('', '', { orig: 'x' }, { orig: 'x' }).orig,
    };
  },
  links() {
    const state = () => ({ A1: [line(1, 0, 1, ''), line(2, 1, 2, '', { repOf: 1 })], C1: [line(3, 3, 4, '', { repOf: 2 }), line(4, 5, 6, '', { repOf: 9 })] });
    const after = (gone, instead) => { const s = state(), told = []; L.relink(s, new Set(gone), instead ? Object.values(s).flat().find(c => c.id === instead) : null, (ch, lines) => told.push([ch, lines.map(c => c.repOf || 0)]));
      return [Object.values(s).flat().map(c => [c.id, c.repOf || 0, c.repetition_review || null]), told]; };
    return { deleted: after([2]), taken: after([9], 1), self: after([2], 3), none: after([7]) };
  },
  /** The number that a transcriber gave the speaker, through the edits of a line: speaker, what the transcriber wrote, the number that it follows. */
  numbered() {
    const said = { spk: 'M1 講者 1', srt_speaker: 'Guest-1', srt_speaker_group: 'M1 講者 1' }, who = c => [c.spk, c.srt_speaker ?? null, c.srt_speaker_group ?? null], next = numbers();
    const cut = line(3, 10, 16, '左舵十度。 右滿舵', said), rest = L.split(cut, 5, 13, next);
    const joined = (a, b) => { const keep = line(1, 10, 12, 'a', a), gone = line(2, 12, 15, 'b', b); L.join(keep, gone, { A1: [keep, gone] }, utc); return who(keep); };
    const other = { spk: 'M1 講者 2', srt_speaker: 'Guest-2', srt_speaker_group: 'M1 講者 2' }, named = { ...other, spk: '引水人' };
    const lines = [line(1, 0, 1, 'a', said), line(2, 1, 2, 'b', said)], back = (more, one = more) => { const [key, c, count] = L.undone(lines, [{ ...lines[0], ...one }, { ...lines[1], ...more }]); return [key, c, count ?? null]; };
    return { split: [who(cut), who(rest)], parts: L.bySentence(line(4, 10, 20, '左舵十度。好。右滿舵右滿舵', said), next).map(who),
      joined: [joined(said, other), joined(said, named), joined(named, said), joined({ spk: '' }, other), joined(said, { spk: '船長' })],
      undone: [back({ spk: '船長' }), back({ spk: '船長', text: 'c' }), back({ spk: '船長' }, { text: 'c' })] };
  },
  undone() {
    const a = line(1, 0, 1, '好'), b = line(2, 1, 2, '左舵'), what = (before, after) => { const [key, c] = L.undone(before, after); return [key, c && c.id, c && c.text]; };
    return {
      added: what([a, b], [a]), deleted: what([a], [a, b]), text: what([a, b], [a, { ...b, text: '右舵' }]), times: what([a, b], [a, { ...b, end: 3 }]), speaker: what([a], [{ ...a, spk: '' }]),
      mark: [what([a], [{ ...a, st: 2 }]), what([a], [{ ...a, ovl: true }]), what([a], [{ ...a, repOf: 2 }])], several: [what([a, b], []), what([a, b], [{ ...a, text: '' }, { ...b, text: '' }]), what([a], [a])],
    };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
