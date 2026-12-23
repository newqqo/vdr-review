'use strict';
// Fixed Node entry point for test_vdr_ais.py (AIS aids to navigation, base stations, rescue aircraft and safety
// messages, vdr.js decodeAis). Every identity, name, position and text is invented.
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
  // How long the last report stays on the map: a vessel, then a station.
  age() {
    const track = [[0, 1, 2]], of = (minutes, ...limits) => { const r = W.targetAt(track, minutes * 60000, ...limits); return r ? r.faded : null; };
    return { vessel: [2, 4, 11].map(m => of(m)), station: [2, 4, 11, 31].map(m => of(m, W.STATION_FADE_MS, W.STATION_HIDE_MS)) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
