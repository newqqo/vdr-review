// Cases for the table of the transcript that is copied for Word and Excel. Invented data only.
'use strict';
const SRC = require('path').join(__dirname, '..', 'scripts', 'vdr_review', 'src');
const I = require(SRC + '/i18n_ui.js'), R = require(SRC + '/report.js');
const summary = (state, more = {}) => R.summarize({ t0_utc: '2026-03-01T04:00:00.600Z', tz_hours: 8, recording_id: 'x', saved_at: '', extra: { time_offset_s: 1 }, coverage: {}, state, ...more },
  { name: 'x', selected: 'A', duration: 60, channels: Object.keys(state), unresolved: [] });
const cases = {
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
