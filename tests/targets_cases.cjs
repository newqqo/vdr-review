'use strict';
// Fixed Node entry point for test_vdr_targets.py: range, bearing, CPA and TCPA of AIS targets, their order and what
// they said about themselves (view_targets.js, vdr.js decodeAis). Every identity, position and text is invented.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
const T = require(SRC + '/view_targets.js'), V = require(SRC + '/vdr.js');
const round = (o, n = 3) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(n) + 0 : v]));
const mile = 1 / 60;

const bits = (value, width) => (BigInt(value) & ((1n << BigInt(width)) - 1n)).toString(2).padStart(width, '0');
const text = (value, chars) => [...value.padEnd(chars, '@')].map(c => bits(c.charCodeAt(0) % 64, 6)).join('');
function sentences(body, sec, seq = 1) {
  const fill = (6 - body.length % 6) % 6, padded = body + '0'.repeat(fill); let payload = '';
  for (let i = 0; i < padded.length; i += 6) { const v = parseInt(padded.slice(i, i + 6), 2); payload += String.fromCharCode(v + (v < 40 ? 48 : 56)); }
  const parts = payload.match(/.{1,56}/g);
  return parts.map((part, i) => { const line = `AIVDM,${parts.length},${i + 1},${parts.length > 1 ? seq : ''},A,${part},${i === parts.length - 1 ? fill : 0}`;
    return { t: sec * 1000, port: 3, s: '!' + line + '*' + [...line].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0') }; });
}
const voyage = (mmsi, { imo = 0, type = 0, destination = '' }) => bits(5, 6) + '00' + bits(mmsi, 30) + '00' + bits(imo, 30) + text('SYN01', 7) + text('SYNTHETIC ONE', 20) + bits(type, 8)
  + bits(50, 9) + bits(30, 9) + bits(8, 6) + bits(7, 6) + bits(1, 4) + bits(0, 20) + bits(85, 8) + text(destination, 20) + '00';

const cases = {
  approach() {
    const own = { lat: 0, lon: 0, sog: 10, cog: 0 };
    return {
      // Head on, 6 miles apart at 10 kn each: met in 18 minutes.
      headOn: round(T.approach(own, { lat: 6 * mile, lon: 0, sog: 10, cog: 180 })),
      // 3 miles on the beam, crossing towards us at the same speed.
      crossing: round(T.approach(own, { lat: 3 * mile, lon: 3 * mile, sog: 10, cog: 270 })),
      passed: round(T.approach(own, { lat: -2 * mile, lon: 0.5 * mile, sog: 0, cog: null })),
      together: round(T.approach(own, { lat: 0, lon: -1 * mile, sog: 10, cog: 0 })),
      silent: round(T.approach(own, { lat: 0, lon: 1 * mile, sog: null, cog: null })),
      noCourse: round(T.approach(own, { lat: 0, lon: 1 * mile, sog: 5, cog: null })),
      dateLine: round(T.approach({ lat: 60, lon: 179.99, sog: 0, cog: null }, { lat: 60, lon: -179.99, sog: 0, cog: null })),
    };
  },
  ahead() {
    return { north: round(T.ahead({ lat: 60, lon: 10, sog: 12, cog: 90 }, 300000), 6), over: round(T.ahead({ lat: 0, lon: 179.999, sog: 60, cog: 90 }, 60000), 6),
      unknown: T.ahead({ lat: 1, lon: 2, sog: null, cog: 90 }, 60000) };
  },
  order() {
    const rows = [['1', 3, 0.4, 5, 'B'], ['2', 1, 2, -4, ''], ['3', 2, null, null, 'A'], ['4', 0.5, 0.1, -1, 'C']].map(([mmsi, range, cpa, tcpa, name]) => ({ mmsi, range, cpa, tcpa, name }));
    const order = (key, down = false) => T.sorted(rows, key, down).map(r => r.mmsi).join('');
    return { range: order('range'), far: order('range', true), cpa: order('cpa'), cpaDown: order('cpa', true), tcpa: order('tcpa'), name: order('name'),
      close: [[0.4, 5], [0.4, 13], [0.6, 5], [0.4, -1], [0.4, null], [null, null]].map(([cpa, tcpa]) => T.close({ cpa, tcpa }, { cpa: 0.5, tcpa: 12 })) };
  },
  statements() {
    const m = 200000101, d = V.decodeAis([...sentences(voyage(m, { imo: 9000001, type: 71, destination: 'PORT ONE' }), 0), ...sentences(voyage(m, { imo: 9000001, type: 71, destination: 'PORT ONE' }), 360),
      ...sentences(voyage(m, { destination: 'PORT TWO' }), 720), ...sentences(voyage(200000102, {}), 730),
      ...sentences(bits(24, 6) + '00' + bits(200000103, 30) + '01' + bits(37, 8) + bits(0, 42) + text('SYN03', 7) + bits(5, 9) + bits(5, 9) + bits(2, 6) + bits(2, 6) + bits(0, 6), 740)]);
    const list = d.details[m].destinations;
    return { details: d.details, statics: d.statics[m], at: [-1, 0, 719999, 720000].map(ms => T.destinationAt(list, ms)), types: [30, 32, 52, 71, 89, 99, 0, 38, null].map(T.shipType) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
