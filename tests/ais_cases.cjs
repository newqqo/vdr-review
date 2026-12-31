'use strict';
// Fixed Node entry point for test_vdr_ais.py (AIS aids to navigation, base stations, rescue aircraft and safety
// messages, ais.js decodeAis). Every identity, name, position and text is invented.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
const V = require(SRC + '/vdr.js'), W = require(SRC + '/view_vessels.js');

const bits = (value, width) => (BigInt(value) & ((1n << BigInt(width)) - 1n)).toString(2).padStart(width, '0');
const text = (value, chars = value.length) => [...value.padEnd(chars, '@')].map(c => bits(c.charCodeAt(0) % 64, 6)).join('');
const at = degrees => Math.round(degrees * 600000);
const sentences = (body, kind = 'VDM', seq = 1) => {
  const fill = (6 - body.length % 6) % 6, padded = body + '0'.repeat(fill);
  let payload = '';
  for (let i = 0; i < padded.length; i += 6) { const v = parseInt(padded.slice(i, i + 6), 2); payload += String.fromCharCode(v + (v < 40 ? 48 : 56)); }
  const parts = payload.match(/.{1,56}/g);
  return parts.map((part, i) => {
    const line = `AI${kind},${parts.length},${i + 1},${parts.length > 1 ? seq : ''},A,${part},${i === parts.length - 1 ? fill : 0}`;
    return '!' + line + '*' + [...line].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
  });
};
const recs = (sec, body, kind, port = 3) => sentences(body, kind).map(s => ({ t: sec * 1000, port, s }));
const head = (type, mmsi) => bits(type, 6) + '00' + bits(mmsi, 30);
const aid = (mmsi, { type = 30, name, lat, lon, second = 20, off = 0, virtual = 0, extra = '' }) => head(21, mmsi) + bits(type, 5) + text(name.slice(0, 20), 20) + '1'
  + bits(at(lon), 28) + bits(at(lat), 27) + bits(0, 30) + bits(1, 4) + bits(second, 6) + bits(off, 1) + bits(0, 8) + '0' + bits(virtual, 1) + '00' + text(extra);
const base = (mmsi, lat, lon) => head(4, mmsi) + bits(2030, 14) + bits(1, 4) + bits(1, 5) + bits(8, 5) + bits(0, 6) + bits(0, 6) + '1' + bits(at(lon), 28) + bits(at(lat), 27) + bits(1, 4) + bits(0, 30);
// A base station's report with the UTC it broadcasts; `fields` replaces date and time parts.
const clock = (mmsi, utc, { sync = 0, repeat = 0, fields = {} } = {}) => {
  const d = new Date(utc), f = { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), ...fields };
  return bits(4, 6) + bits(repeat, 2) + bits(mmsi, 30) + bits(f.y, 14) + bits(f.mo, 4) + bits(f.d, 5) + bits(f.h, 5) + bits(f.mi, 6) + bits(f.s, 6) + '1'
    + bits(at(181), 28) + bits(at(91), 27) + bits(7, 4) + bits(0, 11) + bits(sync, 2) + bits(0, 17);
};
const plane = (mmsi, { lat, lon, altitude = 300, speed = 120, course = 455 }) => head(9, mmsi) + bits(altitude, 12) + bits(speed, 10) + '1' + bits(at(lon), 28) + bits(at(lat), 27) + bits(course, 12) + bits(0, 40);
const ship = (mmsi, lat, lon, second = 0) => head(1, mmsi) + bits(0, 4) + bits(0, 8) + bits(100, 10) + '1' + bits(at(lon), 28) + bits(at(lat), 27) + bits(900, 12) + bits(90, 9) + bits(second, 6) + bits(0, 25);
const broadcast = (mmsi, words) => head(14, mmsi) + '00' + text(words);
/** A class A ship's static report. */
const voyage = (mmsi, name, destination, callsign = 'SYN01') => head(5, mmsi) + '00' + bits(0, 30) + text(callsign, 7) + text(name, 20) + bits(70, 8)
  + bits(50, 9) + bits(30, 9) + bits(8, 6) + bits(7, 6) + bits(1, 4) + bits(0, 20) + bits(85, 8) + text(destination, 20) + '00';
const addressed = (mmsi, to, words) => head(12, mmsi) + '00' + bits(to, 30) + '00' + text(words);

const cases = {
  stations() {
    const d = V.decodeAis([...recs(180, aid(992000001, { name: 'SYNTHETIC BUOY 1', lat: -12.25, lon: 100.5, off: 1 })),
      ...recs(0, aid(992000001, { name: 'SYNTHETIC BUOY 1', lat: -12.25, lon: 100.5 })),
      ...recs(1, aid(992000002, { type: 9, name: 'SYNTHETIC LONG NAME ', lat: 1, lon: -170.125, second: 60, off: 1, virtual: 1, extra: 'TWO' })),
      ...recs(2, aid(992000003, { type: 1, name: 'SYNTHETIC NAME TWENT', lat: 2, lon: 3, extra: 'Y MORE' })),
      ...recs(3, aid(992000004, { name: 'NO POSITION', lat: 91, lon: 181 })),
      ...recs(4, base(2000001, 10.5, 20.25)), ...recs(5, plane(111200001, { lat: 5, lon: 6 })),
      ...recs(6, plane(111200001, { lat: 5.1, lon: 6.1, altitude: 4095, speed: 1023, course: 3600 })), ...recs(7, ship(200000101, 7, 8))]);
    return { stations: d.stations, vessels: Object.keys(d.positions), names: Object.keys(d.statics) };
  },
  // VDR time against the UTC of base stations: one steady with a 3 s step, one that does not take UTC directly and is a
  // day out, one with both kinds, one whose date is 1024 weeks early; repeated messages, messages without a time and the ship's own (VDO) do not count.
  shoreTimes() {
    const T0 = Date.UTC(2030, 0, 1, 8, 0, 0), all = [];
    for (let i = 0; i < 80; i++) {
      const t = T0 / 1000 + i * 10;
      all.push(...recs(t - 0.1, clock(2000001, (t + (i < 40 ? 0 : 3)) * 1000)));
      all.push(...recs(t + 0.9 + i % 50, clock(2000002, (t - 86400) * 1000, { sync: 1 })));
      if (i < 5) all.push(...recs(t + 0.2, clock(2000003, t * 1000)), ...recs(t + 7, clock(2000003, t * 1000, { sync: 2 })));
      if (i < 20) all.push(...recs(t + 0.3, clock(2000006, (t - 1024 * 7 * 86400) * 1000)));
      if (i < 9) all.push(...recs(t + 40, clock(2000001, t * 1000, { repeat: 1 })), ...recs(t, clock(2000004, t * 1000), 'VDO'));
    }
    for (const fields of [{ y: 0 }, { mo: 0 }, { d: 0 }, { h: 24 }, { mi: 60 }, { s: 60 }]) all.push(...recs(T0 / 1000, clock(2000005, T0, { fields })));
    const d = V.decodeAis(all);
    return { times: d.shoreTimes.map(({ steps, ...x }) => ({ ...x, steps: x.direct ? steps.map(s => [(s.t - T0) / 1000, s.delta_s]) : null })), none: V.decodeAis(recs(0, ship(200000101, 7, 8))).shoreTimes };
  },
  // A 48-character message closed by an empty second sentence, and an empty part that closes nothing.
  emptyPart() {
    const line = body => ({ t: 0, port: 3, s: '!' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0') });
    const whole = sentences(aid(992000005, { name: 'SYNTHETIC NAME TWENT', lat: 2, lon: 3, extra: 'YX' }) + '0000')[0].split(',')[5];
    const count = parts => Object.values(V.decodeAis(parts.map(line)).stations.aid).map(x => [x.name, x.track.length]);
    return { length: whole.length, closed: count(['AIVDM,2,1,6,A,' + whole + ',0', 'AIVDM,2,2,6,A,,0']), open: count(['AIVDM,2,1,6,A,' + whole + ',0']), alone: count(['AIVDM,1,1,,A,,0', 'AIVDM,2,1,6,A,,0']) };
  },
  texts() {
    const d = V.decodeAis([...recs(0, broadcast(2000001, 'SYNTHETIC NOTICE 1')), ...recs(0.2, broadcast(2000001, 'SYNTHETIC NOTICE 1'), 'VDM', 4),
      ...recs(30, broadcast(2000001, 'SYNTHETIC NOTICE 1')), ...recs(200, broadcast(2000001, 'SYNTHETIC NOTICE 1')),
      ...recs(40, addressed(200000101, 200000102, 'SYNTHETIC REPLY'), 'VDO')]);
    return V.eventsInWindow(d.texts.sort((a, b) => a.t - b.t), 0, 300000).map(e => [e.t / 1000, e.kind, e.sentence, e.tag, e.text, e.count, e.last / 1000]);
  },
  identity() {
    const id = 200000101, read = (...rows) => V.decodeAis(rows.flat()).ownIdentity;
    const details = (name, imo, kind = 'VDO') => recs(1, head(5, id) + '00' + bits(imo, 30) + bits(0, 42) + text(name, 20) + bits(0, 192), kind);
    const other = details('SYNTHETIC OTHER', 9000001, 'VDM'), position = recs(0, ship(id, 7, 8), 'VDO');
    const own = details('SYNTHETIC OWN', 9000000), different = recs(2, ship(200000102, 7, 8), 'VDO');
    const bad = own.map(r => ({ ...r, s: r.s.slice(0, -2) + (r.s.endsWith('00') ? '01' : '00') }));
    return { traffic: read(other), incomplete: read(own[0]), bad: read(bad), position: read(position, other),
      full: read(position, own, details('', 0), other), mixed: read(own, different, position),
      renamed: read(own, details('SYNTHETIC NEW', 0), own), changed: read(own, details('', 9000001)),
      reserved: read(details('', 10000000)), classB: read(recs(0, head(24, id) + '00' + text('SYNTHETIC B', 20), 'VDO')),
      extended: read(recs(0, head(19, id) + bits(0, 105) + text('SYNTHETIC B', 20) + bits(0, 49), 'VDO')) };
  },
  // The same report again, from a relay or on another input, is no new place at the later time: the first one counts, whatever the order of the records.
  // A ship at rest whose reports carry no second may send the same one again and again.
  again() {
    const each = (n, step, make) => Array.from({ length: n }, (_, i) => make(i * step)).flat(), times = d => Object.values(d.positions).map(list => list.map(r => r[0] / 1000));
    const sails = (mmsi, sec) => ship(mmsi, 7 + sec / 1e4, 8, sec % 60), relayed = body => body.slice(0, 6) + '01' + body.slice(8);
    const twice = V.decodeAis(each(6, 10, s => [...recs(s, sails(200000101, s), 'VDO'), ...recs(s + 3, sails(200000101, s), 'VDO', 4)]));
    const still = second => times(V.decodeAis(each(7, 10, s => recs(s, ship(200000102, 7, 8, second ?? s % 60)))))[0].length;
    return { relay: times(V.decodeAis(each(6, 10, s => [...recs(s, sails(200000102, s)), ...recs(s + 5, relayed(sails(200000102, s)))]).reverse())),
      inputs: [...times(twice), twice.ownFixes.map(f => [f.t / 1000, f.port].join())], length: twice.positions[200000101][0].length,
      still: [undefined, 59, 60, 63].map(still), later: [30, 31].map(s => times(V.decodeAis([...recs(0, sails(200000102, 5)), ...recs(s, sails(200000102, 5))]))[0]),
      heard: times(V.decodeAis([...recs(0, sails(200000101, 5), 'VDO'), ...recs(1, sails(200000101, 5))]))[0] };
  },
  // Message 19 also says who the ship is; what it leaves empty is kept from message 24.
  longB() {
    const long = (mmsi, name = '', kind = 0, [a, b, c, d] = [0, 0, 0, 0]) => head(19, mmsi) + bits(0, 8) + bits(52, 10) + '1' + bits(at(8), 28) + bits(at(7), 27) + bits(900, 12) + bits(90, 9) + bits(5, 6) + bits(0, 4)
      + text(name, 20) + bits(kind, 8) + bits(a, 9) + bits(b, 9) + bits(c, 6) + bits(d, 6) + bits(1, 4) + bits(0, 7);
    const short = mmsi => [...recs(0, head(24, mmsi) + '00' + text('SHORT NAME', 20)), ...recs(1, head(24, mmsi) + '01' + bits(36, 8) + bits(0, 42) + text('SYN02', 7) + bits(9, 9) + bits(4, 9) + bits(1, 6) + bits(3, 6) + bits(0, 6))];
    const say = list => { const d = V.decodeAis(list), id = Object.keys(d.positions)[0]; return [d.positions[id].map(r => r.slice(1, 6)), d.statics[id], d.details[id]?.type]; };
    return { alone: say(recs(5, long(200000103, 'SYNTHETIC YACHT', 37, [10, 5, 2, 2]))), kept: say([...short(200000104), ...recs(5, long(200000104))]) };
  },
  // A second part whose first one is lost, before two whole messages with the same number.
  tail() {
    const say = list => { const d = V.decodeAis(list); return Object.keys(d.statics).map(id => [d.statics[id].name, d.details[id].destinations?.map(x => x[1]).join()]); };
    const [one, two, three] = ['ONE', 'TWO', 'THREE'].map((name, i) => recs([0, 5, 9][i], voyage(200000101 + i, 'SHIP ' + name, 'PORT ' + name)));
    return say([one[1], ...two, ...three]);
  },
  // Behind the first @ of a name stands what was there before it. A message is one text: only the filling at its end goes.
  leftover() {
    const d = V.decodeAis([...recs(0, voyage(200000101, 'NEW NAME@LEFTOVER', 'NEWPORT@OLDPORT', 'AB@C')), ...recs(1, aid(992000006, { name: 'BUOY@OLD NAME', lat: 2, lon: 3 })), ...recs(2, broadcast(2000001, 'CALL VTS@PORT NOW') + text('', 3))]);
    return [d.statics[200000101].name, d.statics[200000101].callsign, d.details[200000101].destinations[0][1], d.stations.aid['992000006'].name, d.texts[0].text];
  },
  // The own ship's messages say when the position was typed in, estimated or is not there; those of others are left out.
  own() {
    const seconds = [10, 60, 61, 62, 63, 20], d = V.decodeAis([...seconds.flatMap((s, i) => recs(i * 10, ship(200000101, 7, 8, s), 'VDO')), ...recs(60, ship(200000101, 91, 181, 60), 'VDO'),
      ...recs(15, ship(200000102, 7, 8, 62)), ...recs(70, ship(200000101, 7, 8, 5), 'VDO')]);
    return { changes: d.fixChanges.map(e => [e.t / 1000, e.kind, e.talker, e.port, e.sentence, e.prev?.state ?? null, e.state]), fixes: d.ownFixes.map(f => [f.t / 1000, f.fix ?? null]) };
  },
  // Times of a shore export that say no zone themselves: the heading of the column may name it, else the chosen zone counts.
  shoreZone() {
    const G = require(SRC + '/gatehouse.js'), at = (heading, time) => { const t = G.parseCsvText(heading + ',mmsi,lat,lon\n' + time + ',200000101,1,2\n', 9).tracks['200000101'][0][0]; return new Date(t).toISOString().slice(11, 16); };
    const plain = '2031-05-06 08:00:00';
    return { utc: at('timestamp_utc', plain), cst: at('Timestamp_CST', plain), chosen: at('timestamp', plain), said: at('timestamp_cst', '2031-05-06T08:00:00Z') };
  },
  // A quote inside a ship name, one that is never closed, and two of them hundreds of rows apart: every row stays a row.
  quotes() {
    const G = require(SRC + '/gatehouse.js'), row = (i, name) => [new Date(Date.UTC(2030, 0, 1) + i * 1000).toISOString(), 200000101 + i % 3, name, 1 + i / 1e4, 2, 5].join(',');
    const read = odd => { const r = G.parseCsvText(['timestamp,mmsi,name,latitude,longitude,sog', ...Array.from({ length: 600 }, (_, i) => row(i, odd[i] ?? 'SYNTHETIC'))].join('\r\n')); return [r.rows, r.skipped, r.names[200000101]]; };
    return { inside: read({ 300: 'SYN "A' }), open: read({ 300: '"SYN' }), end: read({ 597: 'SYN "A"' }), two: read({ 3: '"SYN', 402: 'SYN"' }), proper: read({ 597: '"SYN ""A"", B"' }), lines: G.splitCsv('a,b,c\n1,"x,\r\ny",3\n4, "5, 6" ,7'),
      hours: ['2030-01-01 08:00:00+00', '2030-01-01T08:00:00+08', '2030-01-01 08:00:00.5-0330'].map(s => (G.parseTime(s, 9) - Date.UTC(2030, 0, 1)) / 3600000) };
  },
  // A report received by several base stations counts once, also out of order and beside another place in the same second; the name sent last counts, wherever it stands; the text in UTF-8 or Big5.
  sameReports() {
    const G = require(SRC + '/gatehouse.js'), row = (time, place, name) => ['2030-01-01 08:00:' + time, 200000101, name, place].join(',');
    const text = (...names) => ['timestamp_utc,mmsi,name,lat,lon', row('02', '1.5,2', names[0]), row('02', '1.50,2.0', names[0]), row('02', '1.6,2', ''), row('01', '1.5,2', names[1]), row('02', '1.6,2', names[0]), row('02', '-0,0', ''), row('02', '0,-0', names[0]), row('01', '1.5,2', names[1])].join('\n');
    const r = G.parseCsvText(text('SYN A', 'SYN B')), big5 = [0xA6, 0x58, 0xA6, 0xA8], bytes = (...parts) => new Uint8Array(parts.flatMap(p => typeof p === 'string' ? [...Buffer.from(p)] : p));
    // The last character of a table's field can be cut in two, and one odd byte does not change the encoding of the rest.
    const read = (...parts) => [G.isUtf8(bytes(...parts)), G.decodeText(bytes(...parts))];
    return { rows: r.rows, name: r.names[200000101], track: r.tracks[200000101].map(p => [p[0] / 1000 % 60, p[1] + 0, p[2] + 0]),
      texts: [read('A ', big5, ' B'), read('A ', big5, [0xA6], 'B'), read('合成', [0xE5, 0x90], ' B'), read([0xEF, 0xBB, 0xBF], '合'), read('A'), read()] };
  },
  // The own ship's track in a file from ashore, by day: points for the days shown and up to a number, lines for all, and none to a wrong position.
  history() {
    const read = name => require('node:fs').readFileSync(SRC + '/' + name, 'utf8'), view = read('view_map.js'), D = require(SRC + '/dsp.js');
    const part = (from, to) => { const a = view.indexOf(from), b = view.indexOf(to, a); if (a < 0 || b < 0) throw Error('not found: ' + from); return view.slice(a, b); };
    const shown = new Set(), heard = [], flat = g => g.items.flatMap(x => x.items ? flat(x) : [x]);
    const L = { layerGroup: () => ({ items: [], addTo(to) { if (to === map) shown.add(this); else to.items.push(this); return this; }, clearLayers() { this.items.length = 0; } }),
      polyline: line => ({ line, addTo(g) { g.items.push(this); return this; }, bindTooltip() { return this; }, setLatLngs() {} }), circleMarker: point => ({ point, bindTooltip() { return this; }, addTo(g) { g.items.push(this); } }) };
    const map = { hasLayer: g => shown.has(g), removeLayer: g => shown.delete(g), on: (types, f) => heard.push(f) }, day = 86400000, T0 = Date.UTC(2030, 0, 1);
    const run = (days, step) => {
      const track = Array.from({ length: Math.floor(days * day / step) }, (_, i) => [T0 + i * step, 1 + Math.sin(i * step / 1e7) / 10, 2, 5, 0, 0]);
      track[7] = [track[7][0], 40, 50, 5, 0, 0]; shown.clear(); heard.length = 0;
      const S = { csv: { tracks: { own: track } } }, box = Function('L', 'map', 'S', 'ownM', 'DSP', 'VDRVesselsView', 'tz', 'fmtDT', 'W0', 'here', 'esc', 'tr', 'overlayLabels', 'layerControl', part('  const history = [];\n  function ownHistory()', '  // The grid follows') + 'return history;')(
        L, map, S, 'own', D, W, () => 0, ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' '), T0, r => [r[1], r[2]], String, String, [], { addOverlay() {}, removeLayer() {} });
      const count = () => { const all = box.flatMap(e => flat(e.layer)); return { points: all.filter(x => x.point).length, wrong: all.filter(x => x.point?.[0] === 40).length, joined: all.filter(x => x.line).reduce((n, x) => n + x.line.flat().length, 0), across: all.some(x => x.line?.flat().some(p => p[0] === 40)) }; };
      const first = count(); for (const e of box.slice(1)) { shown.delete(e.layer); for (const f of heard) f({ layer: e.layer }); }
      return { positions: track.length, days: box.length, all: first, one: count() };
    };
    return { short: run(2, 60000), long: run(30, 10000) };
  },
  // The selected ship's track: two ships with one number are two lines, a wrong position none, whoever received them.
  otherLines() {
    const view = require('node:fs').readFileSync(SRC + '/view_map.js', 'utf8'), D = require(SRC + '/dsp.js'), a = view.indexOf('  function drawOtherStatic() {'), code = view.match(/^  const linesOf = .*$/m)[0] + '\n' + view.slice(a, view.indexOf('\n  }\n', a) + 5);
    const near = Array.from({ length: 20 }, (_, i) => [i * 30000 + 7000, 1, 2, 0, null, 0]), far = Array.from({ length: 100 }, (_, i) => [i * 6000, 1.2 - i / 20000, 2, 1.8, 180, 180]), wrong = far.map((r, i) => i === 50 ? [r[0], 5, 5, 2, 180, 180] : r);
    const run = (source, track) => {
      const lines = [], el = { value: 'x', checked: false }, poly = { setLatLngs() {}, unbindTooltip() {}, bindTooltip() {} }, sources = { vdr: {}, gatehouse: {} }; sources[source].x = track;
      Function('othPoly', 'othTracks', 'osel', '$', 'esc', 'names', 'tr', 'aisSources', 'otherTrack', 'L', 'DSP', 'VDRVesselsView', 'here', 'fleet', code + 'drawOtherStatic();')(poly, { clearLayers() {} }, el, () => el, String, {}, String, sources, () => track,
        { polyline: line => ({ bindTooltip() { return this; }, addTo() { lines.push(line.flat().length); } }) }, D, W, r => [r[1], r[2]]);
      return lines;
    };
    const both = [...near, ...far].sort((p, q) => p[0] - q[0]);
    return { both: run('gatehouse', both).sort((p, q) => p - q), wrong: run('gatehouse', wrong), vdr: run('vdr', both).sort((p, q) => p - q) };
  },
  // Under way with both AIS and GPS. Keep the reports as received for the strip and the transcript.
  ownTrack() {
    const { stateOf } = require(SRC + '/view_ship.js'), { queryMs } = require(SRC + '/view_util.js');
    const messages = [0, 10, 16, 20].flatMap(t => recs(t, t === 16 ? ship(200000101, 91, 181, 60) : ship(200000101, 1 + t / 10000, 2, t), 'VDO'));
    const ais = V.decodeAis(messages), gps = Array.from({ length: 21 }, (_, i) => ({ t: i * 1000, lat: 1, lon: 2, tag: 'GPGGA', port: 2 }));
    const track = W.ownTrack({ vdo: ais.ownFixes, gps, changes: ais.fixChanges, from: 0, to: 20000 });
    const state = stateOf({ ...track, nav: { series: [] }, queryMs, tr: (key, args) => args?.value ?? key, sourceLabel: String, conningRows: [], alerts: [] });
    const csv = state.columns(0, () => 0);
    return [5, 10, 16, 20].map(t => {
      const position = state.items(t)[0];
      return [track.ownAt(t * 1000)?.[0] ?? null, position[3]?.t ?? null, position[2], csv.at(t)[0]];
    });
  },
  // The own AIS all the time and the receiver for a third of it: which one is used when they say that a position is estimated or typed in.
  estimatedTrack() {
    const at = (n, step, fix) => Array.from({ length: n }, (_, i) => ({ t: i * step, lat: 1, lon: 2, ...(fix && { fix }) }));
    const used = (vdo, gps, from = 0) => W.ownTrack({ vdo, gps, changes: [], from, to: from + 60000 }).ownReports === gps ? 'gps' : 'ais';
    return { both: used(at(31, 2000), at(20, 1000)), fix: used(at(31, 2000, 'estimated'), at(20, 1000)), none: used(at(31, 2000, 'estimated'), at(20, 1000, 'manual')), own: used(at(20, 1000), at(61, 1000, 'estimated')),
      // Nothing in the period itself: ten minutes around it.
      before: used(at(31, 2000, 'estimated'), at(20, 1000), 120000) };
  },
  // The own ship on the map between two positions: her AIS is up to 12 s apart, GPS comes every second. A jump to a position finds it, and AIS layers switched on again show that moment.
  place() {
    const view = require('node:fs').readFileSync(SRC + '/view_map.js', 'utf8'), part = (from, to) => { const a = view.indexOf(from); return view.slice(a, view.indexOf(to, a)); },
      code = part('  function drawMap(t) {', '  // After a language change') + part('  // Switched on again, the AIS layers', '  return { map, ');
    const rest = new Proxy(function () {}, { get: (_, k) => k === Symbol.toPrimitive ? () => 0 : k === 'length' ? 0 : rest, set: () => true, apply: () => rest });
    const make = (reports, source = 'vdo') => {
      const nodes = { map: { dataset: {} }, mapstatus: { dataset: {} } }, heard = [], drawn = [], targets = {}, stationLayer = {}, map = { on: (_, f) => heard.push(f), hasLayer: () => true, removeLayer() {} };
      const fixes = reports.map(([t, lat, lon, lost]) => ({ t, lat, lon, lost }));
      const { own, ownAt } = W.ownTrack({ vdo: [], gps: [], [source]: fixes, changes: [], from: fixes[0].t, to: fixes.at(-1).t });
      const own_ = { own, ownAt, targets, stationLayer, map, queryMs: t => Math.round(t * 1e6) / 1000, hAt: () => null, dims: () => null, near: (...p) => p, $: id => nodes[id] ||= {}, drawTargets: ms => drawn.push(ms), tNow: () => 7.5 };
      const page = new Proxy(own_, { has: (_, k) => typeof k === 'string' && !(k in globalThis), get: (o, k) => k === Symbol.unscopables ? undefined : k in o ? o[k] : rest });
      const drawMap = Function('page', 'with (page) {' + code + ' return drawMap; }')(page);
      return { at: t => { drawMap(t); return nodes.map.dataset.navState; }, seen: t => { drawMap(t); return nodes.map.dataset.shipLat ? [+nodes.map.dataset.shipLat, nodes.map.dataset.interpolated] : null; }, hull: t => W.placeAt(own, t * 1000)?.slice(0, 2) ?? null, switched() { drawn.length = 0; for (const layer of [targets, {}, stationLayer]) for (const f of heard) f({ layer }); return drawn; } };
    };
    const ais = make([[0, 1, 2], [11900, 1, 2.001], [71800, 1, 2.002], [131900, 1, 2.003]]), gps = make([[0, 1, 2], [10000, 1, 2], [20100, 1, 2]], 'gps'), fix = 1893484980380, lost = make([[0, 1, 2], [10000, 1, 2, 20000], [50000, 1, 2.001]]);
    // One wrong position, a tenth of a degree off.
    const wrong = make([[0, 1, 2], [10000, 1.1, 2], [20000, 1, 2]]), slow = make([[0, 1, 2], [50000, 1.1, 2], [100000, 1, 2]]);
    return { wrong: [5, 10, 15, 20].map(wrong.seen), slow: [5, 20, 55, 70, 100].map(slow.seen), hull: [5, 10, 15, 35, 50].map(lost.hull), ais: [5, 40, 100, 131.9].map(ais.at), gps: [5, 15].map(gps.at), lost: [19.9, 20, 35, 50].map(lost.at), jump: make([[fix, 1, 2], [fix + 180000, 1, 2]]).at(1893484980.3799998), switched: ais.switched() };
  },
  // Another source for the positions of the same ship: the sizes and the mark for a moored ship stay as they are.
  source() {
    const app = require('node:fs').readFileSync(SRC + '/app.js', 'utf8'), a = app.indexOf("  $('aisSource').onchange ="), code = app.slice(a, app.indexOf('\n', a));
    return [['5', '5'], ['5', ''], ['', '5']].map(([before, after]) => {
      const calls = [], el = {}, osel = { value: before };
      Function('$', 'osel', 'refreshCandidates', 'otherChanged', 'saveExtra', 'recalc', code)(() => el, osel, () => { osel.value = after; }, keep => calls.push(keep), () => {}, () => calls.push('recalc'));
      el.onchange(); return calls;
    });
  },
  /** The mark "moored" of the vessel chosen, as the source and the reviewer change it: [marked, metres north of the own ship after 0 and 50 minutes, size to the bow]. */
  moored() {
    const nodes = {}, $ = id => nodes[id] ||= { value: '', checked: false, textContent: '', title: '' }, osel = $('other'), one = '200000002', two = '200000003';
    osel.options = [{}];
    Object.defineProperty(osel, 'innerHTML', { set(h) { this.options = [...h.matchAll(/<option value="([^"]*)"/g)].map(m => ({ value: m[1], textContent: '' })); if (!this.options.some(o => o.value === this.value)) this.value = ''; } });
    const north = (s, metres, sog) => [s * 1000, 22 + metres / 111132, 120, sog, 0, 0], every = (from, to, step, f) => { const out = []; for (let s = from; s <= to; s += step) out.push(f(s)); return out; };
    // Heard by the ship while she lay alongside; the file has the rest, when she left.
    const alongside = every(0, 540, 180, s => north(s, 200, 0)), whole = [...every(0, 600, 60, s => north(s, 200, 0)), ...every(610, 3600, 10, s => north(s, 200 + (s - 600) * 3, 6))];
    $('aisSource').value = 'vdr-first';
    const v = W.create({ $, tr: k => k, esc: String, rawText() {}, fmtClock: String, S: { csv: { tracks: { [one]: whole }, names: {} } }, T0: 0, DUR: 3600, ais: { positions: { [one]: alongside, [two]: every(0, 3600, 180, s => north(s, 400, 0)) }, statics: { [one]: { A: 80, B: 20, C: 8, D: 8 }, [two]: { A: 60, B: 20, C: 8, D: 8 } } },
      ownM: null, ownSt: { A: 100, B: 20, C: 10, D: 10 }, own: every(0, 3600, 1, s => [s * 1000, 22, 120]), ownHdgAt: () => 0, reviewStart: () => 0, reviewEnd: () => 3600000, timeAt: place => place, afterModel() {} });
    const now = () => { v.recalc(); const at = s => { const o = v.samples()[s][5]; return o && Math.round((o[0] - 22) * 111132); }; return [$('fixed').checked, at(0), at(3000), +$('tA').value]; };
    const choose = m => { v.choose(m); v.otherChanged(); return now(); }, source = mode => { $('aisSource').value = mode; v.refreshCandidates(); v.otherChanged(true); return now(); };
    const out = { chosen: choose(one), sources: ['gatehouse', 'vdr-first'].map(source) };
    $('tA').value = 91; $('fixed').checked = false;
    return { ...out, byHand: ['vdr', 'gatehouse', 'vdr-first'].map(source), another: choose(two) };
  },
  // How long the last report stays on the map: a vessel, then a station.
  age() {
    const track = [[0, 1, 2]], of = (minutes, ...limits) => { const r = W.targetAt(track, minutes * 60000, ...limits); return r ? r.faded : null; };
    return { vessel: [2, 4, 11].map(m => of(m)), station: [2, 4, 11, 31].map(m => of(m, W.STATION_FADE_MS, W.STATION_HIDE_MS)) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
