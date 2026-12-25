// @ts-check
// 操船曲線：舵角與舵令、俥鐘、推進指令與轉速、螺距、側推器、轉向率、水深，畫在速度與艏向圖（view_plot.js）下方，共用時間軸。
// Conning curves under the speed and heading plot: rudder and order, engine telegraph, propulsion order and shaft speed, pitch, thrusters, rate of turn, depth.
// Only values the instruments sent; a line stops where reports stop, so a gap never looks like a steady value.
(function (/** @type {any} */ root) {
  'use strict';
  const { signed, helm, twoRudders, sourceNames, paired, telegraphKey, steadyGap } = typeof module !== 'undefined' && module.exports ? require('./view_util.js') : root.VDRViewUtil;
  /** Height of one lane, and of the time labels under the last one, in CSS pixels. */
  const LANE = 64, FOOT = 20;
  /** Height of the transcript strip above the lanes. */
  const STRIP = 38;
  /** The conning panel states the age of a value after 10 s, and of a telegraph after 2 minutes. The curves use the same limits. */
  const FRESH = 10000, HOLD = 120000;
  /** Reports 12 CSS pixels apart can be told from each other: each gets a dot, as the line between them was not measured. A lane whose values come every 5 s or more says so. */
  const APART = 12, SPARSE = 5000;
  /** Telegraph lever codes of ETL (IEC 61162-1) as steps: ahead up, astern down. */
  const LEVEL = { '00': 0, '01': 1, '02': 2, '03': 3, '04': 4, '05': 5, '11': -1, '12': -2, '13': -3, '14': -4, '15': -5 };
  const INK = ['#1c6dd0', '#b4540a', '#6b4fa0', '#277a7b'], ORDER_INK = '#5b6b6f';

  /**
   * @typedef {[number, number]} Point UTC ms and value
   * @typedef {{ label: () => string, brief?: () => string, points: Point[], order: boolean, step: boolean, limit: number, hold: boolean, demand?: boolean, ahead?: boolean, sided?: boolean, ends?: number[], every?: number }} Series sided: one of two that belong together; every: ms between two reports, 0 without a steady rate; ends: UTC ms of reports that say invalid, which end the value before them; brief: what the legend says of a long label; demand: an order to the engine (PRC); ahead: the sign says ahead or astern, not the rotation
   * @typedef {{ key: string, title: () => string, min: number, max: number, sided: boolean, signed: boolean, levels: boolean,
   *   tick: (value: number) => string, text: (value: number) => string, series: Series[], pace?: () => string }} Lane pace: how seldom its values come, for the title
   * @typedef {{ tr: (key: string, params?: object) => string, sourceLabel: (port: any) => string,
   *   rowLabel: (key: string) => string, lever: (code: string) => string }} Names
   * @typedef {{ from: number, to: number, who: string, text: string }} Cue a transcript line, UTC ms
   */

  /** The smallest round number that is at least `value`. @param {number} value */
  function roundUp(value) {
    if (!(value > 0)) return 1;
    const unit = 10 ** Math.floor(Math.log10(value));
    return ([1, 1.5, 2, 3, 5, 10].find(n => n * unit >= value - 1e-9) || 10) * unit;
  }

  /** Reports inside the window, and the last one before it of each instrument, which may still apply: for two minutes, or for good where a value holds.
   * @param {any[]} list @param {number} from @param {number} to @param {boolean} [holds] @returns {any[]} */
  function within(list, from, to, holds = false) {
    const key = (/** @type {any} */ x) => [x.port, x.talker, x.ref, x.source, x.n, x.kind, x.engine, x.order, x.place].join('|');
    const rows = [], before = new Map();
    for (const x of list || []) {
      if (x.t > to) break;
      if (x.t >= from) { rows.push(x); continue; }
      if (!holds && x.t < from - HOLD) continue;
      const k = key(x); before.delete(k); before.set(k, x);
    }
    return [...before.values(), ...rows];
  }

  /** @param {any[]} rows @param {(x: any) => string} key @returns {Map<string, any[]>} */
  function grouped(rows, key) {
    const groups = new Map();
    for (const x of rows) { const k = key(x); if (groups.has(k)) groups.get(k).push(x); else groups.set(k, [x]); }
    return groups;
  }

  const instrument = (/** @type {any} */ x) => x.port + '|' + x.talker;

  /** How long one report is taken to last: 10 s, or three times the usual interval of a slower instrument, at most 2 minutes. @param {Point[]} points */
  function freshFor(points) {
    const gaps = Float64Array.from({ length: Math.max(0, points.length - 1) }, (_, i) => points[i + 1][0] - points[i][0]).sort();
    return gaps.length ? Math.min(HOLD, Math.max(FRESH, 3 * gaps[(gaps.length - 1) >> 1])) : FRESH;
  }

  const varies = (/** @type {Point[]} */ points) => points.some(p => p[1] !== points[0][1]);

  /**
   * The lanes that have something to draw between two UTC ms.
   * @param {any} values S.conning.values @param {number} from @param {number} to @param {Names} names
   * @returns {Lane[]}
   */
  function lanes(values, from, to, names) {
    const { tr, sourceLabel, rowLabel, lever } = names, V = values || {}, out = /** @type {Lane[]} */ ([]);
    const cut = (/** @type {string} */ kind) => within(V[kind], from, to);
    const points = (/** @type {any[]} */ rows, /** @type {(x: any) => number | null} */ value) => {
      const list = /** @type {Point[]} */ ([]);
      for (const x of rows) { const v = value(x); if (v != null) list.push([x.t, v]); }
      return list;
    };
    /** @returns {Series} */
    const line = (/** @type {() => string} */ label, /** @type {Point[]} */ list, order = false) =>
      ({ label, points: list, order, step: order, limit: freshFor(list), hold: false });
    // The source is named only where two of them draw in the same lane.
    const named = (/** @type {() => string} */ label, /** @type {() => string} */ which, /** @type {boolean} */ many) =>
      () => many ? tr('conn.of', { label: label(), which: which() }) : label();
    // In the order of their inputs, as the bars and the values list them.
    /** The reports of each instrument: one input can carry two of them. @param {any[] | undefined} all @param {any[]} rows of those in the window @returns {{ rows: any[], which: () => string }[]} */
    const instruments = (all, rows, key = instrument) => {
      const name = sourceNames(all, sourceLabel);
      return [...grouped(rows, key).values()].sort((a, b) => instrument(a[0]).localeCompare(instrument(b[0]), 'en', { numeric: true })).map(own => ({ rows: own, which: () => name(own[0]) }));
    };
    const sideTick = (/** @type {number} */ v) => v === 0 ? '0' : tr(v > 0 ? 'trend.stbdTick' : 'trend.portTick', { value: Math.abs(v) });
    const side = (/** @type {number} */ v, /** @type {string} */ unit) =>
      v === 0 ? '0.0' + unit : tr(v < 0 ? 'conn.portSide' : 'conn.stbdSide', { value: Math.abs(v).toFixed(1) + unit });
    const largest = (/** @type {Series[]} */ series) => series.reduce((m, s) => s.points.reduce((n, p) => Math.max(n, Math.abs(p[1])), m), 0);
    const lowest = (/** @type {Series[]} */ series) => series.reduce((m, s) => s.points.reduce((n, p) => Math.min(n, p[1]), m), 0);
    const add = (/** @type {string} */ key, /** @type {() => string} */ title, /** @type {Series[]} */ series, /** @type {object} */ how) => {
      const drawn = series.filter(s => s.points.length).map(s => ({ ...s, every: steadyGap(s.points.map(p => p[0])) }));
      const every = Math.min(...drawn.map(s => s.every || Infinity));
      const pace = () => every >= SPARSE && every < Infinity ? tr('trend.every', { seconds: Math.round(every / 1000) }) : '';
      if (drawn.length) out.push(/** @type {any} */ ({ key, title, pace, series: drawn, sided: false, signed: false, levels: false, tick: String, ...how }));
    };

    // Rudder: one line per rudder and source. The order comes from ROR, or from the scaled input that fills in for it;
    // without either, from the heading control system (HTD),
    // unless that value never changes, which is what an idle autopilot sends while someone steers by hand.
    // The sign of a calibrated input was set on board and names no side: a plain lane with plus and minus, without HTD.
    const drawn = helm(V), plain = !!(drawn.rudder[0] || drawn.order[0])?.signed;
    const rudders = instruments(drawn.rudder, within(drawn.rudder, from, to)), orders = instruments(drawn.order, within(drawn.order, from, to)), rudder = [];
    /** A side ends where its instrument goes on without it. */
    const helmLine = (/** @type {() => string} */ label, /** @type {any[]} */ rows, /** @type {(x: any) => number | null} */ value, order = false) => ({ ...line(label, points(rows, value), order), ends: rows.filter(x => value(x) == null).map(x => x.t) });
    for (const { rows, which } of rudders) {
      const twin = twoRudders(drawn.rudder, rows[0]), many = rudders.length > 1 || plain;
      if (!twin) rudder.push(helmLine(named(() => tr('trend.actual'), which, many), rows, x => x.stbd ?? x.portSide));
      else rudder.push({ ...helmLine(named(() => tr('trend.stbdRudder'), which, many), rows, x => x.stbd), sided: true }, { ...helmLine(named(() => tr('trend.portRudder'), which, many), rows, x => x.portSide), sided: true });
    }
    for (const { rows, which } of orders) {
      const many = orders.length > 1 || plain, stbd = points(rows, x => x.stbd), other = points(rows, x => x.portSide);
      // One order for both rudders is one line; two different orders are named.
      const twin = other.length > 0 && other.some(([t, v], i) => stbd[i]?.[0] !== t || stbd[i][1] !== v);
      const of = (/** @type {string} */ rudderKey) => () => twin ? tr('conn.of', { label: tr('trend.order'), which: tr(rudderKey) }) : tr('trend.order');
      rudder.push(helmLine(named(of('trend.stbdRudder'), which, many), rows, x => x.stbd, true));
      if (twin) rudder.push(helmLine(named(of('trend.portRudder'), which, many), rows, x => x.portSide, true));
    }
    if (!orders.length && !plain) {
      const steering = instruments(V.steer, cut('steer')).map(({ rows, which }) => ({ which, list: points(rows, x => x.rudder) }))
        .filter(x => varies(x.list));
      for (const x of steering) rudder.push(line(named(() => tr('trend.orderHtd'), x.which, steering.length > 1), x.list, true));
    }
    const full = [10, 20, 35, 45, 60, 90].find(n => n >= largest(rudder)) || 90;
    add('rudder', () => tr('conn.row.rudder'), rudder, plain ? { min: -full, max: full, signed: true, tick: v => signed(v, v ? '°' : '', 0), text: v => signed(v, '°') }
      : { min: -full, max: full, sided: true, tick: v => sideTick(v) + (v ? '°' : ''), text: v => side(v, '°') });

    // Engine telegraph: a lane per engine and source, stepped, because a lever stays where it was put.
    const codeOf = /** @type {Record<string, string>} */ ({});
    for (const [code, level] of Object.entries(LEVEL)) codeOf[level] = code;
    for (const [id, rows] of [...grouped(within(V.telegraph, from, to, true).filter(x => x.lever in LEVEL), telegraphKey(V.telegraph))].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))) {
      const step = (/** @type {string} */ kind, /** @type {string} */ label, /** @type {boolean} */ order) => ({ label: () => tr(label),
        points: points(rows.filter(x => x.order === kind), x => LEVEL[/** @type {keyof typeof LEVEL} */ (x.lever)]), order, step: true, limit: HOLD, hold: true });
      const series = [step('A', 'trend.answer', false), step('O', 'trend.telegraphOrder', true)];
      const low = Math.min(0, lowest(series)), all = series.flatMap(s => s.points.map(p => p[1])), high = Math.max(low ? 0 : 1, ...new Set(all));
      add('telegraph' + id, () => rowLabel('telegraph' + id), series, { min: low, max: high, levels: true,
        tick: v => v === 0 ? tr('conn.lever.c00') : '', text: v => lever(codeOf[v]) });
    }

    // Engine and shaft speed apart: their ranges can differ by a gear ratio. Pitch only where it changes.
    const speeds = cut('rpm'), rpmId = paired(V.rpm, x => x.port + '|' + x.source + '|' + x.n, () => '', x => x.talker);   // as in view_conning.js
    const byId = (/** @type {[string, any[]]} */ a, /** @type {[string, any[]]} */ b) => a[0].localeCompare(b[0], 'en', { numeric: true });
    // Propulsion orders (PRC) lie over what they order, as a rudder order does: revolutions over the engine speed, pitch over the pitch.
    const prcId = paired(V.prc, x => x.port + '|' + x.n, () => '', x => x.talker), demands = [...grouped(cut('prc'), prcId)].sort(byId), shown = new Set();
    const demand = (/** @type {(x: any) => number | null} */ value, /** @type {(list: Point[], id: string) => boolean} */ keep) => demands.flatMap(([id, rows]) => {
      const list = points(rows, value);
      if (!list.length || !keep(list, id)) return [];
      shown.add(id);
      return [{ ...line(demands.length > 1 ? () => rowLabel('prc' + id) : () => tr('trend.telegraphOrder'), list, true), demand: true }];
    });
    const speedOrders = demand(x => x.rpmUnit === 'R' ? x.rpm : null, () => true), sources = ['E', 'S', 'X', 'I'].filter(s => speeds.some(x => x.source === s && x.rpm != null));
    const speedLane = (/** @type {string} */ key, /** @type {string} */ title, /** @type {Series[]} */ series) => {
      const top = roundUp(largest(series));
      add(key, () => tr('conn.of', { label: tr(title), which: 'rpm' }), series, { min: lowest(series) < 0 ? -top : 0, max: top, text: v => v.toFixed(1) + ' rpm' });
    };
    // With an engine speed and a shaft speed, the sentence does not say which one it orders: a lane of its own.
    const joined = sources.length === 1 ? speedOrders : [];
    for (const source of sources) {
      const groups = [...grouped(speeds.filter(x => x.source === source && (x.rpm != null || x.invalid != null)), rpmId)].sort(byId);
      // Two names from the maker's layout do not fit in one legend: there the identifier and the inferred role are enough.
      const brief = (/** @type {any} */ x) => source === 'X' && new Set(groups.map(([, rows]) => rows[0].n)).size === groups.length ? { brief: () => [x.n, x.role ? tr('conn.role.' + x.role) : ''].filter(Boolean).join(tr('conn.sep')) } : {};
      speedLane('rpm' + source, 'conn.row.rpm' + source, [...groups.map(([id, rows]) => ({ ...line(joined.length && groups.length === 1 && 'ES'.includes(source) ? () => tr('trend.actual') : () => rowLabel('rpm' + id),
        points(rows, x => x.rpm), rows[0].role === 'order'), ...brief(rows[0]), ahead: !!rows[0].ahead, ends: rows.filter(x => x.invalid != null).map(x => x.t) })), ...joined]);
    }
    if (!joined.length) speedLane('prcRpm', 'conn.row.prc', speedOrders);
    const pitches = [...grouped(speeds.filter(x => x.pitch != null), rpmId)].map(([id, rows]) => /** @type {[string, Point[]]} */ ([id, points(rows, x => x.pitch)])).filter(([, list]) => varies(list));
    const pitchOrders = demand(x => x.pitchUnit === 'P' ? x.pitch : null, varies);
    const pitch = [...pitches.map(([id, list]) => line(pitchOrders.length && pitches.length === 1 ? () => tr('trend.actual') : () => rowLabel('rpm' + id), list)), ...pitchOrders];
    add('pitch', () => tr('conn.of', { label: tr('trend.pitch'), which: '%' }), pitch,
      { min: lowest(pitch) < 0 ? -100 : 0, max: 100, text: v => v.toFixed(1) + '%' });
    const blades = demand(x => x.pitchUnit === 'D' ? x.pitch : null, varies), widest = roundUp(largest(blades));
    add('prcPitch', () => tr('conn.of', { label: tr('conn.row.prc'), which: tr('trend.pitch') }), blades, { min: lowest(blades) < 0 ? -widest : 0, max: widest, tick: v => v + '°', text: v => v.toFixed(1) + '°' });
    // An engine without any of these: the speed order in percent if it moves, or else the lever.
    const already = new Set(shown), share = demand(x => x.rpmUnit === 'P' ? x.rpm : null, (list, id) => !already.has(id) && varies(list));
    const levers = [...share, ...demand(x => x.lever, (_, id) => !shown.has(id))];
    add('prc', () => tr('conn.of', { label: tr('conn.row.prc'), which: '%' }), levers, { min: lowest(levers) < 0 ? -100 : 0, max: Math.max(100, roundUp(largest(levers))), text: v => v.toFixed(1) + '%' });

    // Thrusters: a lane each, order and response in the one quantity that moves. Negative is port and positive starboard, as in the
    // maker's player. The sign stays a sign for an azimuth thruster, a speed beside a pitch and a value without a quantity.
    for (const [n, rows] of [...grouped(cut('thruster'), x => String(x.n))].sort(byId)) {
      const units = /** @type {[string, string, string][]} */ ([['pitch', 'P', '%'], ['pitch', 'D', '°'], ['rpm', 'P', '%'], ['rpm', 'R', ' rpm'], ['value', '', '']]);
      for (const [field, letter, unit] of units) {
        const groups = instruments(V.thruster, rows.filter(x => x[field] != null && (field === 'value' || x[field + 'Unit'] === letter)), x => x.kind + '|' + instrument(x));
        const series = groups.map(({ rows: own, which }) => line(named(() => tr(own[0].kind === 'order' ? 'trend.telegraphOrder' : 'trend.answer'), which, groups.filter(g => g.rows[0].kind === own[0].kind).length > 1),
          points(own, x => x[field]), own[0].kind === 'order')).sort((a, b) => Number(a.order) - Number(b.order));
        // Below one unit it is the noise of a thruster that is not in use.
        if (largest(series) < 1 || !series.some(s => varies(s.points))) continue;
        const top = roundUp(largest(series)), title = () => tr('conn.row.thruster', { number: n });
        const sides = field !== 'value' && !rows.some(x => x.az != null || field === 'rpm' && x.pitch != null);
        add('thruster' + n, unit ? () => tr('conn.of', { label: title(), which: unit.trim() }) : title, series, { min: -top, max: top,
          ...(sides ? { sided: true, tick: sideTick, text: v => side(v, unit) } : { signed: true, tick: v => signed(v, '', 0), text: v => signed(v, unit) }) });
        break;
      }
    }

    const turns = instruments(V.rot, cut('rot')), unit = () => tr('conn.perMinute');
    const rot = turns.map(({ rows, which }) => line(named(() => tr('conn.row.rot'), which, turns.length > 1), points(rows, x => x.rot)));
    const turn = Math.max(10, roundUp(largest(rot)));
    add('rot', () => tr('conn.of', { label: tr('conn.row.rot'), which: unit() }), rot, { min: -turn, max: turn, sided: true, tick: sideTick, text: v => side(v, unit()) });

    // Depth: 0 m at the top. Below the transducer, the keel and the surface are different depths and stay apart.
    const soundings = instruments(V.depth, cut('depth'), x => x.ref + '|' + instrument(x)), many = new Set(soundings.map(({ rows }) => instrument(rows[0]))).size > 1;
    const depth = soundings.map(({ rows, which }) => line(named(() => tr('trend.depth.' + rows[0].ref), which, many), points(rows, x => x.m)));
    add('depth', () => tr('conn.of', { label: tr('conn.row.depth'), which: 'm' }), depth, { min: roundUp(largest(depth)), max: 0, text: v => v.toFixed(1) + ' m' });
    return out;
  }

  /**
   * Speed over ground and through the water from the merged navigation data, the last report of every second: drawn above the lanes (view_plot.js), and values to look for.
   * @param {any} nav @param {number} from UTC ms @param {number} to @param {Names['tr']} tr
   * @returns {Lane[]}
   */
  function speeds(nav, from, to, tr) {
    return ['sog', 'stw'].flatMap(key => {
      const { t, v } = nav.points?.[key] || { t: [], v: [] }, rows = /** @type {{ t: number, v: number }[]} */ ([]);
      for (let i = 0; i < t.length; i++) if (Math.floor(t[i] / 1000) !== Math.floor(t[i + 1] / 1000)) rows.push({ t: t[i], v: v[i] });
      const points = within(rows, from, to).map(x => /** @type {Point} */ ([x.t, x.v]));
      if (!points.length) return [];
      const title = () => tr('conn.of', { label: tr('plot.key.' + key), which: 'kn' });
      const astern = points.reduce((m, p) => Math.min(m, p[1]), 0);
      return [{ key, title, min: astern < -0.5 ? -roundUp(-astern) : 0, max: roundUp(points.reduce((m, p) => Math.max(m, p[1]), 0)), sided: false, signed: false, levels: false, tick: String,
        text: (/** @type {number} */ v) => v.toFixed(1) + ' kn', series: [{ label: title, points, order: false, step: false, limit: freshFor(points), hold: false }] }];
    });
  }

  /**
   * Transcript lines with text, in time order, on the corrected clock.
   * @param {Record<string, any[]> | null | undefined} state the editor's lines per channel, in seconds from `start`
   * @param {number} start UTC ms of the start of the audio, clock correction included
   * @returns {Cue[]}
   */
  function cues(state, start) {
    const out = /** @type {Cue[]} */ ([]);
    for (const [channel, list] of Object.entries(state || {})) for (const c of list || []) {
      const text = String(c.text || '').replace(/\s+/g, ' ').trim();
      if (text) out.push({ from: start + c.start * 1000, to: start + Math.max(c.start, c.end || 0) * 1000, who: [channel, c.spk].filter(Boolean).join(' '), text });
    }
    return out.sort((a, b) => a.from - b.from);
  }

  /** The first of these times after a report, or Infinity. @param {number[] | undefined} ends @param {number} t */
  function endOf(ends, t) {
    let lo = 0, hi = ends?.length || 0;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (/** @type {number[]} */ (ends)[mid] <= t) lo = mid + 1; else hi = mid; }
    return ends?.[lo] ?? Infinity;
  }

  /** What applied at a UTC ms: the last report at or before it, or null once it is too old. @param {Series} series @param {number} ms */
  function valueAt(series, ms) {
    const p = series.points;
    let lo = 0, hi = p.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (p[mid][0] <= ms) lo = mid + 1; else hi = mid; }
    if (!lo) return null;
    const [t, value] = p[lo - 1], age = ms - t;
    if (endOf(series.ends, t) <= ms) return null;
    return age <= series.limit ? { value, age: 0 } : series.hold ? { value, age } : null;
  }

  /** What a window needs of a series: its points, and one on each side, as lines and steps go on past the edges. @param {Point[]} points @param {number} from @param {number} to */
  function cut(points, from, to) {
    const after = (/** @type {number} */ ms) => { let lo = 0, hi = points.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid][0] <= ms) lo = mid + 1; else hi = mid; } return lo; };
    return points.slice(Math.max(0, after(from) - 1), after(to) + 1);
  }

  /** Whether the lines of a lane need their names: several, an order without its answer, one of two rudders, a depth from its reference. @param {Lane} lane */
  const namesLines = lane => lane.series.length > 1 || lane.series[0].order || !!lane.series[0].sided || lane.key === 'depth';

  /** One line of text per lane for the hover readout; gap: between the values. @param {Lane[]} list @param {number} ms @param {Names['tr']} tr */
  function readout(list, ms, tr, gap = '　') {
    return list.map(lane => lane.title() + gap + lane.series.map(s => {
      const at = valueAt(s, ms);
      const text = at ? lane.text(at.value) + (at.age ? ' ' + tr('conn.age', { seconds: Math.round(at.age / 1000) }) : '') : '—';
      return namesLines(lane) ? s.label() + ' ' + text : text;
    }).join(gap));
  }

  /**
   * A line in at most four points per pixel column (first, lowest, highest, last), broken where reports stop and where one says invalid.
   * @param {Point[]} points @param {number} limit @param {(t: number) => number} x @param {(v: number) => number} y @param {number[]} [ends]
   * @returns {[number, number, boolean][]} x, y and whether a new stroke starts
   */
  function trace(points, limit, x, y, ends) {
    const out = /** @type {[number, number, boolean][]} */ ([]);
    let column = NaN, low = 0, high = 0, last = 0, first = 0, before = -Infinity;
    const close = () => { for (const v of new Set([low, high, last])) if (v !== first || low !== high) out.push([column, v, false]); };
    for (const [t, value] of points) {
      const px = Math.round(x(t)), py = y(value), fresh = t - before > limit || endOf(ends, before) <= t;
      if (px === column && !fresh) { low = Math.min(low, py); high = Math.max(high, py); last = py; }
      else { if (column === column) close(); column = px; first = low = high = last = py; out.push([px, py, fresh]); }
      before = t;
    }
    if (column === column) close();
    return out;
  }

  /**
   * Steps: each report holds until the next one. Past the limit a telegraph goes on faintly and any other value stops.
   * @param {Series} series @param {number} end UTC ms of the right edge
   * @returns {{ from: number, to: number, value: number, faint: boolean, joined: boolean }[]}
   */
  function steps(series, end) {
    const out = [];
    let until = -Infinity;
    series.points.forEach(([t, value], i) => {
      const next = i + 1 < series.points.length ? series.points[i + 1][0] : end, solid = Math.min(next, t + series.limit, endOf(series.ends, t));
      out.push({ from: t, to: solid, value, faint: false, joined: until >= t });
      until = solid;
      if (next > solid && series.hold) { out.push({ from: solid, to: next, value, faint: true, joined: true }); until = next; }
    });
    return out;
  }

  /**
   * A dot at each report that has room on both sides; two at one place, as some equipment sends each twice, are one.
   * @template T @param {CanvasRenderingContext2D} ctx @param {T[]} list in time order @param {(one: T, i: number) => number | null} x null where it is no report
   * @param {(one: T, i: number) => number} y @param {string} ink @param {number} px
   */
  function dots(ctx, list, x, y, ink, px) {
    const spots = /** @type {[number, number][]} */ ([]);
    let last = -Infinity;
    list.forEach((one, i) => {
      const at = x(one, i);
      if (at == null || at - last < 2 * px) return;
      if (at - last >= APART * px) spots.push([at, y(one, i)]); else if (spots.length && spots[spots.length - 1][0] === last) spots.pop();
      last = at;
    });
    if (!spots.length) return;
    ctx.fillStyle = ink; ctx.beginPath();
    for (const [a, b] of spots) { ctx.moveTo(a + 2 * px, b); ctx.arc(a, b, 2 * px, 0, 2 * Math.PI); }
    ctx.fill();
  }

  /** Text cut to the room it has, or nothing. @param {CanvasRenderingContext2D} ctx @param {string} text @param {number} room */
  function shorten(ctx, text, room) {
    if (ctx.measureText(text).width <= room) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, mid) + '…').width <= room) lo = mid; else hi = mid - 1; }
    return lo ? text.slice(0, lo) + '…' : '';
  }

  /**
   * The transcript above the lanes: a bar while each line is spoken and its words where they fit before the next line.
   * @param {CanvasRenderingContext2D} ctx @param {Cue[]} list @param {string} title
   * @param {{ X: (sec: number) => number, left: number, right: number, top: number, px: number }} at
   */
  function paintCues(ctx, list, title, at) {
    const { X, left, right, px } = at, base = at.top + 13 * px, top = at.top + 19 * px, height = 15 * px;
    ctx.font = 12 * px + 'px sans-serif'; ctx.fillStyle = '#1f2a2c'; ctx.fillText(title, left, base);
    ctx.save(); ctx.beginPath(); ctx.rect(left, top, right - left, height); ctx.clip();
    ctx.fillStyle = '#c9ddf3';
    for (const c of list) { const a = X(c.from / 1000); ctx.fillRect(a, top, Math.max(2 * px, X(c.to / 1000) - a), height); }
    ctx.fillStyle = '#1f2a2c';
    list.forEach((c, i) => {
      const a = Math.max(left, X(c.from / 1000)), b = Math.min(right, i + 1 < list.length ? X(list[i + 1].from / 1000) : right);
      if (X(c.to / 1000) >= left && b - a > 28 * px) ctx.fillText(shorten(ctx, c.text, b - a - 6 * px), a + 3 * px, top + 11.5 * px);
    });
    ctx.restore();
  }

  /**
   * @param {CanvasRenderingContext2D} ctx @param {Lane[]} list
   * @param {{ X: (sec: number) => number, left: number, right: number, top: number, px: number, end: number }} at
   */
  function paint(ctx, list, at) {
    const { X, left, right, px } = at, x = (/** @type {number} */ ms) => X(ms / 1000);
    const fit = (/** @type {string} */ text, /** @type {number} */ room) => shorten(ctx, text, room);
    ctx.font = 12 * px + 'px sans-serif';
    list.forEach((lane, i) => {
      const top = at.top + (i * LANE + 20) * px, bottom = at.top + (i * LANE + LANE - 6) * px;
      const y = (/** @type {number} */ v) => bottom - (v - lane.min) / (lane.max - lane.min) * (bottom - top);
      if (lane.sided) {
        // The usual side colours, faint: green above for starboard, red below for port.
        ctx.fillStyle = 'rgba(34,117,58,.08)'; ctx.fillRect(left, top, right - left, y(0) - top);
        ctx.fillStyle = 'rgba(176,58,46,.08)'; ctx.fillRect(left, y(0), right - left, bottom - y(0));
      }
      ctx.lineWidth = px; ctx.strokeStyle = '#d9e0de';
      if (lane.levels) for (let v = lane.min; v <= lane.max; v++) { ctx.beginPath(); ctx.moveTo(left, y(v)); ctx.lineTo(right, y(v)); ctx.stroke(); }
      ctx.strokeStyle = '#8b9a9d'; ctx.beginPath(); ctx.moveTo(left, y(0)); ctx.lineTo(right, y(0)); ctx.stroke();
      ctx.fillStyle = '#5b6b6f';
      for (const v of new Set([lane.max, 0, lane.min])) {
        const text = lane.tick(v);
        if (text && (v !== 0 || lane.min === 0 || lane.max === 0 || lane.levels)) ctx.fillText(fit(text, left - 6 * px), 2 * px, Math.min(bottom, Math.max(top + 9 * px, y(v) + 4 * px)));
      }
      let actual = 0;
      const styles = lane.series.map(s => ({ s, ink: s.order ? ORDER_INK : INK[actual++ % INK.length] }));
      ctx.save(); ctx.beginPath(); ctx.rect(left, top - 3 * px, right - left, bottom - top + 6 * px); ctx.clip();
      // Orders first: the actual value stays readable on top, and the order shows wherever the two differ.
      for (const { s, ink } of [...styles].sort((a, b) => Number(b.s.order) - Number(a.s.order))) {
        ctx.strokeStyle = ink; ctx.lineWidth = 1.5 * px; ctx.setLineDash(s.order ? [6 * px, 4 * px] : []);
        if (s.step) {
          const parts = steps(s, at.end);
          for (const faint of [false, true]) {
            ctx.globalAlpha = faint ? .35 : 1; ctx.beginPath();
            parts.forEach((p, n) => {
              if (p.faint !== faint) return;
              // The riser belongs to the new value, so an old faint value rises in full ink.
              if (p.joined && n) { ctx.moveTo(x(p.from), y(parts[n - 1].value)); ctx.lineTo(x(p.from), y(p.value)); } else ctx.moveTo(x(p.from), y(p.value));
              ctx.lineTo(x(p.to), y(p.value));
            });
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        } else {
          ctx.beginPath();
          for (const [a, b, fresh] of trace(s.points, s.limit, x, y, s.ends)) if (fresh) { ctx.moveTo(a, b); ctx.lineTo(a + px, b); } else ctx.lineTo(a, b);
          ctx.stroke();
        }
        dots(ctx, s.points, p => x(p[0]), p => y(p[1]), ink, px);
      }
      ctx.setLineDash([]);
      if (lane.levels) nameRuns(ctx, lane, x, y, left, right, px, at.end);
      ctx.restore();
      // Title, and a sample of each line where the lane has more than one or an order.
      const base = top - 7 * px;
      let pen = left;
      const write = (/** @type {string} */ text, /** @type {string} */ ink) => { const t = fit(text, right - pen); ctx.fillStyle = ink; ctx.fillText(t, pen, base); pen += ctx.measureText(t).width + 12 * px; };
      write(lane.title() + (lane.pace?.() ?? ''), '#1f2a2c');
      if (namesLines(lane)) for (const { s, ink } of styles) {
        if (pen + 40 * px > right) break;
        ctx.strokeStyle = ink; ctx.lineWidth = 2 * px; ctx.setLineDash(s.order ? [6 * px, 4 * px] : []);
        ctx.beginPath(); ctx.moveTo(pen, base - 4 * px); ctx.lineTo(pen + 16 * px, base - 4 * px); ctx.stroke(); ctx.setLineDash([]);
        pen += 20 * px; write((s.brief || s.label)(), '#5b6b6f');
      }
    });
  }

  /** The lever's name along each stretch where it stayed put, if there is room for it. */
  function nameRuns(/** @type {CanvasRenderingContext2D} */ ctx, /** @type {Lane} */ lane, /** @type {(ms: number) => number} */ x, /** @type {(v: number) => number} */ y,
    /** @type {number} */ left, /** @type {number} */ right, /** @type {number} */ px, /** @type {number} */ end) {
    const p = lane.series[0].points;
    for (let i = 0; i < p.length;) {
      let j = i;
      while (j + 1 < p.length && p[j + 1][1] === p[i][1]) j++;
      const a = Math.max(left, x(p[i][0])), b = Math.min(right, x(j + 1 < p.length ? p[j + 1][0] : end)), text = lane.text(p[i][1]), wide = ctx.measureText(text).width;
      if (wide + 8 * px <= b - a) {
        const base = y(p[i][1]) + (p[i][1] > 0 ? 14 : -5) * px;
        ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(a + 2 * px, base - 11 * px, wide + 4 * px, 13 * px);
        ctx.fillStyle = '#1f2a2c'; ctx.fillText(text, a + 4 * px, base);
      }
      i = j + 1;
    }
  }

  /** CSS pixels the lanes add under the plot, with the transcript strip where there are lines. @param {Lane[]} list @param {Cue[]} lines */
  const heightOf = (list, lines) => list.length ? (lines.length ? STRIP : 0) + list.length * LANE + FOOT : 0;

  const api = { LANE, FOOT, STRIP, lanes, speeds, cues, valueAt, cut, namesLines, readout, trace, steps, dots, paint, paintCues, heightOf, roundUp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRTrend = api;
})(typeof self !== 'undefined' ? self : this);
