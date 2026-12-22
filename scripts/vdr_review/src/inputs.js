// @ts-check
// 感測器輸入：FURUNO 的類比輸入（電壓）、HLD-B 的 $VRXDR（接點與轉換器原始數值）與 Danelec 的 $PDAND（接點）。名稱、接點的意思與換算都取自錄音自帶的設定。
// Sensor inputs: the voltage inputs of FURUNO recorders, the contacts and converter counts that HLD-B recorders send as
// $VRXDR, and the contacts that Danelec recorders send as $PDAND. Names, contact states and scales come from the recording's own settings; without a scale only the raw reading is given.
(function (/** @type {any} */ root) {
  'use strict';
  /** Full scale of the converters. A reading at the limit is an open or overloaded input, not a value. */
  const TOP_VOLTS = 10 * 32767 / 32768, BOTTOM_VOLTS = -10, TOP_COUNTS = 4095;
  /** Just past the end of a curve the end value holds (a stopped shaft reads a little under its zero point): 5% of the curve's length. */
  const EDGE = 0.05;
  /** Contacts are sent every second or so. After a minute without a report their state is no longer known. */
  const PAUSE = 60000;
  /** A contact that changes this often is a control signal, such as the orders to a steering gear pump, and no event: 20 changes or more, on average one in three minutes or more. */
  const BUSY = 20, BUSY_EVERY = 180000;

  /**
   * @typedef {[number, number][]} Scale raw reading and value, in rising order of the raw reading
   * @typedef {{ t: number, raw: number, value: number | null }} Sample UTC ms, raw reading, and the value where the scale applies
   * @typedef {{ key: string, id: number, name: string, category: string, unit: string, rawUnit: string, scaled: boolean,
   *   kind: 'rudder' | 'order' | 'rpm' | null, samples: Sample[] }} Analog
   * @typedef {{ time: number, state: number, until: number, quiet: boolean }} State from `time`, last confirmed at `until`; quiet = not a change
   * @typedef {{ number: number, name: string, port: string, id: string, type: 'DI' | 'AI', unit: string, on: string, off: string, curve: Scale | null }} Sensor
   */

  /**
   * What an input measures, from its recorded name. A rudder angle without a unit is taken as degrees; a speed has to say
   * that it is in revolutions per minute, because a tachometer may as well be recorded in percent.
   * @param {string} name @param {string} unit @returns {Analog['kind']}
   */
  function kindOf(name, unit) {
    if (/PUMP|MOTOR|PRESS|TEMP|LEVEL|LIMIT|FAIL|ALARM/i.test(name)) return null;
    const order = /\b(?:ORDER|COMMAND|DEMAND)\b/i.test(name);
    if (/\bRUDDER\b/i.test(name) || order && /\bSTEERING GEAR\b/i.test(name)) return !unit || /^(?:deg(?:rees?)?\.?|°)$/i.test(unit) ? order ? 'order' : 'rudder' : null;
    if (!order && /\b(?:TACHO\w*|ROTAT\w* SPEED|(?:SHAFT|ENGINE|PROPELLER) (?:SPEED|REV\w*|RPM)|RPM)\b/i.test(name) && !/TURBO|THRUSTER/i.test(name))
      return /^(?:rpm|r\/min|rev\/min|min-1)$/i.test(unit) ? 'rpm' : null;
    return null;
  }

  /** Two-point calibration of a voltage input, extended past both points. @param {Scale | null} scale @param {number} volts */
  function fromVolts(scale, volts) {
    if (!scale || volts >= TOP_VOLTS || volts <= BOTTOM_VOLTS) return null;
    const [[x1, y1], [x2, y2]] = scale;
    return y1 + (volts - x1) * (y2 - y1) / (x2 - x1);
  }

  /** Converter counts on the recorded curve, straight lines between its points. @param {Scale | null} curve @param {number} raw */
  function fromCounts(curve, raw) {
    if (!curve || !(raw > 0 && raw < TOP_COUNTS)) return null;
    const first = curve[0], last = curve[curve.length - 1], edge = (last[0] - first[0]) * EDGE;
    if (raw <= first[0]) return first[0] - raw <= edge ? first[1] : null;
    if (raw >= last[0]) return raw - last[0] <= edge ? last[1] : null;
    let i = 1;
    while (curve[i][0] < raw) i++;
    const [x1, y1] = curve[i - 1], [x2, y2] = curve[i];
    return y1 + (raw - x1) * (y2 - y1) / (x2 - x1);
  }

  /** The settings in effect at a UTC ms. @template T @param {(T & { start: number })[]} versions @param {number} ms @returns {T | undefined} */
  function configAt(versions, ms) {
    let i = versions.length - 1;
    while (i > 0 && versions[i].start > ms) i--;
    return versions[i];
  }

  /**
   * Voltage inputs of a FURUNO recording, one entry per configured input (also when it sent nothing). An input that is
   * renamed during the recording becomes a second entry; a new calibration applies from the block that has it.
   * @param {{ id: number, time: number, volts: number, blockStart: number }[]} records
   * @param {{ start: number, analog: { id: number, name: string, category: string, unit: string, scale: Scale | null }[] }[]} versions
   * @returns {Analog[]}
   */
  function voltages(records, versions) {
    const inputs = /** @type {Map<string, Analog>} */ (new Map()), keys = new Set();
    const entry = (/** @type {any} */ c) => {
      const id = JSON.stringify([c.id, c.name, c.unit]);
      let input = inputs.get(id);
      if (!input) {
        let key = 'a' + c.id;
        for (let n = 2; keys.has(key); n++) key = 'a' + c.id + '.' + n;
        keys.add(key);
        inputs.set(id, input = { key, id: c.id, name: c.name, category: c.category, unit: c.unit, rawUnit: 'V', scaled: false, kind: kindOf(c.name, c.unit), samples: [] });
      }
      if (c.scale) input.scaled = true;
      return input;
    };
    const maps = new Map(versions.map(v => [v, new Map(v.analog.map(c => [c.id, { scale: c.scale, input: entry(c) }]))]));
    for (const r of records) {
      const c = maps.get(configAt(versions, r.blockStart))?.get(r.id);
      if (c) c.input.samples.push({ t: r.time, raw: r.volts, value: fromVolts(c.scale, r.volts) });
    }
    // Two readings carry the same whole second; the sort keeps their recorded order.
    for (const input of inputs.values()) input.samples.sort((a, b) => a.t - b.t);
    return [...inputs.values()].sort((a, b) => a.id - b.id);
  }

  /**
   * The states of contacts that report again and again. A contact's first state, and the same state after a pause, is where
   * the reports begin, not a change.
   */
  function stateLog() {
    const states = /** @type {Map<number, State[]>} */ (new Map());
    return {
      note(/** @type {number} */ id, /** @type {number} */ state, /** @type {number} */ t) {
        const list = states.get(id) || states.set(id, []).get(id), last = list[list.length - 1];
        if (last && last.state === state && t - last.until <= PAUSE) last.until = t;
        else list.push({ time: t, state, until: t, quiet: !last || last.state === state });
      },
      timeline: () => new Map([...states].sort((a, b) => a[0] - b[0])),
    };
  }

  /** Records in the order of their times. @template {{ t: number }} T @param {T[]} rows @returns {T[]} */
  const inOrder = rows => rows.some((r, i) => i && rows[i - 1].t > r.t) ? rows.sort((a, b) => a.t - b.t) : rows;

  /**
   * Contacts of a Danelec recording: `$PDAND,<group>,,<number of contacts>,<states>`, the states in hexadecimal with
   * contact 1 in the lowest bit. `named` is what the layout in the recording says about them. Null when none reports.
   * @param {{ t: number, port: any, s: string }[]} records @param {{ port: string, group: string, bit: number, name: string, off: string, on: string }[]} named
   * @param {(sentence: string) => boolean} valid checksum test @param {() => Promise<void>} [pause]
   * @returns {Promise<{ timeline: Map<number, State[]>, digital: any[], analog: Analog[], ports: Map<string, number>, tag: string } | null>}
   */
  async function points(records, named, valid, pause) {
    const log = stateLog(), by = new Map(), ports = new Map();
    const digital = named.map((c, i) => {
      const input = c.group + '-' + c.bit, twins = named.filter(d => d !== c && d.name === c.name);
      const which = (twins.some(d => d.group === c.group && d.bit === c.bit) ? c.port + ' ' : '') + input;
      const key = c.port + '|' + c.group;
      (by.get(key) || by.set(key, []).get(key)).push({ id: i + 1, bit: c.bit });
      return { id: i + 1, name: twins.length ? c.name + ' [' + which + ']' : c.name, category: '', on: c.on, off: c.off, input, busy: false };
    });
    let count = 0;
    for (const r of inOrder(records.filter(r => r.s.startsWith('$PDAND,')))) {
      if (pause && ++count % 4096 === 0) await pause();
      const f = r.s.slice(0, r.s.lastIndexOf('*')).split(','), group = by.get(r.port + '|' + f[1]?.toUpperCase());
      if (!group || f.length !== 5 || !/^\d{1,2}$/.test(f[3]) || !/^[0-9A-F]+$/i.test(f[4]) || f[4].length !== Math.ceil(+f[3] / 4) || !valid(r.s)) continue;
      ports.set(r.port, (ports.get(r.port) || 0) + 1);
      for (const { id, bit } of group) if (bit >= 1 && bit <= +f[3]) log.note(id, parseInt(f[4][f[4].length - 1 - (bit - 1 >> 2)], 16) >> (bit - 1 & 3) & 1, r.t);
    }
    const timeline = log.timeline();
    if (!timeline.size) return null;
    for (const [id, list] of timeline) {
      const changes = list.filter(x => !x.quiet).length;
      digital[id - 1].busy = changes >= BUSY && changes * BUSY_EVERY >= list[list.length - 1].until - list[0].time;
    }
    return { timeline, digital, analog: [], ports, tag: 'PDAND' };
  }

  /**
   * Contacts and converter counts of an HLD-B recording. Null when none of the configured sensors reports.
   * @param {{ t: number, port: any, s: string }[]} records @param {Sensor[]} sensors @param {(sentence: string) => boolean} valid checksum test
   * @param {() => Promise<void>} [pause] @returns {Promise<{ timeline: Map<number, State[]>, digital: any[], analog: Analog[], ports: Set<string> } | null>}
   */
  async function transducers(records, sensors, valid, pause) {
    const by = new Map(), log = stateLog();
    const digital = sensors.filter(s => s.type === 'DI').map(s => ({ id: s.number, name: s.name, category: '', on: s.on, off: s.off, input: s.id }));
    const analog = sensors.filter(s => s.type === 'AI').map(s => /** @type {Analog} */ ({ key: 'a' + s.number, id: s.number, name: s.name, category: '', unit: s.unit,
      rawUnit: '', scaled: !!s.curve, kind: kindOf(s.name, s.unit), samples: [] }));
    for (const s of sensors) {
      const key = s.port + '|' + s.id;
      (by.get(key) || by.set(key, []).get(key)).push({ s, analog: analog.find(a => s.type === 'AI' && a.id === s.number) });
    }
    const ports = new Set(sensors.map(s => s.port)), used = new Set();
    let count = 0;
    for (const r of inOrder(records.filter(r => ports.has(r.port) && r.s.slice(3, 7) === 'XDR,'))) {
      if (pause && ++count % 4096 === 0) await pause();
      if (!valid(r.s)) continue;
      // Type, reading, unit and name of each transducer; a sentence with another number of fields is left alone.
      const f = r.s.slice(0, r.s.lastIndexOf('*')).split(',');
      if (f.length % 4 !== 1) continue;
      for (let i = 1; i < f.length; i += 4) for (const { s, analog: input } of by.get(r.port + '|' + f[i + 3]) || []) {
        used.add(r.port);
        if (input) {
          if (f[i] !== 'S' && /^\d{1,5}$/.test(f[i + 1])) input.samples.push({ t: r.t, raw: +f[i + 1], value: fromCounts(s.curve, +f[i + 1]) });
        } else if (f[i] === 'S' && /^[01]$/.test(f[i + 1])) log.note(s.number, +f[i + 1], r.t);
      }
    }
    const timeline = log.timeline();
    if (!timeline.size && !analog.some(a => a.samples.length)) return null;
    return { timeline, digital, analog, ports: used };
  }

  /**
   * Puts scaled rudder, order and speed inputs where the conning views look for them, but only where the recording has no
   * standard sentence for it (RSA, ROR, RPM). `signed` marks an angle whose sign was set on board and names no side.
   * @param {Record<string, any[]>} values S.conning.values @param {Analog[]} analog
   */
  function fill(values, analog) {
    const own = (/** @type {string} */ kind, /** @type {(x: Sample, port: string) => any} */ report) => analog.filter(a => a.kind === kind)
      .flatMap(a => a.samples.filter(x => x.value != null).map(x => report(x, a.key))).sort((a, b) => a.t - b.t);
    const angle = (/** @type {Sample} */ x, /** @type {string} */ port) => ({ t: x.t, port, talker: '', stbd: x.value, portSide: null, loc: '', signed: true });
    for (const kind of ['rudder', 'order']) if (!values[kind].length) values[kind] = own(kind, angle).filter(x => Math.abs(x.stbd) <= 90);
    // A speed sent under an identifier (XDR) does not say which shaft it is, so a named input still stands beside it.
    if (values.rpm.every(x => x.source === 'X')) values.rpm = values.rpm.concat(own('rpm', (x, port) => ({ t: x.t, port, talker: '', source: 'I', n: 0, rpm: x.value, pitch: null }))).sort((a, b) => a.t - b.t);
  }

  const api = { PAUSE, kindOf, fromVolts, fromCounts, configAt, voltages, transducers, points, fill };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRInputs = api;
})(typeof self !== 'undefined' ? self : this);
