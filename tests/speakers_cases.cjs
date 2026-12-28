'use strict';
// Fixed Node entry point for test_vdr_speakers.py: the speakers a transcriber tells apart (speakers.js). Invented lines.
const path = require('node:path');
const S = require(path.resolve(__dirname, '../scripts/vdr_review/src/speakers.js')), P = require(path.resolve(__dirname, '../scripts/vdr_review/src/project.js'));
const numbered = n => '講者 ' + n, NONE = new Set();
const said = (ms, who, text) => ({ ms, who, text }), cue = (s, text) => ({ s, text });
/** Lines of one transcription on M1: speaker 1 three times, speaker 2 once, and one typed by hand. */
function transcript() {
  const names = S.names(['Guest-1', 'Guest-2'], 'M1', numbered, NONE), line = (id, who) => ({ id, spk: '', text: 'words ' + id, ...names.get(who) });
  return [line(1, 'Guest-1'), line(2, 'Guest-2'), line(3, 'Guest-1'), { id: 4, spk: 'Captain', text: 'typed' }, line(5, 'Guest-1')];
}
const speakers = lines => lines.map(c => c.spk);
const HASH = 'a'.repeat(64), SRT = { file: 'made.srt', srt_sha256: 'e'.repeat(64), imported_at_utc: '2031-04-06T08:00:00.000Z' };
/** A case with lines of speaker 1 of M1, changed as wished. */
function project(change = () => {}, count = 3) {
  const cues = Array.from({ length: count }, (x, i) => ({ id: i + 1, start: i * 10, end: i * 10 + 2, spk: 'M1 講者 1', text: 'words ' + (i + 1), orig: 'words ' + (i + 1), origNo: i + 1, st: 0, ovl: false,
    srt_source: SRT, srt_range: [i * 10, i * 10 + 2], srt_speaker: 'Guest-1', srt_speaker_group: 'M1 講者 1' }));
  change(cues);
  return { version: 4, recording_id: HASH, t0_utc: '2031-04-06T07:00:00.000Z', tz_hours: 8, state: { M1: cues }, uid: count + 1, spks: ['Captain', 'Pilot', 'Mate'], spkColor: {}, extra: {} };
}
/** The case after somebody has worked on a copy of it: with what the file says about its older versions. */
function work(before, change) {
  const now = JSON.parse(JSON.stringify(before));
  change(now.state.M1);
  const replaced = P.replacedSince(before.replaced || [], P.contents(before), P.contents(now));
  return replaced.length ? { ...now, replaced } : now;
}
const said3 = c => [c.spk, c.srt_speaker ?? null, c.srt_speaker_group ?? null];

const cases = {
  parse() {
    const text = 'Transcript\n\n[00:00:03.960] Guest-1: Steady as she goes.\n\n[00:01:02.5] Guest-2: 左舵十度：好\nand hold\n\n[01:00:00] Unknown: aye\n';
    return { lines: S.parse(text), windows: S.parse('\uFEFF' + text.replace(/\n/g, '\r\n')).length, full: S.parse('[00:00:01,25]　講者 3：好'),
      // Neither notes nor subtitles nor a time without a speaker.
      none: ['', 'Transcript', '1\n00:00:01,000 --> 00:00:02,000\nCaptain: aye', '[00:00:01.000] aye aye', 'Guest-1: aye'].map(t => S.parse(t).length),
      // A transcription that does not tell the speakers apart: the course is not one of them.
      words: S.parse('[00:00:01.000] Steady.\n[00:00:02.000] Course: two seven zero.').length + S.parse('[00:00:02.000] Course: two seven zero.\n[00:00:03.000] Steady.').length };
  },
  fit() {
    const file = [said(1000, 'Guest-1', 'Stand by.'), said(2040, 'Guest-2', 'Aye.'), said(2040, 'Guest-1', 'Slow ahead.'), said(5500, '', 'Hm.'), said(9000, 'Guest-3', 'Let go aft.')];
    const who = cues => S.fit(file, cues)?.map(x => x && x.who) ?? null;
    return {
      same: who([cue(1, 'Stand  by.'), cue(2.04, 'Slow ahead.'), cue(2.04, 'Aye.'), cue(5.5, 'Hm.'), cue(9, 'Let go aft.')]),
      // Words corrected since, by the time alone; a time that two share needs the words.
      corrected: who([cue(1, 'Standing by.'), cue(2.04, 'Ahead slow.'), cue(5.5, 'Hm.'), cue(9, 'Let go aft.')]),
      deleted: who([cue(2.04, 'Aye.')]), added: who([cue(1, 'Stand by.'), cue(2.04, 'Aye.'), cue(5.5, 'Hm.'), cue(7, 'typed')]),
      // One line in common by chance is no proof.
      other: who([cue(1, 'Stand by.'), cue(3, 'a'), cue(4, 'b'), cue(6, 'c'), cue(7, 'd')]), times: who([cue(1, 'x'), cue(9, 'y')]), none: who([]), rounded: S.fit([said(4100, 'A', 'x')], [cue(4.1, 'x')])?.length,
    };
  },
  names() {
    const of = (labels, taken = NONE) => [...S.names(labels, 'M1', numbered, taken).values()].map(x => [x.spk, x.srt_speaker, x.srt_speaker_group]);
    return { numbers: of(['Guest-1', '', 'Speaker 2', 'SPEAKER_00', '講者 3', '说话人4', 'Guest-1']), names: of(['Captain', 'VTS 2', 'Guest']),
      // The numbers begin again in the next transcription of the channel.
      second: of(['Guest-1', 'Guest-7'], new Set(['M1 講者 1', undefined])), third: of(['Guest-1'], new Set(['M1 講者 1', 'M1 講者 1 (2)'])), none: of(['']) };
  },
  all() {
    const lines = transcript(), first = [S.group(lines[0], lines).map(c => c.id), S.group(lines[3], lines).length, lines.map(S.unnamed)];
    S.setAll(S.group(lines[0], lines), 'Captain');
    const named = speakers(lines);
    // One of them is somebody else; the rest turns out to be the pilot. The typed captain stays.
    S.setOne(lines[2], 'Mate');
    S.setAll(S.group(lines[0], lines), 'Pilot');
    const changed = speakers(lines), rest = S.group(lines[0], lines).map(c => c.id);
    S.setAll(S.group(lines[4], lines), '');
    return { first, named, changed, rest, cleared: speakers(lines), kept: lines[2] };
  },
  merged() {
    // Two numbers are the same person, until one of them turns out to be another.
    const lines = transcript();
    for (const c of [lines[0], lines[1]]) S.setAll(S.group(c, lines), 'Captain');
    const together = speakers(lines);
    S.setAll(S.group(lines[1], lines), 'Pilot');
    return { together, apart: speakers(lines) };
  },
  take() {
    const [a, b, , typed] = transcript(), rank = [{ spk: '' }, a, typed, { spk: 'Captain', srt_speaker_group: 'M1 講者 1' }].map(S.rank);
    S.take(typed, b); S.take(a, { spk: 'Mate' });
    return { rank, typed, a, shown: [S.onChannel('M1', b), S.onChannel('C1', b), S.onChannel('M1', { spk: 'Captain', srt_speaker_group: 'M1 講者 1' }), S.onChannel('M1', { spk: '' })] };
  },
  copies() {
    const merged = (a, b) => P.mergeProjects(a, b).project.state.M1.map(said3), plain = project(), named = project(cues => S.setAll(cues, 'Captain'));
    const srtOnly = project(cues => { for (const c of cues) { c.spk = ''; delete c.srt_speaker; delete c.srt_speaker_group; } });
    // Read in twice, without a history that the two files share: each way round.
    const apart = [merged(plain, named), merged(named, plain), merged(srtOnly, plain), merged(plain, srtOnly), merged(srtOnly, named)];
    // Copies of one case: the group named in one; words corrected, or one line named by itself, in the other.
    const a = work(plain, cues => S.setAll(cues, 'Captain')), words = work(plain, cues => { cues[1].text = 'corrected'; }), mate = work(plain, cues => S.setOne(cues[1], 'Mate'));
    const both = P.mergeProjects(a, words).project.state.M1;
    return { apart, both: both.map(c => [c.spk, c.text]), back: merged(words, a), two: merged(a, mate) };
  },
  file() {
    const back = P.validateImport(JSON.parse(P.serializeProject(project())), HASH).state.M1.map(said3), writer = P.createRecoveryWriter(), many = project(undefined, 600), cues = many.state.M1;
    const same = () => writer.serialize(many) === P.serializeProject(many), written = [same()];
    for (const change of [() => S.setOne(cues[300], 'Mate'), () => { cues[10].srt_speaker_group = 'M1 講者 2'; }, () => { cues[20].srt_speaker = 'Guest-2'; }, () => S.setAll(S.group(cues[0], cues), 'Captain')]) { change(); written.push(same()); }
    const refused = v => ['srt_speaker', 'srt_speaker_group'].map(k => { try { P.serializeProject(project(lines => { lines[1][k] = v; })); return false; } catch (_) { return true; } });
    return { back, written, wrong: [refused(5), refused('x'.repeat(1001)), refused('ok')] };
  },
};
console.log(JSON.stringify(cases[process.argv[2]]()));
