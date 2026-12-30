'use strict';
// Fixed Node entry point for test_vdr_gauges.py (the pictures of the ship-state panel, view_gauges.js). All sentences are synthetic.
const fs = require('node:fs');
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
global.DSP = require(SRC + '/dsp.js');
global.VDRViewUtil = require(SRC + '/view_util.js');
global.VDRGauges = require(SRC + '/view_gauges.js');
global.window ||= globalThis;
const V = require(SRC + '/vdr.js'), I18N = require(SRC + '/i18n_app.js');
const ConningView = new Function(fs.readFileSync(SRC + '/view_conning.js', 'utf8') + '\nreturn VDRConningView;')();

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const rec = (sec, port, body) => ({ t: sec * 1000, port, s: nmea(body) });
const tr = (key, params) => I18N.t('appui.' + key, params);

// The panel as the page builds it; at(sec) moves playback and returns what each part shows.
function panel(records, open = true, nav = undefined) {
  const details = { open }, shown = {}, draws = { conningGauges: 0, conningRudder: 0, conningList: 0 };
  let now = 0;
  const view = ConningView.create({ S: { conning: V.conningSeries(records) }, $: () => details, tr, esc: String, sourceLabel: p => 'in ' + p,
    html: (id, render) => { draws[id]++; shown[id] = render(); }, queryMs: t => t * 1000, tNow: () => now, nav });
  return { view, details, shown, draws, at(sec) { now = sec; view.tick(sec); return shown; } };
}
/** The strip under the player on these sentences; of(key) is what it shows of a value. `view`: the panel that has the rows. */
function stateLine(records, seconds, view = { rows: [], value: () => null }) {
  global.VDR = V; window.addEventListener = () => {};
  const Ship = new Function(fs.readFileSync(SRC + '/view_ship.js', 'utf8') + '\nreturn VDRShipView;')(), strip = { offsetHeight: 0, style: {}, getBoundingClientRect: () => ({ height: 0 }) }, nav = V.navSeries(records);
  let shown = ''; VDRViewUtil.patch = (el, html) => { shown = html; };
  const ship = Ship.create({ $: () => strip, tr, esc: String, sourceLabel: String, S: {}, T0: 0, ofs: () => 0, queryMs: t => t * 1000, reviewStart: () => 0, reviewEnd: () => seconds * 1000, nav, ownReports: [], ownAge: 10000, conningRows: view.rows, conningValue: view.value });
  return { ship, nav, of: key => new RegExp(`data-k="${key}"[^]*?<b>([^<]*)<`).exec(shown)[1] };
}
const rowsOf = shown => [...shown.conningList.matchAll(/<div class="k">([^<]*)<\/div><div>([^<]*)/g)].map(m => m.slice(1).join(': '));
const words = html => [...html.matchAll(/<text[^>]*>([^<]*)<\/text>|<div(?: class="[^"]*")?>([^<]+)<\/div>|<span>([^<]*)<\/span>/g)].map(m => m[1] ?? m[2] ?? m[3]);
// Marks by kind: the class of every path and rectangle that shows a value, with its first coordinates.
const marks = html => [...html.matchAll(/<(path|rect) class="((?:wind|port|stbd|ink|ahead on|astern on|stop on)[^"]*)" (?:d="M([-\d.]+) ([-\d.]+)|x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+))/g)]
  .map(m => [m[2], ...m.slice(3).filter(x => x != null).map(Number)]);
const lit = html => [...html.matchAll(/<text class="mid (lit|now)"[^>]*>([^<]*)</g)].map(m => [m[1], m[2]]);

const cases = {
  // The arrow starts where the wind comes from; only wind relative to the bow is drawn.
  wind() {
    const from = angle => marks(panel([rec(1, 'w', 'WIMWV,' + angle + ',R,10.0,N,A')]).at(2).conningGauges).filter(m => m[0] === 'wind');
    return { bow: from('0.0'), starboard: from('90.0'), port: from('270.0'),
      other: panel([rec(1, 'w', 'WIMWV,90.0,T,10.0,N,A'), rec(1, 'w', 'WIMWD,120.0,T,,,,,8.0,M')]).at(2).conningGauges || '',
      before: words(panel([rec(5, 'w', 'WIMWV,90.0,R,10.0,N,A')]).at(2).conningGauges) };
  },

  speed() {
    const bothEnds = panel([rec(1, 'l', 'VDVBW,11.8,-0.6,A,12.1,-0.4,A,,V,0.3,A')]).at(2);
    const one = panel([rec(1, 'l', 'VDVBW,-1.2,0.5,A,,,V,,V,,V')]).at(2), ahead = panel([rec(1, 'l', 'VDVBW,9.0,,A,,,V,,V,,V')]).at(2);
    const invalid = panel([rec(1, 'l', 'VDVBW,8.0,0.2,A,8.1,0.1,A,,V,,V'), rec(2, 'l', 'VDVBW,8.0,0.2,A,8.1,0.1,V,,V,,V')]).at(2);
    const sameInput = panel([rec(1, 'l', 'VDVBW,9.0,,A,,,V,,V,,V'), rec(1, 'l', 'VMVBW,9.5,,A,,,V,,V,,V')]).at(2);
    return { both: [marks(bothEnds.conningGauges), words(bothEnds.conningGauges), bothEnds.conningList], one: [marks(one.conningGauges), words(one.conningGauges), one.conningList],
      ahead: [ahead.conningGauges || '', ahead.conningList], invalid: [marks(invalid.conningGauges), words(invalid.conningGauges), invalid.conningList], sameInput: sameInput.conningList };
  },

  rudder() {
    const bar = (records, sec = 2) => { const html = panel(records).at(sec).conningRudder; return [marks(html), words(html)]; };
    return { order: bar([rec(1, 'a', 'AGRSA,-12.0,A,,V'), rec(1, 'a', 'AGROR,-17.5,A,,V,B')]),
      inputs: bar([rec(1, 'a', 'AGRSA,8.0,A,,V'), rec(1, 'b', 'ERRSA,21.0,A,-3.0,A')]),
      wide: bar([rec(1, 'a', 'AGRSA,10.0,A,,V'), rec(9, 'a', 'AGRSA,60.0,A,,V')]),
      old: bar([rec(1, 'a', 'AGRSA,10.0,A,,V')], 12), limit: bar([rec(1, 'a', 'AGRSA,10.0,A,,V')], 11),
      between: [11.4, 11.5].map(sec => { const html = panel([rec(1, 'a', 'AGRSA,10.0,A,,V')]).at(sec); return [marks(html.conningRudder)[0][0], html.conningList.includes('秒前')]; }) };
  },

  telegraph() {
    const records = [rec(1, 'e', 'RCETL,,O,02,,B,1'), rec(1, 'e', 'RCETL,,A,03,30,B,1'), rec(1, 'e', 'RCETL,,A,12,20,B,2'), rec(200, 'e', 'RCETL,,A,00,30,B,1'), rec(300, 'e', 'RCETL,,A,,40,B,1')];
    const at = sec => { const html = panel(records).at(sec).conningGauges; return { marks: marks(html), lit: lit(html), keys: words(html).filter(w => /[◀■]/.test(w)) }; };
    const locales = {};
    for (const locale of ['zh-TW', 'en', 'ja', 'zh-CN']) { I18N.setLocale(locale); locales[locale] = words(panel(records).at(2).conningGauges).slice(0, 14); }
    I18N.setLocale('zh-TW');
    return { now: at(2), later: at(150), stop: at(201), noLever: at(301), locales,
      subOnly: panel([rec(1, 'e', 'RCETL,,A,,20,B,1')]).at(2).conningGauges || '' };
  },

  // Two instruments that send the same thing have a row each; what only one of them sends does not split a row.
  instruments() {
    const both = [rec(1, 'c1', 'TIROT,5.0,A'), rec(1.2, 'c2', 'HEROT,-2.0,A'), rec(1, 'c1', 'WIMWV,90.0,R,10.0,N,A'), rec(1.5, 'c2', 'WIMWV,100.0,R,12.0,N,A'),
      rec(1, 'c1', 'SDDPT,20.0,0.5,'), rec(1.5, 'c1', 'VDDPT,30.0,0.5,')];
    const one = [rec(1, 'c1', 'TIROT,5.0,A'), rec(1, 'c1', 'WIMWV,90.0,R,10.0,N,A'), rec(1.5, 'c2', 'WIMWV,80.0,T,12.0,N,A'), rec(1, 'c1', 'SDDPT,20.0,0.5,'), rec(1, 'c2', 'SDDBS,,f,28.6,M,,F')];
    const rows = html => [...html.matchAll(/<div class="k">([^<]*)<\/div><div>([^<]*)/g)].map(m => m.slice(1).join(': '));
    const shown = panel(both).at(2);
    return { both: rows(shown.conningList), picture: words(shown.conningGauges), one: rows(panel(one).at(2).conningList),
      heading: ['T', 'M'].map(ref => rows(panel([rec(1, 'a', `AGHTD,V,2.0,R,S,N,,,,,10.0,,,${ref},A,A,,11.0`)]).at(2).conningList)[0]) };
  },

  // Rudders, telegraphs and thrusters: two on one input, or with one number, have a row each. An order and its answer from two devices share one.
  pairs() {
    const rows = records => [...panel(records).at(3).conningList.matchAll(/<div class="k">([^<]*)<\/div><div>([^<]*)/g)].map(m => m.slice(1).join(': ')), words2 = (records, id) => words(panel(records).at(3)[id]).filter(w => /in /.test(w));
    const rudders = [rec(1, 'c1', 'AGRSA,10.0,A,,V'), rec(2, 'c1', 'IIRSA,-20.0,A,,V')], trd = (sec, port, v, talker = 'ER') => rec(sec, port, `${talker}TRD,1,,,${v},P,`), trc = (sec, port, v) => rec(sec, port, `ERTRC,1,,,${v},P,,B,C`);
    const late = [rec(1, 'c2', 'AGRSA,10.0,A,,V'), rec(2, 'c1', 'AGRSA,-20.0,A,,V')];
    return { rudder: rows(rudders), bars: words2(rudders, 'conningRudder'), late: [rows(late), words2(late, 'conningRudder')], one: rows([rec(1, 'c1', 'AGRSA,10.0,A,,V')]),
      telegraph: rows([rec(1, 'e1', 'IIETL,,A,04,30,B,0'), rec(2, 'e1', 'RCETL,,A,11,30,B,0')]), answered: rows([rec(1, 'e1', 'IIETL,,O,04,30,B,0'), rec(2, 'e1', 'RCETL,,A,04,30,B,0')]),
      thrusters: rows([trd(1, 'c4', '50.0'), trd(2, 'c9', '-40.0'), trc(2, 'c9', '-45.0')]), talkers: rows([trd(1, 'c4', '50.0'), trd(2, 'c4', '-40.0', 'II')]), apart: rows([trc(1, 'c4', '50.0'), trd(2, 'c9', '48.0')]) };
  },

  // A telegraph that sends the levers of the bridge and of the control room in turn is two telegraphs; a command that moves to another place and back is one.
  places() {
    const turn = panel(Array.from({ length: 60 }, (_, s) => rec(s, 'e1', s % 2 ? 'RCETL,,O,00,20,C,0' : `RCETL,,O,${s < 40 ? '04' : '03'},20,B,0`)));
    const moved = panel(Array.from({ length: 60 }, (_, s) => rec(s, 'e1', `RCETL,,O,04,20,${s > 20 && s < 40 ? 'S' : 'B'},0`)));
    // Berthing: sent only when moved, and the wing takes over and gives back at nearly every move.
    const berth = panel([[0, 'B', '01'], [4, 'B', '00'], [8, 'S', '00'], [12, 'S', '11'], [16, 'S', '00'], [20, 'B', '00'], [24, 'B', '01'], [28, 'S', '01'], [32, 'S', '00'], [36, 'S', '11'], [40, 'B', '00'], [44, 'S', '00'], [48, 'B', '00']].map(([s, place, lever]) => rec(s, 'e1', `RCETL,,O,${lever},20,${place},0`)));
    return { berth: [37, 49].map(s => rowsOf(berth.at(s))), rows: [10, 11, 41].map(s => rowsOf(turn.at(s))), ladders: [10, 11].map(s => { const h = turn.at(s).conningGauges; return [words(h).filter(w => /俥鐘/.test(w)), marks(h).length]; }), moved: [10, 30].map(s => rowsOf(moved.at(s))) };
  },

  // Two devices that send the same thing: engine 1 from two, a propulsion order from two, two autopilots, two rudder orders.
  devices() {
    const twice = (a, b) => Array.from({ length: 20 }, (_, i) => i % 2 ? rec(i / 2, ...b) : rec(i / 2, ...a)), at = (records, ...times) => { const p = panel(records); return times.map(s => rowsOf(p.at(s))); };
    const steer = twice(['h1', 'AGHTD,V,,,H,,,,,,90.0,,,,,,T,90.0'], ['h2', 'AGHTD,V,,,M,,,,,,,,,,,,T,90.0']), orders = twice(['o1', 'AGROR,0.0,A,,V,B'], ['o2', 'AGROR,-20.0,A,,V,B']);
    const ship = panel(steer), value = s => ship.view.value(ship.view.rows.find(r => r.key === 'steer'), s * 1000), picture = panel([...orders, rec(1, 'a', 'AGRSA,5.0,A,,V')].sort((a, b) => a.t - b.t));
    return { rpm: at(twice(['e1', 'ERRPM,E,1,500.0,,A'], ['e1', 'IIRPM,E,1,0.0,,A']), 5, 5.5), prc: at(twice(['e1', 'ERPRC,50.0,A,,V,,V,B,0'], ['e1', 'IIPRC,0.0,A,,V,,V,B,0']), 5, 5.5),
      steer: at(steer, 5, 5.5), strip: [5, 5.5].map(s => value(s).text), orders: [5, 5.5].map(s => { const h = picture.at(s).conningRudder; return [words(h).slice(0, 3), marks(h).filter(m => m[0] === 'ink')]; }) };
  },

  // Two rudders, the starboard one without a valid angle from 5 s: the other is still called the port one. An order for each likewise.
  twin() {
    const p = panel(Array.from({ length: 10 }, (_, s) => [rec(s, 'a', `AGRSA,5.0,${s < 5 ? 'A' : 'V'},-15.0,A`), rec(s, 'b', `AGROR,4.0,${s < 5 ? 'A' : 'V'},-14.0,A,B`)]).flat());
    return [3, 7].map(s => { const shown = p.at(s); return [rowsOf(shown), words(shown.conningRudder).slice(0, 3), marks(shown.conningRudder)]; });
  },

  // Without any of these values the panel stays for what can be looked for with the speed alone.
  speedOnly() {
    const nav = rows => ({ series: rows }), gps = [rec(1, 'g', 'GPHDT,90.0,T')];
    return [panel(gps, true, nav([{ sog: 5, stw: null }])), panel(gps, true, nav([{ sog: null, stw: null }])), panel(gps)].map(p => p.details.hidden);
  },

  // The strip under the player: the tooltip of a value under the mouse waits until the mouse has left it.
  tooltip() {
    global.VDR = V; window.addEventListener = () => {};
    const Ship = new Function(fs.readFileSync(SRC + '/view_ship.js', 'utf8') + '\nreturn VDRShipView;')(), records = Array.from({ length: 10 }, (_, s) => rec(s, 'a', 'AGRSA,5.0,A,,V')), p = panel(records);
    const strip = { offsetHeight: 0, style: {} }, patched = [], own = VDRViewUtil.patch; VDRViewUtil.patch = (el, html) => patched.push([el === strip, html]);
    const ship = Ship.create({ $: id => id === 'shipNow' ? strip : {}, tr, esc: String, sourceLabel: String, S: {}, T0: 0, ofs: () => 0, queryMs: t => t * 1000, reviewStart: () => 0, reviewEnd: () => 9000, nav: V.navSeries(records), ownReports: [], ownAge: 10000, conningRows: p.view.rows, conningValue: p.view.value });
    strip.onmouseout(); const early = patched.length; ship.tick(3.5); ship.tick(4.5); patched.length = 0; strip.onmouseout(); VDRViewUtil.patch = own;
    return { early, after: patched.map(([on, html]) => [on, /data-k="rudder" title="([^"]*)"/.exec(html)[1]]) };
  },

  // The strip and the exports of a ship heading 90: over the ground 6.2 kn the other way, 0.4 kn the other way, across, half a knot astern of the beam, ahead, and without a heading.
  astern() {
    const track = [[6.2, 270], [.4, 270], [4, 0], [4, 352.8], [4, 95], [6.2, 270, false]].flatMap(([sog, cog, heading = true], i) => [rec(i * 20, 'g', `GPVTG,${cog},T,,M,${sog},N,,K,A`), ...(heading ? [rec(i * 20, 'h', 'HEHDT,90.0,T')] : [])]);
    const { ship, of } = stateLine(track, 120), out = [];
    for (let i = 0; i < 6; i++) { ship.tick(i * 20 + 1); out.push([of('sog'), ship.shipState.at(i * 20 + 1)[3], ship.briefAt(i * 20000 + 1000)[2].value, ship.items(i * 20 + 1)[3][2]]); }
    const said = ['zh-TW', 'en', 'ja', 'zh-CN'].map(locale => { I18N.setLocale(locale); ship.refreshLanguage(1); return of('sog'); });
    return { out, said };
  },

  // One rudder report and one order that nothing follows, after 40 s, 33 minutes and five hours: on the screen, and in the transcript export, the copied table and the video.
  ages() {
    const records = [rec(0, 'r', 'AGRSA,5.0,A,,V'), rec(0, 't', 'RCETL,000000.00,O,04,20,,0'), rec(0, 't', 'RCETL,000000.00,A,03,20,,0')], p = panel(records), { ship, of } = stateLine(records, 20000, p.view);
    const bell = p.view.rows.find(r => r.key.startsWith('telegraph')).key.replace('|', '\\|');
    return [40, 1970, 18608].map(s => { ship.tick(s); const shown = p.at(s), row = ship.shipState.at(s), brief = ship.briefAt(s * 1000).map(x => x.value), items = ship.items(s);
      return { strip: [of('rudder'), of(bell)], panel: [...shown.conningList.matchAll(/（[^）]*前）/g)].map(m => m[0]), bar: words(shown.conningRudder).join(), keys: words(shown.conningGauges).filter(x => /[◀■]/.test(x)),
        exports: [row[4], row[5], ...brief.slice(-2), ...items.slice(4, 6).map(x => x[2])] }; });
  },

  // Astern, one log on one input gives the speed through the water with a direction (VBW) and without one (VHW) in turns: what each place says of it from second to second.
  turns() {
    const VALUES = require(SRC + '/view_values.js'), TREND = require(SRC + '/view_trend.js'), records = Array.from({ length: 60 }, (_, s) => rec(s, 'a', s % 2 ? 'VDVHW,90.0,T,,M,4.3,N,8.0,K' : 'VDVBW,-4.2,0.0,A,-4.1,0.0,A'));
    const { ship, nav, of } = stateLine(records, 60), p = panel(records), one = f => [...new Set(Array.from({ length: 50 }, (_, s) => f(s + 5.5)))];
    const column = VALUES.columns({ lanes: [], nav, positions: [], wind: undefined, tr, sourceLabel: String }).find(c => c.head === 'STW (kn)');
    return { strip: one(s => { ship.tick(s); return of('stw'); }), video: one(s => ship.items(s).find(x => x[0] === 'stw')[2]), transcript: one(s => ship.shipState.at(s)[4]), values: one(s => column.at(s * 1000)), panel: one(s => rowsOf(p.at(s)).join('; ')),
      curve: [...new Set(nav.series.map(o => o.stw).filter(v => v != null))], found: [...new Set(TREND.speeds(nav, 0, 60000, tr)[0].series[0].points.map(x => x[1]))] };
  },

  // Values next to zero and next to north: written as 0.0 they have no side, no sign, and no 360.
  small() {
    const records = [rec(1, 'h', 'HEHDT,359.97,T'), rec(1, 'g', 'GPVTG,359.96,T,,M,5.0,N,,K,A'), rec(1, 'a', 'AGRSA,-0.04,A,,V'), rec(1, 'a', 'AGHTD,V,,,H,,,,,,359.98,,,T,,,,359.96'), rec(1, 't', 'HEROT,-0.04,A'), rec(1, 'e', 'ERRPM,S,0,-0.04,-0.04,A'),
      rec(1, 'e', 'ERPRC,-0.4,A,,V,,V,B,0'), rec(1, 'l', 'VDVBW,-0.04,-0.04,A,,,V,,V,,V')], shown = panel(records).at(2), { ship } = stateLine(records, 5);
    const TREND = require(SRC + '/view_trend.js'), lanes = TREND.lanes(V.conningSeries(records).values, 0, 5000, { tr, sourceLabel: String, rowLabel: String, lever: String });
    return { rows: rowsOf(shown), bar: words(shown.conningRudder)[0], ship: words(shown.conningGauges), strip: ship.items(2).slice(1, 5).map(x => x[2]), curves: lanes.map(l => l.text(l.series[0].points[0][1])) };
  },

  // Every instrument says from 6 s to 11 s that it has no valid value: what each place shows of the one before.
  ended() {
    const TREND = require(SRC + '/view_trend.js'), VALUES = require(SRC + '/view_values.js'), records = Array.from({ length: 20 }, (_, s) => {
      const off = s > 5 && s < 12, st = off ? 'V' : 'A', v = x => off ? '' : x;
      return [`AGRSA,20.0,${st},,V`, `AGROR,25.0,${st},,V,B`, `AGHTD,V,,,${v('H')},N,,,,,90.0,,,T,,,,90.0`, `ERRPM,S,1,9${s % 2}.0,8${s % 2}.0,${st}`, `ERPRC,50.0,${st},,V,,V,B,0`, `TIROT,30.0,${st}`,
        `WIMWV,45.0,R,12.0,N,${st}`, `VDVBW,9.0,0.5,${st},,,V,,V,,V`, `SDDPT,${v('20.0')},0.5,`, `ERTRD,1,${v(s % 2 ? '50.0' : '40.0')},P,,,`].map(body => rec(s, 'a', body));
    }).flat();
    const p = panel(records), values = V.conningSeries(records).values, names = { tr, sourceLabel: String, rowLabel: String, lever: String }, lanes = TREND.lanes(values, 0, 20000, names);
    const wind = VALUES.columns({ lanes: [], nav: { points: {} }, positions: [], wind: values.wind, tr, sourceLabel: String }), at = s => ({ rows: rowsOf(p.at(s)).map(x => x.split(': ')[1]),
      ship: marks(p.shown.conningGauges).length, bar: words(p.shown.conningRudder).slice(0, 2), curves: lanes.map(l => TREND.valueAt(l.series[0], s * 1000)?.value ?? null), wind: wind.map(c => c.at(s * 1000)) });
    const both = panel(records.flatMap(r => r.s.startsWith('$AGRSA') ? [r, rec(r.t / 1000, 'b', 'AGRSA,5.0,A,,V')] : [])), rudder = s => both.view.value(both.view.rows[0], s * 1000);
    return { labels: p.view.rows.map(r => r.label()), at: [5, 6, 11, 12].map(at), lengths: Object.fromEntries(Object.entries(values).filter(([, list]) => list.length).map(([k, list]) => [k, list.length])), both: [5, 9].map(s => rudder(s).text), brief: rudder(9).shown };
  },

  // The place in command sends its order; another place says in turn that it has none, and from 7 s on the place in command says so itself.
  otherPlace() {
    const turns = (order, other, gone) => panel(Array.from({ length: 20 }, (_, i) => rec(i / 2, 'a', i % 2 ? other : i < 14 ? order : gone)));
    return [turns('AGROR,20.0,A,,V,B', 'AGROR,,V,,V,S', 'AGROR,,V,,V,B'), turns('ERPRC,20.0,A,,V,,V,B,1', 'ERPRC,,V,,V,,V,C,1', 'ERPRC,,V,,V,,V,B,1'), turns('ERTRC,1,20.0,P,,V,,B', 'ERTRC,1,,V,,V,,S', 'ERTRC,1,,V,,V,,B')]
      .map(p => [5, 5.5, 8].map(s => rowsOf(p.at(s))[0].split(': ')[1]));
  },

  // The override of the autopilot from 5 s to 9 s, a pitch and a lever a little beyond 100 %, and an order of 0.0 without a side.
  beyond() {
    const htd = (s, override, order, side) => rec(s, 'a', `AGHTD,${override},${order},${side},H,N,,,,,90.0,,,T,A,A,,90.0`);
    const steer = panel(Array.from({ length: 15 }, (_, s) => htd(s, s >= 5 && s < 10 ? 'A' : 'V', '1.0', 'L'))), events = V.conningSeries(Array.from({ length: 15 }, (_, s) => htd(s, s >= 5 && s < 10 ? 'A' : 'V', '1.0', 'L'))).events;
    const engine = panel(Array.from({ length: 9 }, (_, s) => [rec(s, 'e', `ERRPM,S,1,,${s ? '-100.4' : '20.0'},A`), rec(s, 'e', `ERPRC,${s ? '-100.4' : '20.0'},A,,V,,V,B,0`)]).flat());
    const orders = V.conningSeries([rec(1, 'a', 'AGHTD,V,10.0,L,S'), rec(2, 'a', 'AGHTD,V,0.0,,S'), rec(3, 'a', 'AGHTD,V,5.0,,S')]).values.steer.map(x => x.rudder);
    return { steer: [4, 7, 11].map(s => rowsOf(steer.at(s))[0]), events: events.filter(e => e.kind === 'steer').map(e => [e.t / 1000, e.mode]), engine: rowsOf(engine.at(8)), orders };
  },

  // A closed panel draws nothing; opening it draws the current moment, and an unchanged picture is not written again.
  closed() {
    const p = panel([rec(1, 'a', 'AGRSA,5.0,A,,V'), rec(1, 'e', 'RCETL,,A,03,30,B,1')], false);
    p.at(2);
    const before = { ...p.draws };
    p.details.open = true; p.details.ontoggle();
    const opened = { ...p.draws };
    p.at(3);
    return { before, opened, after: { ...p.draws }, none: panel([rec(1, 'g', 'TIROT,5.0,A')]).at(2) };
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown gauge test');
console.log(JSON.stringify(cases[name]()));
