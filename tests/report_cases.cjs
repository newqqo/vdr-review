// Cases for the table of the transcript that is copied for Word and Excel, for the sheet and the hand-over check. Invented data only.
'use strict';
const SRC = require('path').join(__dirname, '..', 'scripts', 'vdr_review', 'src');
const I = require(SRC + '/i18n_ui.js'), R = require(SRC + '/report.js');
const summary = (state, more = {}, options = {}) => R.summarize({ t0_utc: '2026-03-01T04:00:00.600Z', tz_hours: 8, recording_id: 'x', saved_at: '', extra: { time_offset_s: 1 }, coverage: {}, state, ...more },
  { name: 'x', duration: 60, channels: Object.keys(state), unresolved: [], ...options });
const line = (id, start, end, text, more = {}) => ({ id, start, end, text, spk: 'Pilot', st: 1, ...more });
/** What a reader finds one after the other: headings and paragraphs as text, rows of a table as lists of their cells. */
const read = html => [...html.replace(/^[\s\S]*<body>/, '').matchAll(/<(h1|h2|h3|li|p|tr)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(([, tag, inside]) => {
  const plain = part => part.replace(/<br>/g, ' / ').replace(/<[^>]+>/g, '');
  return tag === 'tr' ? [...inside.matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/g)].map(m => plain(m[2])) : plain(inside);
});
// Two days, a line from before the period, one that reads back a line of a channel not on the sheet, and notes of every kind.
const NOTES = ['23:59:40 anchor up', 'and stowed', '@2026-03-01T23:59:20.000+08:00 mark', '00:00:05 pilot off', '25:61 not a time', '2026-03-02 07:00:00 after the period'].join('\n');
const night = () => summary({ A: [line(1, -2, 1.2, 'before'), line(2, 10.3, 12.9, 'Port ten'), line(4, 13, 14, 'Port ten', { spk: 'Helm', repOf: 2, ovl: true }), line(6, 50, 52, 'next day', { st: 0, origNo: 1 })],
  B: [line(3, 11, 12, '<b>tug</b>\nfast', { spk: '', st: 2 }), line(5, 55, 56, 'say again', { repOf: 9 }), line(8, 56, 57, 'and again', { repOf: 10 })],
  C: [line(9, 5, 6, 'not loaded'), line(10, 45, 46, 'not loaded')] },
{ t0_utc: '2026-03-01T15:59:19.000Z', recording_id: 'a'.repeat(64), saved_at: '2026-03-02T01:00:00.000Z', tool_build: { version: '9.8.7', commit: 'synthetic' },
  extra: { time_offset_s: 1, time_offset_basis: 'port log', events: NOTES }, coverage: { A: { gaps_s: [[50.5, 51]], pending_records: 3, rejected_files: 0 } } },
{ name: 'INVENTED SHIP', channels: ['A', 'B'], unresolved: [5], incident: Date.parse('2026-03-01T16:00:05.900Z') });
const cases = {
  sheet() {
    const s = night(), out = { html: R.printable(s), all: {}, day: read(R.printable(summary({ A: [line(1, 1, 2, 'one')] }))) };
    for (const locale of ['zh-TW', 'en', 'ja', 'zh-CN']) { I.setLocale(locale); out.all[locale] = read(R.printable(night(), [{ channel: 'B', zero_filled_samples: 12, output_wav_sha256: 'b'.repeat(64) }])); }
    return out;
  },
  // Below the title: the period, the accident when one was given, and from when to when the lines run.
  head() {
    const at = clock => Date.parse('2026-03-01T' + clock + 'Z'), of = (list, incident, offset = 1) => read(R.printable(summary({ A: list }, { extra: { time_offset_s: offset } }, { incident })))[1].split(' / ');
    const lines = [line(1, 5, 30, 'long'), line(2, 10, 12, 'within it')], after = '2026-03-01T15:59:20.000Z';
    return { given: of(lines, at('04:00:10.900')), without: of(lines, null), before: of(lines), none: of([], at('04:00:10')), later: of(lines, at('16:30:00')),
      // The clock of the recording is corrected: the lines move, the accident was when it was.
      corrected: of(lines, at('04:00:10.900'), 31), next: read(R.printable(summary({ A: [line(1, 50, 52, 'next day')] }, { t0_utc: after }, { incident: at('16:00:00') })))[1].split(' / ') };
  },
  // The hand-over check: what is still to do, a sentence for each, and what else it says below, apart from the table.
  check() {
    const of = (...args) => read(R.check(summary(...args), ['A'])), done = line(1, 1, 2, 'done'), first = {}, open = { ...done, st: 0, origNo: 1 };
    const above = parts => parts.slice(0, parts.indexOf(I.t('report.reference')));
    for (const locale of ['zh-TW', 'en', 'ja', 'zh-CN']) { I.setLocale(locale); first[locale] = [of({ A: [done] }), of({ A: [open, { ...done, id: 2, timing_review: {} }] }), of({ A: [done] }, {}, { unresolved: [2, 4] }), of({ A: [open] }, {}, { unresolved: [3] }), of({ A: [] }),
      of({ A: [{ ...done, spk: '' }, { ...done, spk: '', text: ' ' }, { ...done, text: '', st: 2 }, { ...open, spk: undefined }, { ...done, spk: 'A 講者 1', srt_speaker_group: 'A 講者 1' }, { ...done, spk: 'B', srt_speaker_group: 'A 講者 1' }] })].map(above); }
    I.setLocale('en');
    const below = (coverage, ...more) => { const parts = of({ A: [done] }, { coverage, ...more[0] }, ...more.slice(1)); return parts.slice(parts.indexOf('For reference')).filter(p => typeof p === 'string'); };
    return { first, unclear: of({ A: [{ ...done, st: 2 }] })[0], below: [below({}), below({ A: { gaps_s: [], pending_records: 0 } }), below({ A: { gaps_s: [], pending_records: 30 } }), below({ A: { gaps_s: [[1, 2]], pending_records: 0 } })],
      clock: [below({}, { extra: {} }), below({}, { extra: { time_offset_s: -2.5, time_offset_basis: 'port log' } }), below({}, {}, { channels: [] })],
      tags: [done, open].map(x => [...R.check(summary({ A: [x] }), []).matchAll(/<(p|ul|div) class="([^"]*)"/g)].map(m => m[1] + ' ' + m[2]).slice(0, 2)) };
  },
  // Where the page knows what a channel is, the reader is told.
  named() {
    const s = summary({ A1: [line(1, 1, 2, 'one')], V1: [line(2, 3, 4, 'two', { repOf: 1 }), line(3, 5, 6, 'three', { repOf: 9 })], V2: [line(9, 0, 1, 'x')] }, {}, { channels: ['A1', 'V1'], named: ch => ch + (ch[0] === 'V' ? ' Radio' : ' Bridge') });
    return { sheet: read(R.printable(s, [{ channel: 'V1', zero_filled_samples: 0, output_wav_sha256: 'c' }])).flat(), check: read(R.check(s, ['A1', 'V1'])).flat(), table: R.table(s).text };
  },
  // A case file names the subtitle of a line by a number, from 0: the sheet in the package marks the same lines as the page.
  imported: () => [{ srt_source_ref: 0 }, { srt_source: {} }, { origNo: 1 }, {}, { srt_source_ref: 0, st: 1 }].map(more => summary({ A: [{ id: 1, start: 1, end: 2, text: 'x', st: 0, ...more }] }).pending),
  table() {
    const state = { A: [{ id: 2, start: 10.3, end: 12, text: 'Port ten', spk: 'Pilot' }, { id: 3, start: 12, end: 13, text: 'Port ten', spk: 'Master', repOf: 2, ovl: true }, { id: 4, start: 20, end: 21, text: '  ' }, { id: 5, start: 90, end: 91, text: 'later' }],
      B: [{ id: 1, start: 3, end: 4, text: '=1+1 <b>"x"</b>\nsecond\tline', timing_review: {} }] };
    const before = JSON.stringify(state), out = {};
    for (const locale of ['zh-TW', 'en', 'ja', 'zh-CN']) { I.setLocale(locale); out[locale] = R.table(summary(state)); }
    I.setLocale('en');
    return { out, unchanged: before === JSON.stringify(state), one: R.table(summary({ A: state.A.slice(0, 1) })).text, none: R.table(summary({ A: [] })).count,
      midnight: R.table(summary({ A: [state.A[0], { id: 9, start: 50, end: 51, text: 'next day' }] }, { t0_utc: '2026-03-01T15:59:20.000Z' })).text };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
