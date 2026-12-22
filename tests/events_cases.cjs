'use strict';
// Fixed Node entry point for test_vdr_events.py: the search in the Events tab (view_events.js). Every row is invented.
const path = require('node:path'), fs = require('node:fs');
const source = fs.readFileSync(path.resolve(__dirname, '../scripts/vdr_review/src/view_events.js'), 'utf8');
const section = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); if (a < 0 || b < 0) throw new Error(from); return source.slice(a, b); };
const row = (group, ...cells) => ({ t: 0, group, cells: () => cells });
const rows = [
  row('conn', 'Telegraph (engine 1)', 'Order', 'Half ahead → ', 'Full astern'),
  row('conn', 'Telegraph (engine 1)', 'Answer', 'Half ahead → ', 'Full astern'),
  row('alert', 'Autopilot', 'OFF COURSE (a+b)', 'normal → ', 'active'),
  row('cue', 'M1 Pilot', 'ＦＵＬＬ astern <now>', '', 'reviewed'),
  row('text', 'AIS', '992000001 “buoy”', ''),
];
const build = new Function('rows', `
  const localStorage = { getItem: () => null }, tr = key => key, esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  ${section('const SEQ_GROUPS =', 'let recordingRows;')}
  ${section('const seqCells =', 'function seqHTML(')}
  seqRows = rows; for (const r of rows) counts.set(r.group, (counts.get(r.group) || 0) + 1);
  return { search(query, off = []) { searchSeq(query); seqOff.clear(); off.forEach(g => seqOff.add(g)); filterSeq(); return { rows: seqShown.map(r => rows.indexOf(r)), counts: Object.fromEntries(found) }; }, marked };`);

const cases = {
  search() {
    const ui = build(rows), out = {};
    for (const q of ['', '  ', 'full ASTERN', 'order astern', 'pilot astern', 'a+b', '.*', '992000001', 'alert', 'nothing']) out[q] = ui.search(q);
    out.hidden = ui.search('astern', ['cue']);
    return out;
  },
  marks() {
    const ui = build(rows), out = [ui.marked('a <b>')];
    ui.search('full a+b');
    return out.concat(['Full astern', 'OFF COURSE (a+b)', '<full>', 'none'].map(ui.marked));
  },
  speed() {
    const many = Array.from({ length: 100000 }, (_, i) => rows[i % rows.length]), ui = build(many), t = performance.now();
    ui.search('full astern');
    return Math.round(performance.now() - t);
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
