// @ts-check
// 感測器輸入：FURUNO 的類比輸入（電壓）、HLD-B 的 $VRXDR（接點與轉換器原始數值）與 Danelec 的 $PDAND、XDR 與逐位狀態（接點）。名稱、接點的意思與換算都取自錄音自帶的設定。
// 另外，不論廠牌，句子裡自己寫著名稱的開關（例如航行燈控制盤、主機操縱位置）照句子裡的名稱列出。
// Sensor inputs: the voltage inputs of FURUNO recorders, the contacts and converter counts that HLD-B recorders send as
// $VRXDR, and the contacts in Danelec recordings. Names, contact states and scales come from the recording's own settings; without a scale only the raw reading is given.
// Switches that carry their name in the sentence, such as those of a navigation light panel, are listed under that name for every make.
(function (/** @type {any} */ root) {
  'use strict';
  /** @type {typeof import('./vdr.js')} */
  const { remembered } = typeof module !== 'undefined' && module.exports ? require('./vdr.js') : root.VDR;
  /** Full scale of the converters. A reading at the limit is an open or overloaded input, not a value. */
  const TOP_VOLTS = 10 * 32767 / 32768, BOTTOM_VOLTS = -10, TOP_COUNTS = 4095;
  /** Just past the end of a curve the end value holds (a stopped shaft reads a little under its zero point): 5% of the curve's length. */
  const EDGE = 0.05;
  /** Contacts are sent every second or so. After a minute without a report their state is no longer known. */
  const PAUSE = 60000;
  /** A contact that changes this often is a control signal, such as the orders to a steering gear pump, and no event: 20 changes or more, on average one in three minutes or more. */
  const BUSY = 20, BUSY_EVERY = 180000;
  /** Switches named in the sentence are numbered from here on, above the numbers in any settings; no more than MAX_NAMED are listed. */
  const NAMED_FROM = 1000000, MAX_NAMED = 500, STATED = /^\$..XDR,[A-Z],([^,]+),,(\d)(?:\*|$)/;
  // A damaged sentence can still have the right checksum by chance, so a name is plain text.
  // One watch alarm system writes only the last digit of the checksum, after a zero.
  function lastDigitOk(/** @type {string} */ s) {
    const star = s.length - 3;
    let x = 0;
    for (let i = 1; i < star; i++) x ^= s.charCodeAt(i);
    return s.slice(star).toUpperCase() === '*0' + (x & 15).toString(16).toUpperCase();
  }
  const inWords = name => /^[ -#%-~]+$/.test(name) && /[A-Za-z]{2}/.test(name);
  /** The fields of a sentence, which some devices send without a checksum. */
  const fieldsOf = (/** @type {string} */ s) => { const star = s.lastIndexOf('*'); return (star < 0 ? s : s.slice(0, star)).split(','); };

  /**
   * @typedef {[number, number][]} Scale raw reading and value, in rising order of the raw reading
   * @typedef {{ t: number, port: any, s: string }} Sent a sentence, with its UTC ms and its input
   * @typedef {{ t: number, raw: number, value: number | null }} Sample UTC ms, raw reading, and the value where the scale applies
   * @typedef {{ key: string, id: number, name: string, category: string, unit: string, rawUnit: string, scaled: boolean,
   *   kind: 'rudder' | 'order' | 'rpm' | null, samples: Sample[] }} Analog
   * @typedef {{ time: number, state: number, until: number, quiet: boolean, late?: boolean }} State from `time`, last confirmed at `until`; quiet = not a change; late = changed at some time in a silence before `time`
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
    const states = /** @type {Map<number, State[]>} */ (new Map()), reports = /** @type {Map<number, { count: number, waits: number[] }>} */ (new Map());
    return {
      note(/** @type {number} */ id, /** @type {number} */ state, /** @type {number} */ t) {
        const list = states.get(id) || states.set(id, []).get(id), last = list[list.length - 1], report = reports.get(id) || reports.set(id, { count: 0, waits: [] }).get(id);
        report.count++;
        if (last && t - last.until > PAUSE) report.waits.push(t - last.until);
        if (last && last.state === state && t - last.until <= PAUSE) last.until = t;
        else list.push({ time: t, state, until: t, quiet: !last || last.state === state });
      },
      timeline: () => new Map([...states].sort((a, b) => a[0] - b[0])),
      /**
       * Some equipment reports a change at once and otherwise only every few minutes. Where at least a third of the waits
       * between reports are long, the state holds for one and a half times such a wait; PAUSE applies to all others.
       * Joins the states across those waits. @param {number} id
       */
      hold(id) {
        const list = states.get(id), { count, waits } = reports.get(id);
        if (!waits.length || waits.length * 3 < count - 1) return PAUSE;
        const pause = 1.5 * waits.sort((a, b) => a - b)[Math.floor(waits.length * 0.75)];
        states.set(id, list.reduce((/** @type {State[]} */ out, x) => {
          const last = out[out.length - 1];
          if (last && x.quiet && x.state === last.state && x.time - last.until <= pause) last.until = x.until; else out.push(x);
          return out;
        }, []));
        return pause;
      },
    };
  }

  /** Does a contact change all the time? @param {number} changes in the period @param {number} span the period, in ms */
  const often = (changes, span) => changes >= BUSY && changes * BUSY_EVERY > span;

  /**
   * Once all reports are in: how long the state of each contact holds, and which changes may have come earlier.
   * @param {ReturnType<typeof stateLog>} log @param {(id: number) => any} input the entry of a contact @returns {Map<number, State[]>}
   */
  function settle(log, input) {
    for (const id of log.timeline().keys()) input(id).pause = log.hold(id);
    const timeline = log.timeline();
    for (const list of timeline.values()) {
      // A state first seen more than a minute after the last report may have come at any time since then.
      list.forEach((x, i) => { if (i && !x.quiet && x.time - list[i - 1].until > PAUSE) x.late = true; });
    }
    return timeline;
  }

  /** What a sentence says when it comes from this input. @template T @param {(s: string, port: any) => T} read @returns {(r: { port: any, s: string }) => T} */
  const byInput = read => {
    const inputs = new Map();
    return ({ port, s }) => (inputs.get(port) || inputs.set(port, remembered(s => read(s, port))).get(port))(s);
  };
  /**
   * Hands over each record in which something is found, in the order of their times. @param {Sent[]} records
   * @param {(r: Sent) => any} wanted a quick look @param {(r: Sent) => any[]} read @param {(r: Sent, found: any[]) => void} use @param {() => Promise<void>} [pause]
   */
  async function inOrder(records, wanted, read, use, pause) {
    const rows = /** @type {Sent[]} */ ([]);
    let count = 0;
    for (const r of records) {
      if (pause && ++count % 4096 === 0) await pause();
      if (wanted(r)) rows.push(r);
    }
    if (rows.some((r, i) => i && rows[i - 1].t > r.t)) rows.sort((a, b) => a.t - b.t);
    for (const r of rows) {
      if (pause && ++count % 4096 === 0) await pause();
      const found = read(r);
      if (found.length) use(r, found);
    }
  }

  /**
   * A contact named by the layout in a Danelec recording: `word` is the kind of sentence. In `PDAND` the key is the group and
   * `at` the bit, counted from 1; in `XDR` the key is the identifier; elsewhere the key is the field (the address is 1) and `at` the digit in it.
   * @typedef {{ port: string, word: string, key: string | number, at: number, name: string, off: string, on: string }} NamedContact
   */

  /** The state of a contact in a sentence, or null. @param {NamedContact} c @param {string[]} f fields, the address first @returns {number | null} */
  function stateIn(c, f) {
    if (c.word === 'PDAND') { // group, nothing, number of contacts, states in hexadecimal with contact 1 in the lowest bit
      if (f.length !== 5 || f[1].toUpperCase() !== c.key || !/^\d{1,2}$/.test(f[3]) || !/^[0-9A-F]+$/i.test(f[4]) || f[4].length !== Math.ceil(+f[3] / 4) || c.at < 1 || c.at > +f[3]) return null;
      return parseInt(f[4][f[4].length - 1 - (c.at - 1 >> 2)], 16) >> (c.at - 1 & 3) & 1;
    }
    if (c.word === 'XDR') { // groups of type, value, unit and identifier
      for (let i = 1; i + 3 < f.length; i += 4) if (f[i] === 'S' && f[i + 3] === c.key) return /^[01]$/.test(f[i + 1]) ? +f[i + 1] : null;
      return null;
    }
    const digits = f[+c.key - 1] || '';
    return /^[01]+$/.test(digits) && c.at >= 1 && c.at <= digits.length ? +digits[c.at - 1] : null;
  }

  /**
   * Contacts of a Danelec recording. `named` is what the layout in the recording says about them. Null when none reports.
   * @param {{ t: number, port: any, s: string }[]} records @param {NamedContact[]} named
   * @param {(sentence: string) => boolean} valid checksum test @param {() => Promise<void>} [pause]
   * @param {(sentence: string) => boolean} [counted] sentences whose engine speed or telegraph step is counted already
   * @returns {Promise<{ timeline: Map<number, State[]>, digital: any[], analog: Analog[], ports: Map<string, number>, layout: boolean, used: WeakSet<object> } | null>} `used`: the records read here
   */
  async function points(records, named, valid, pause, counted = () => false) {
    const log = stateLog(), by = new Map(), ports = new Map(), used = new WeakSet(), inputOf = (/** @type {NamedContact} */ c) => c.word === 'PDAND' ? c.key + '-' + c.at : String(c.at || c.key);
    const digital = named.map((c, i) => {
      const input = inputOf(c), twins = named.filter(d => d !== c && d.name === c.name), key = c.port + '|' + c.word;
      const which = (twins.some(d => inputOf(d) === input) ? c.port + ' ' : '') + input;
      (by.get(key) || by.set(key, []).get(key)).push({ id: i + 1, c });
      return { id: i + 1, name: twins.length ? c.name + ' [' + which + ']' : c.name, category: '', on: c.on, off: c.off, input, source: c.word + ' ' + input, pause: PAUSE };
    });
    // The word of a sentence is its whole address, or the address after the talker.
    const groupOf = byInput((s, port) => {
      const comma = s.indexOf(',');
      return s[0] === '$' && comma > 0 && (by.get(port + '|' + s.slice(1, comma)) || by.get(port + '|' + s.slice(3, comma))) || null;
    });
    await inOrder(records, groupOf, byInput((s, port) => {
      const f = fieldsOf(s), states = groupOf({ port, s }).map((/** @type {any} */ x) => [x.id, stateIn(x.c, f)]).filter((/** @type {any[]} */ x) => x[1] != null);
      return states.length && valid(s) ? states : [];
    }), (r, states) => {
      used.add(r); ports.set(r.port, (ports.get(r.port) || 0) + (counted(r.s) ? 0 : 1));
      for (const [id, state] of states) log.note(id, state, r.t);
    }, pause);
    const timeline = settle(log, id => digital[id - 1]);
    return timeline.size ? { timeline, digital, analog: [], ports, layout: true, used } : null;
  }

  /**
   * Switches that name themselves: a sentence made of groups of type, reading, unit and name, as in XDR, with type S, one
   * digit, no unit and a name in words. A watch alarm system sends one state per XDR sentence, with the name in place of the
   * reading and the digit last. What the digits mean is not recorded, so they stay numbers. Null when there are none.
   * @param {{ t: number, port: any, s: string }[]} records @param {(sentence: string) => boolean} valid checksum test
   * @param {(name: string) => boolean} known names that are read elsewhere (the steps of a telegraph) @param {() => Promise<void>} [pause]
   * @param {(record: { t: number, port: any, s: string }) => boolean} [counted] records that are counted elsewhere already
   * @returns {Promise<{ timeline: Map<number, State[]>, digital: any[], analog: Analog[], ports: Map<string, number>, named: boolean } | null>}
   */
  async function switches(records, valid, known, pause, counted = () => false) {
    const log = stateLog(), by = new Map(), ports = new Map(), digital = /** @type {any[]} */ ([]);
    const taken = name => inWords(name) && !known(name);
    await inOrder(records, r => r.s[0] === '$' && (r.s.includes(',S,') || STATED.test(r.s)), byInput(s => {
      const f = fieldsOf(s), word = f[0].slice(1), stated = STATED.exec(s), found = /** @type {[string, string, number][]} */ ([]);
      if (f.length < 5 || f.length % 4 !== 1) return [];
      if (stated && taken(stated[1].trim())) found.push([word, stated[1].trim(), +stated[2]]);
      else for (let i = 1; i < f.length; i += 4) {
        if (!/^[A-Z]$/.test(f[i])) return [];   // another kind of sentence
        const name = f[i + 3].trim();
        if (f[i] === 'S' && /^\d$/.test(f[i + 1]) && !f[i + 2] && taken(name)) found.push([word, name, +f[i + 1]]);
      }
      return found.length && (valid(s) || stated && lastDigitOk(s)) ? found : [];
    }), (r, found) => {
      ports.set(r.port, (ports.get(r.port) || 0) + (counted(r) ? 0 : 1));
      for (const [word, name, state] of found) {
        const key = [r.port, word, name].join('|');
        if (!by.has(key)) {
          if (digital.length >= MAX_NAMED) continue;
          by.set(key, NAMED_FROM + digital.length);
          digital.push({ id: NAMED_FROM + digital.length, name, category: word, port: r.port, on: '', off: '', input: name, source: word + ' ' + name, pause: PAUSE });
        }
        log.note(by.get(key), state, r.t);
      }
    }, pause);
    // Two devices may use the same names.
    for (const d of digital.filter(d => digital.some(x => x.port !== d.port && x.source === d.source))) d.name += ' [' + d.port + ']';
    const timeline = settle(log, id => digital[id - NAMED_FROM]);
    return timeline.size ? { timeline, digital, analog: [], ports, named: true } : null;
  }

  /**
   * Contacts and converter counts of an HLD-B recording. Null when none of the configured sensors reports.
   * @param {{ t: number, port: any, s: string }[]} records @param {Sensor[]} sensors @param {(sentence: string) => boolean} valid checksum test
   * @param {() => Promise<void>} [pause] @returns {Promise<{ timeline: Map<number, State[]>, digital: any[], analog: Analog[], ports: Set<string> } | null>}
   */
  async function transducers(records, sensors, valid, pause) {
    const by = new Map(), log = stateLog();
    const digital = sensors.filter(s => s.type === 'DI').map(s => ({ id: s.number, name: s.name, category: '', on: s.on, off: s.off, input: s.id, pause: PAUSE }));
    const analog = sensors.filter(s => s.type === 'AI').map(s => /** @type {Analog} */ ({ key: 'a' + s.number, id: s.number, name: s.name, category: '', unit: s.unit,
      rawUnit: '', scaled: !!s.curve, kind: kindOf(s.name, s.unit), samples: [] }));
    for (const s of sensors) {
      const key = s.port + '|' + s.id;
      (by.get(key) || by.set(key, []).get(key)).push({ s, analog: analog.find(a => s.type === 'AI' && a.id === s.number) });
    }
    const ports = new Set(sensors.map(s => s.port)), used = new Set();
    await inOrder(records, r => ports.has(r.port) && r.s.slice(3, 7) === 'XDR,', byInput((s, port) => {
      // Type, reading, unit and name of each transducer; a sentence with another number of fields is left alone.
      const f = valid(s) ? fieldsOf(s) : [], found = /** @type {any[]} */ ([]);
      if (f.length % 4 === 1) for (let i = 1; i < f.length; i += 4) for (const { s, analog: input } of by.get(port + '|' + f[i + 3]) || []) {
        const raw = (input ? f[i] !== 'S' && /^\d{1,5}$/.test(f[i + 1]) : f[i] === 'S' && /^[01]$/.test(f[i + 1])) ? +f[i + 1] : null;
        found.push({ id: s.number, input, raw, value: input && raw != null ? fromCounts(s.curve, raw) : null });
      }
      return found;
    }), (r, found) => {
      used.add(r.port);
      for (const { id, input, raw, value } of found) if (raw != null) { if (input) input.samples.push({ t: r.t, raw, value }); else log.note(id, raw, r.t); }
    }, pause);
    const timeline = settle(log, id => digital.find(d => d.id === id));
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

  const api = { PAUSE, NAMED_FROM, often, kindOf, fromCounts, voltages, transducers, points, switches, fill };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRInputs = api;
})(typeof self !== 'undefined' ? self : this);
