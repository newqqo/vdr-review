'use strict';
// Fixed Node entry point for test_vdr_events.py: the search in the Events tab (view_events.js) and the repeated messages (vdr.js). Every row is invented.
const path = require('node:path'), fs = require('node:fs');
const source = fs.readFileSync(path.resolve(__dirname, '../scripts/vdr_review/src/view_events.js'), 'utf8');
const section = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); if (a < 0 || b < 0) throw new Error(from); return source.slice(a, b); };
const row = (group, ...cells) => ({ t: 0, group, cells: () => cells });
const rows = [
  row('conn', 'Telegraph (engine 1)', 'Order', 'Half ahead → ', 'Full astern'),
  row('conn', 'Telegraph (engine 1)', 'Answer', 'Half ahead → ', 'Full astern'),
  row('alert', 'Autopilot', 'OFF COURSE (a+b)', 'normal → ', 'active'),
  row('cue', 'M1 Pilot', 'ＦＵＬＬ astern <now>', '', 'unclear'),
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
  regular() {
    global.VDRI18n = require('../scripts/vdr_review/src/i18n.js');
    const V = require('../scripts/vdr_review/src/vdr.js');
    const at = (second, text, more = {}) => ({ t: second * 1000, kind: 'eve', port: 1, talker: 'ZZ', tag: '', text, ...more });
    const every = (from, step, n, text, more) => Array.from({ length: n }, (_, i) => at(from + i * step + (i % 2 ? 0.4 : 0), text, more));
    const shown = events => V.eventsInWindow(events.sort((a, b) => a.t - b.t), 0, 1e9).map(e => [e.t / 1000, e.text, e.count, e.last / 1000, e.every ? Math.round(e.every / 1000) : null]);
    return {
      steady: shown(every(10, 180, 6, 'MADE UP ALIVE')),
      three: shown(every(10, 180, 3, 'MADE UP ALIVE')),
      // Something else from the same source, a repeat that did not come, and another device with the same words.
      between: shown([...every(0, 180, 5, 'MADE UP ALIVE'), at(800, 'MADE UP DOOR'), ...every(900, 180, 4, 'MADE UP ALIVE'), ...every(50, 100, 4, 'MADE UP ALIVE', { port: 2 })]),
      missed: shown([...every(0, 180, 4, 'MADE UP ALIVE'), ...every(900, 180, 2, 'MADE UP ALIVE')]),
      uneven: shown([0, 100, 250, 330, 600].map(s => at(s, 'MADE UP CALL'))),
      later: shown([at(0, 'MADE UP ALIVE'), ...every(500, 90, 4, 'MADE UP ALIVE')]),
      ais: shown(every(0, 180, 5, 'MADE UP NOTICE', { kind: 'ais', tag: '992000001' })),
    };
  },
  speed() {
    const many = Array.from({ length: 100000 }, (_, i) => rows[i % rows.length]), ui = build(many), t = performance.now();
    ui.search('full astern');
    return Math.round(performance.now() - t);
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
