'use strict';
// Fixed Node entry point for test_vdr_nmea.py: what one sentence says and the clock against it (nmea.js), and how the files
// behind VDR hang together. All sentences and times are invented.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src');
const N = require(SRC + '/nmea.js');

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const iso = ms => ms == null ? null : new Date(ms).toISOString();

const cases = {
  sentence() {
    const good = nmea('HEHDT,90.0,T'), star = good.indexOf('*');
    const checks = new Uint8Array(3);
    return { checksum: [good, good.slice(0, star) + good.slice(star).toLowerCase(), good.replace('90.0', '91.0'), good.slice(0, star), good.slice(0, -1), good + '0', '$HEHDT,90.0,T*ZZ'].map(N.checksumOk),
      noted: [N.recordChecksum(good, checks, 1), N.recordChecksum(good + '0', checks, 3), [...checks]],
      fields: N.fields('$GPGLL,1000.0,N,,E*5A'),
      numbers: [['12.5', 0, 360], ['-.5', -1, 1], ['7.', 0, 9], ['361', 0, 360], ['', 0, 9], ['1e3', 0, 9999], [' 5', 0, 9], ['5A', 0, 99], [undefined, 0, 9]].map(a => N.finiteField(...a)),
      ports: [null, 'd1', 'c10', 12, 'c2', 9].sort(N.byPort) };
  },
  // A sentence cut short has no checksum either. It is left out between two of the same source that have one, and at the end after such a one; a source that sends none is read.
  cut() {
    const V = require(SRC + '/vdr.js'), rmc = 'GPRMC,000000,A,1000.0,N,12000.0,E,12.5,274.3,010130,,,A', list = [];
    const run = (...bodies) => {
      const records = bodies.map((s, i) => ({ t: i * 1000, port: 'c1', s })), checks = new Uint8Array(records.length);
      V.markCut(records, checks); const marked = checks.reduce((n, x) => n + x / 2, 0), n = V.navSeries(records, undefined, checks), sum = V.streamSummary(records, undefined, checks);
      return { marked, sog: [...new Set(n.points.sog.v)], cog: [...new Set(n.points.cog.v)], n: n.points.sog.v.length, bad: sum.reduce((a, o) => a + o.bad_checksum, 0) };
    };
    const whole = n => Array(n).fill(nmea(rmc)), bare = n => Array(n).fill('$' + rmc);
    return { cut: run(...whole(15), '$' + rmc.slice(0, rmc.indexOf('4.3')), ...whole(15), '$' + rmc.slice(0, rmc.indexOf('2.5'))), never: run(...bare(30)), mixed: run(...whole(15), ...bare(15)),
      // One in eight; one at the very end; one before all others, which may be from another device. Other sentences of the input say nothing of these.
      often: run(...Array(4).fill([...whole(7), '$' + rmc.slice(0, rmc.indexOf('4.3'))]).flat()), few: run(...whole(2), ...bare(1)).marked, first: run(...bare(1), ...whole(9)).marked, others: run(...Array(50).fill(nmea('GPVTG,40,T,,M,5,N,,K,A')), ...bare(3)).marked };
  },
  // A date that does not exist is refused and does not disturb the next one that does.
  dates() {
    return [[2028, 2, 29], [2030, 2, 29], [2028, 2, 29, 23, 59, 59, 990], [2030, 1, 1, 24], [2030, 1, 1, 0, 0, 60], [2030, 13, 1], [2030, 1, 1.5], [2030, 12, 31, 12]].map(a => iso(N.strictUtc(...a)));
  },
  // Two seconds after midnight. Sentences without a date take the day that is nearest to the receive time.
  times() {
    const t = Date.UTC(2030, 0, 1, 0, 0, 2), at = body => iso(N.sentenceUtc(nmea(body), t));
    return { gga: at('GPGGA,235959.50,1000.0,N,12000.0,E,1,08,1,0,M,0,M,,'), none: at('GPGGA,235959.50,,,,,0,00,,,,,,,'), gns: at('GNGNS,000001.00,1000.0,N,12000.0,E,AN,08,1,0,,,'),
      rmc: at('GPRMC,235958.0,A,1000.0,N,12000.0,E,1.0,2.0,311229,,,A'), old: at('GPRMC,000000,A,1000.0,N,12000.0,E,1.0,2.0,010199,,,A'), void: at('GPRMC,235958.0,V,,,,,,,311229,,,N'),
      zda: at('GPZDA,000001.25,01,01,2030,00,00'), gll: at('GPGLL,1000.0,N,12000.0,E,000000.7,A,A'), other: at('HEHDT,90.0,T'),
      damaged: iso(N.sentenceUtc(nmea('GPZDA,000001,01,01,2030,00,00').replace('2030', '2031'), t)) };
  },
  // [receive time, difference] in ms. A step after fifty reports; one odd report is none; whole seconds; a date 1024 weeks early.
  clock() {
    const check = (n, difference, start = 100) => N.collectSeries(N.timeCheck(Array.from({ length: n }, (_, i) => [start + i * 1000, difference(i)]).reverse()));
    const early = 1024 * 7 * 86400000;
    return { step: check(100, i => i < 50 ? 250 : 2250), odd: check(100, i => i === 50 ? 2250 : 250), whole: check(80, i => i < 40 ? 8000 : 9000, 0), early: check(5, () => early + 500) };
  },
  // Most sentences are sent again and again. What one says is worked out once, but stands for each copy: on every input, at every time, where one copy was cut short, and with thousands of others in between that come once.
  again() {
    const V = require(SRC + '/vdr.js'), records = [], sent = [], add = (port, s) => records.push({ t: records.length * 1000, port, s });
    for (let i = 0; i < 12000; i++) {
      sent.push(i < 9000 ? i / 100 : 90);
      add('c1', nmea('HEHDT,' + sent[i].toFixed(2) + ',T')); add('c1', nmea('TIROT,5.0,A')); add('c2', nmea('TIROT,5.0,A')); add('c2', nmea('TIROT,7.0,A').replace('7', '8'));
    }
    const checks = new Uint8Array(records.length), cut = 4 * 11000; checks[cut] = 2;
    const nav = V.navSeries(records, undefined, checks), { rot } = V.conningSeries(records, undefined, checks).values, heard = records.filter((r, i) => i % 4 === 0 && i !== cut).map(r => r.t);
    const read = N.remembered(s => { asked++; return s + '!'; }), right = list => list.every(s => read(s) === s + '!'); let asked = 0;
    const count = (n, of) => { asked = 0; return right(Array.from({ length: n }, (_, i) => 'S' + of(i))) && asked; };
    return { headings: nav.points.hdg.v.join() === sent.filter((_, i) => i !== 11000).join(), times: nav.points.hdg.t.join() === heard.join(), rot: [rot.length, rot.every((x, i) => x.port === 'c' + (1 + i % 2) && x.rot === 5 && x.talker === 'TI' && x.t === records[4 * (i >> 1) + 1 + i % 2].t)],
      streams: V.streamSummary(records, undefined, checks).map(o => [o.port, o.count, o.types, o.bad_checksum]), unchecked: V.streamSummary(records).map(o => o.bad_checksum),
      // How often a sentence is looked into: three that keep coming; 10,000 that come once; again the three, straight on for a while and then as before; and with every third a new one.
      asked: [count(9000, i => i % 3), count(10000, i => 10 + i), count(90000, i => i % 3) < 45000, count(9000, i => i % 3), count(30000, i => i % 3 ? 0 : 'n' + i) < 10010] };
  },
  // The inputs 1 and '1' are two; one without a number and one with an empty name as well.
  inputs() {
    const V = require(SRC + '/vdr.js'), s = nmea('HEHDT,90.0,T'), records = [1, '1', null, undefined, '', '1', 1].map((port, t) => ({ t, port, s }));
    return { index: V.sourceIndex(records).map(g => [g.port, g.t]), streams: V.streamSummary(records).map(o => [o.port, o.count]) };
  },
  // The sentences of a file are held once each, as a text of their own: whatever is in them stays, also among thousands that come once, and the text of the file is let go.
  async once() {
    const V = require(SRC + '/vdr.js'), S = require(SRC + '/sources.js'), line = (port, s) => '00:01.00;S' + port + ';' + s + '\r\n';
    const load = async text => {
      const bytes = Buffer.from(text, 'latin1'), log = { path: 'made up.dat', start: 0, format: 'hldb', sha256: 'made up', file: { size: bytes.length, arrayBuffer: async () => bytes } }, rows = [];
      for await (const { result } of S.navigationFiles([log], { sha256: async () => log.sha256 })) rows.push(...result.r);
      return rows;
    };
    require('node:v8').setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc'), heap = () => { gc(); return process.memoryUsage().heapUsed / 1e6; }, before = heap();
    const rows = await load([line(1, nmea('HEHDT,90.0,T')), line(2, nmea('WIMWV,045.0,R,10.0,N,A'))].join('').repeat(1500) + ('x'.repeat(98) + '\r\n').repeat(80000));
    await load(line(1, nmea('HEHDT,90.0,T')));   // the text matched last is kept
    let megabytes = heap() - before;
    // On a busy computer the compiler, at work beside the program, may still hold the text for a moment.
    for (let i = 0; i < 100 && megabytes > 1; i++) { await new Promise(r => setTimeout(r, 20)); megabytes = heap() - before; }
    const many = Array.from({ length: 60000 }, (_, i) => line(1 + i % 12, i % 3 ? '$ZZTXT,' + i : '$ZZTXT,"\\\u00e9\u00ff')).join(''), read = await load(many);
    return { rows: [rows.length, ...rows.slice(0, 2).map(r => [r.port, r.s])], megabytes, read: [read.length, require('node:util').isDeepStrictEqual(read, [...V.parseLog(Buffer.from(many, 'latin1'), 0, { format: 'hldb' })])] };
  },
  // The files in the order of the page, each with only those before it; and what VDR hands out of them.
  parts() {
    const order = /MAIN_MODULES = \(([\s\S]*?"app\.js")\)/.exec(fs.readFileSync(SRC + '/../build.py', 'utf8'))[1].match(/(?<=")\w+\.js(?=")/g);
    const files = { VDRNmea: 'nmea.js', VDRAis: 'ais.js', VDRConning: 'conning.js', VDRJrc: 'jrc.js', VDR: 'vdr.js' }, box = {};
    box.self = box; vm.createContext(box);
    for (const file of order.filter(name => Object.values(files).includes(name))) vm.runInContext(fs.readFileSync(SRC + '/' + file, 'utf8'), box);
    const V = require(SRC + '/vdr.js'), handed = {}, copies = [], names = [];
    for (const [name, file] of Object.entries(files).slice(0, -1)) {
      const part = require(SRC + '/' + file);
      handed[file] = Object.keys(part).filter(key => key in V).sort();
      copies.push(...handed[file].filter(key => V[key] !== part[key])); names.push(...handed[file]);
      if (Object.keys(box[name]).join() !== Object.keys(part).join()) throw Error('another module in the page: ' + file);
    }
    return { loaded: Object.keys(box).filter(key => key in files), page: Object.keys(box.VDR).join() === Object.keys(V).join(), handed, copies, own: Object.keys(V).filter(key => !names.includes(key)).sort(), missing: Object.keys(V).filter(key => V[key] === undefined) };
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown sentence test');
Promise.resolve(cases[name]()).then(r => console.log(JSON.stringify(r)));
