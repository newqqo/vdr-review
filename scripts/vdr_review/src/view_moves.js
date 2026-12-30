// @ts-check
// 找操船動作：倒俥令與各檔位、推進指令（或推定的指令轉速）的倒俥與停俥、大舵角、主機倒轉、航速驟降，操作與聲音都密集的時段，以及自己訂的數值條件。用曲線（view_trend.js）同一份資料，只供跳到時間點。
// Finds conning moves: telegraph steps, astern and stop among propulsion orders (or an engine speed inferred to be the order), large rudder angles, an engine running astern, sudden losses of speed, periods with many orders and
// much sound, and values that meet a condition of the person's own. It reads the same lanes as the curves and only takes the user to a time; nothing here is exported.
(function (/** @type {any} */ root) {
  'use strict';
  const TREND = typeof module !== 'undefined' && module.exports ? require('./view_trend.js') : root.VDRTrend;
  const { wholeSecond, lasting, lastT, ONE_REPORT } = typeof module !== 'undefined' && module.exports ? require('./view_util.js') : root.VDRViewUtil;
  /** A rudder is large from 30 degrees and stays one place until it is 5 degrees inside that; a shaft is reversed, a pitch or an order astern, from 10 rpm or %.
   * An order is stop inside 5: some equipment sends an order of a few revolutions, of either sign, while the engine is stopped. */
  const LARGE = 30, EASED = 5, REVERSED = 10, STOPPED = 5;
  /** An answer up to 2 minutes after an order (or 10 s before it, as inputs differ) belongs to it. Two engines moved within 30 s are one place. */
  const ANSWER = 120000, EARLY = 10000, TOGETHER = 30000;
  /** Busy periods: 5 minutes from 30 s before a first order, at least 3 moves, the 10 busiest that do not overlap.
   * At most 2 from any half hour, or entering and leaving port would push out a short event at sea. */
  const PERIOD = 300000, LEAD = 30000, LEAST = 3, MOST = 10, NEAR = 1800000, FROM_ONE = 2;
  /** A rudder movement counts from 10 degrees; after 8 s within 3 degrees the next one starts from there. */
  const HELM = 10, STEADY = 3, REST = 8000;
  /** Steering modes (HTD) in which the autopilot moves the rudder: heading control, set on it or from outside, and track control. A report holds for 2 minutes. */
  const AUTOPILOT = /^[SHT]$/, MODE_HOLDS = 120000;
  /** Losses of speed: the 5 largest within 20 s, 0.2 kn or more and a minute apart, of a ship making 0.5 kn or more: below that a GPS scatters as much. */
  const FALL_SPAN = 20000, FALL_LEAST = 0.2, FALL_MOVING = 0.5, FALL_APART = 60000, FALL_MOST = 5;
  /** Where the browser keeps the person's own condition. */
  const OWN = 'vdrreview:find';
  /** Telegraph steps by level, with the words used on board. */
  const STEP = /** @type {Record<string, [string, string]>} */ ({ '-5': ['15', 'Crash astern'], '-4': ['14', 'Full astern'], '-3': ['13', 'Half astern'], '-2': ['12', 'Slow astern'],
    '-1': ['11', 'Dead slow astern'], '0': ['00', 'Stop'], '1': ['01', 'Dead slow ahead'], '2': ['02', 'Slow ahead'], '3': ['03', 'Half ahead'], '4': ['04', 'Full ahead'],
    '5': ['05', 'Navigation full ahead'] });

  /**
   * @typedef {[number, number]} Point UTC ms and value
   * @typedef {{ label: () => string, points: Point[], order: boolean, limit: number, hold: boolean, demand?: boolean, ahead?: boolean, every?: number }} Series `ahead`: the sign says ahead or astern; `every`: ms between two reports at a steady rate
   * @typedef {{ key: string, title: () => string, text: (value: number) => string, series: Series[], sided?: boolean, signed?: boolean, levels?: boolean }} Lane
   * @typedef {{ from: number, to: number, first: number, peak: number, at: number, already: boolean, old: number | null }} Run `first`: the value it began with; `at`: when the peak was reached; `old`: the last report before it, where it can have begun at any time since
   * @typedef {{ t: number, to: number, peak: number, already: boolean, order: number | null, answer: number | null, alone: boolean,
   *   text: (value: number) => string, who: (() => string)[], fell?: [number, number], first?: number, at?: number, old?: number | null }} Hit `fell`: the speeds before and after a loss of speed; `first`, `at`, `old`: as in a run, for a telegraph
   * @typedef {{ key: string, group: 'telegraph' | 'demand' | 'rudder' | 'engine' | 'speed', hits: Hit[], degrees?: number }} Choice
   * @typedef {{ from: number, to: number, telegraph: number, rudder: number, sound: number | null }} Period sound in ms, null while unknown
   */

  /**
   * Stretches where a value counts, from the first report that enters to the first that no longer stays.
   * A lever holds until it is moved; any other value ends where reports stop. The peak is the value that scores highest.
   * @param {Series} series @param {(v: number) => boolean} enter @param {(v: number) => boolean} stay @param {number} from @param {number} to @param {(v: number) => number} [score]
   * @returns {Run[]}
   */
  function runs(series, enter, stay, from, to, score = Math.abs) {
    const out = /** @type {Run[]} */ ([]);
    let run = /** @type {Run | null} */ (null), before = -Infinity;
    for (const [t, v] of series.points) {
      if (run && !series.hold && t - before > series.limit) run = null;
      if (run && !stay(v)) { run.to = t; run = null; }
      if (!run && enter(v)) out.push(run = { from: t, to: t, first: v, peak: v, at: t, already: false, old: series.every && before > -Infinity && t - before > ONE_REPORT ? before : null });
      if (run) { run.to = t; if (t <= from) run.first = v; if (score(v) > score(run.peak)) { run.peak = v; run.at = t; } }
      before = t;
    }
    if (run && series.hold) run.to = to;
    // The report before the window only tells what was already so when it begins.
    return out.filter(r => r.to >= from).map(r => r.from < from ? { ...r, from, at: Math.max(r.at, from), already: true } : r);
  }

  /** Orders with the answer that follows, then answers without an order. @param {Lane} lane @param {(v: number) => boolean} test @param {number} from @param {number} to @returns {Hit[]} */
  function telegraphHits(lane, test, from, to) {
    const read = (/** @type {boolean} */ order) => lane.series.filter(s => s.order === order).flatMap(s => runs(s, test, test, from, to));
    const orders = read(true), answers = read(false), stood = [...answers], answered = lane.series.some(s => !s.order), out = /** @type {Hit[]} */ ([]);
    const base = { text: lane.text, who: [lane.title] };
    orders.forEach((o, i) => {
      const next = orders[i + 1]?.from ?? Infinity, until = Math.min(o.from + ANSWER, next);
      let k = answers.findIndex(a => a.from >= o.from - EARLY && a.from <= until);
      // An answer just before the next order of this step belongs to that one if it is nearer to it and nothing else answers it.
      // One given while this order still stood is its own.
      if (k >= 0 && next - answers[k].from < Math.min(EARLY, answers[k].from - o.to) && !(answers[k + 1]?.from <= Math.min(next + EARLY, orders[i + 2]?.from ?? Infinity))) k = -1;
      const mine = k < 0 ? [] : answers.splice(k, 1), last = () => mine[mine.length - 1];
      // The answer lever may pass the step and come back to it while the order stands: one place.
      for (let j; mine.length && (j = answers.findIndex(x => x.from >= last().to && x.from < o.to && x.from - last().to <= TOGETHER)) >= 0;) mine.push(...answers.splice(j, 1));
      const a = mine[0], most = mine.reduce((m, x) => Math.abs(x.peak) > Math.abs(m.peak) ? x : m, o), start = a && a.from < o.from ? a : o;
      // Not answered: the answer lever did not stand there already, and the time for an answer lies in the period.
      const alone = !a && answered && o.from + ANSWER <= to && !stood.some(x => x.from <= o.from && x.to > o.from);
      out.push({ ...base, t: start.from, old: start.old, to: a ? last().to : o.to, first: o.first, peak: most.peak, at: most.at, already: o.already, order: o.from, answer: a ? a.from : null, alone });
    });
    for (const a of answers) out.push({ ...base, t: a.from, old: a.old, to: a.to, first: a.first, peak: a.peak, at: a.at, already: a.already, order: null, answer: a.from, alone: false });
    return out;
  }

  /** How an order and its answer were recorded, as a text and its values. Some equipment sends the two in turns, so either may come first. @param {number} order @param {number} answer @returns {[string, { seconds: number }]} */
  function replied(order, answer) {
    const late = answer - order;
    const ms = Math.abs(late), part = ms < 10000 ? 10 : 1;   // under ten seconds with a tenth, as the list of events shows them
    return [ms < 1000 ? 'moves.both' : late > 0 ? 'moves.answered' : 'moves.early', { seconds: Math.round(ms / 1000 * part) / part }];
  }

  /** Two engines were ordered the same, and both orders were answered or neither; moved before the window, nothing is said about the answer. @param {Hit} a @param {Hit} b */
  const alike = (a, b) => a.first === b.first && a.peak === b.peak && a.already === b.already
    && (a.already || (a.order == null) === (b.order == null) && (a.answer == null) === (b.answer == null) && a.alone === b.alone);
  /** The same move of several engines, rudders or inputs is one place; it names them only when some did not move. @param {Hit[][]} lists @param {(v: number) => number} [score] @param {(a: Hit, b: Hit) => boolean} [same] @returns {Hit[]} */
  function together(lists, score = Math.abs, same = () => true) {
    const out = /** @type {Hit[]} */ ([]);
    let first = 0;
    for (const hit of lists.flat().sort((a, b) => a.t - b.t)) {
      // Joining a move can extend its end but never changes its start.
      // Discard earlier starts from the search, keeping the first match at 30 s.
      while (first < out.length && hit.t - out[first].t > TOGETHER) first++;
      let i = first;
      while (i < out.length && (out[i].who.includes(hit.who[0]) || !same(out[i], hit))) i++;
      const place = out[i];
      if (!place) { out.push({ ...hit, who: [...hit.who] }); continue; }
      place.who.push(hit.who[0]); place.to = Math.max(place.to, hit.to); place.already ||= hit.already;
      if (score(hit.peak) > score(place.peak)) { place.peak = hit.peak; place.at = hit.at; place.text = hit.text; }
      // Answered: the later of the two answers.
      if (hit.order != null && hit.answer != null && place.order != null && place.answer != null && hit.answer - hit.order > place.answer - place.order) { place.order = hit.order; place.answer = hit.answer; }
    }
    for (const h of out) if (h.who.length === lists.length) h.who = [];
    return out;
  }

  /**
   * The largest losses of speed, in time order: a ship that strikes something slows down faster than any engine makes it.
   * One wrong report between two that agree does not count, and neither does a loss across a gap in the reports.
   * @param {Lane} lane @param {number} from @param {number} to @returns {Hit[]}
   */
  function falls(lane, from, to) {
    const { points, limit, label } = lane.series[0], n = points.length, held = new Int32Array(n);
    const v = points.map(([, x], i) => i && i < n - 1 ? Math.max(Math.min(points[i - 1][1], x), Math.min(Math.max(points[i - 1][1], x), points[i + 1][1])) : x);
    for (let i = n - 1; i >= 0; i--) held[i] = i < n - 1 && points[i + 1][0] - points[i][0] <= limit ? held[i + 1] : i;
    const all = /** @type {[number, number, number][]} */ ([]);
    for (let i = 0, j = 0; i < n; i++) {
      while (j < n - 1 && points[j + 1][0] - points[i][0] <= FALL_SPAN) j++;
      const k = Math.min(j, held[i]), fall = v[i] - v[k];
      if (fall > FALL_LEAST - 1e-6 && v[i] >= FALL_MOVING && points[i][0] >= from && points[k][0] <= to) all.push([fall, i, k]);
    }
    const out = /** @type {Hit[]} */ ([]);
    for (const [fall, i, k] of all.sort((a, b) => b[0] - a[0] || a[1] - b[1])) {
      if (out.length === FALL_MOST) break;
      // The place itself: from the last report still near the speed before to the first near the speed after.
      let a = k, b = i;
      while (v[a] < v[i] - fall * .1) a--;
      while (b < a || v[b] > v[k] + fall * .1) b++;
      const t = points[a][0];
      if (out.some(h => Math.abs(h.t - t) < FALL_APART)) continue;
      out.push({ t, to: points[b][0], peak: fall, already: false, order: null, answer: null, alone: false, text: lane.text, who: [label], fell: [v[a], v[b]] });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  /**
   * Which sign of the revolutions is ahead, 1 or -1: RPM gives the direction of rotation only. The orders in force while the shaft turned tell,
   * wherever all that ask for a way ask for the same one; most reports decide, as a shaft follows late. Without them it is the way the shaft
   * mostly turned, and also where it turned one way under orders of both: then something else, a pitch or a gear, makes the ship go astern.
   * @param {Point[]} points @param {{ series: Series, least: number }[]} orders least: anything smaller is an order to stop
   */
  function aheadSign(points, orders) {
    const turned = new Set(), asked = new Set();
    let told = 0, most = 0;
    for (const [t, v] of points) {
      if (Math.abs(v) < REVERSED) continue;
      const turn = Math.sign(v), ways = new Set();
      turned.add(turn); most += turn;
      for (const { series, least } of orders) { const now = TREND.valueAt(series, t)?.value ?? 0; if (Math.abs(now) >= least) ways.add(Math.sign(now)); }
      if (ways.size === 1) for (const way of ways) { asked.add(way); told += way * turn; }
    }
    return (turned.size === 1 && asked.size === 2 ? most : told || most) < 0 ? -1 : 1;
  }

  /**
   * What can be found between two UTC ms, each with its places in time order. Astern, large rudder angles and running astern
   * are listed even when there are none, so that "none" is an answer; other steps only where they occur.
   * @param {Lane[]} lanes @param {number} from @param {number} to @returns {Choice[]}
   */
  function choices(lanes, from, to) {
    const out = /** @type {Choice[]} */ ([]);
    const telegraphs = lanes.filter(l => l.key.startsWith('telegraph')), rudder = lanes.find(l => l.key === 'rudder');
    if (telegraphs.length) {
      const at = (/** @type {(v: number) => boolean} */ test) => together(telegraphs.map(l => telegraphHits(l, test, from, to)), Math.abs, alike);
      out.push({ key: 'astern', group: 'telegraph', hits: at(v => v < 0) });
      for (const level of [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]) {
        const hits = at(v => v === level);
        if (hits.length) out.push({ key: 'step' + level, group: 'telegraph', hits });
      }
      // Keep each step's order and answer together. "Any astern" covers the same steps again.
      const steps = out.filter(c => c.key.startsWith('step')).flatMap(c => c.hits).sort((a, b) => a.t - b.t);
      if (steps.length) out.unshift({ key: 'allSteps', group: 'telegraph', hits: steps });
    }
    const seen = (/** @type {Lane} */ lane, /** @type {Series} */ s, /** @type {(v: number) => boolean} */ enter, /** @type {(v: number) => boolean} */ stay) =>
      runs(s, enter, stay, from, to).map(r => /** @type {Hit} */ ({ t: r.from, to: r.to, peak: r.peak, already: r.already, order: null, answer: null, alone: false, text: lane.text, who: [s.label] }));
    const demands = ordered(lanes);
    if (demands.length) {
      const inferred = demands[0].inferred, group = inferred ? 'engine' : 'demand', name = inferred ? 'inferred' : 'demand';
      const at = (/** @type {(v: number) => boolean} */ enter, /** @type {(v: number) => boolean} */ stay) =>
        together(demands.map(({ lane, series }) => seen(lane, series, enter, stay)));
      out.push({ key: name + 'Astern', group, hits: at(v => v <= -REVERSED, v => v <= -STOPPED) },
        { key: name + 'Stop', group, hits: at(v => Math.abs(v) < STOPPED, v => Math.abs(v) < REVERSED) });
    }
    if (rudder) {
      const actual = rudder.series.filter(s => !s.order), series = actual.length ? actual : rudder.series;
      for (const [key, sign] of /** @type {[string, number][]} */ (rudder.signed ? [['plus', 1], ['minus', -1]] : [['stbd', 1], ['port', -1]]))
      {
        const far = (/** @type {number} */ least) => together(series.map(s => seen(rudder, s, v => v * sign >= least, v => v * sign >= least - EASED)));
        // Never that far: the largest angle there was, in steps of 5 down to 10, or "30 degrees or more (0)" reads as no rudder to that side.
        let degrees = LARGE, hits = far(degrees);
        while (!hits.length && degrees > HELM) hits = far(degrees -= 5);
        out.push({ key, group: 'rudder', hits, degrees });
      }
    }
    // Reversed is against ahead: by the clutch where the recording has it, otherwise by aheadSign. With a pitch that changes, the orders say nothing of the shaft.
    const orders = lanes.some(l => l.key === 'pitch' || l.key === 'prcPitch') ? [] : lanes.flatMap(l => l.series.filter(s => l.levels || s.demand).map(series => ({ series, least: l.levels ? 1 : STOPPED })));
    const engines = lanes.filter(l => l.key.startsWith('rpm') || l.key === 'pitch').flatMap(l => l.series.filter(s => !s.demand && !s.order).map(s => {
      const way = l.key === 'pitch' || s.ahead ? 1 : aheadSign(s.points, orders);
      return seen(l, s, v => v * way <= -REVERSED, v => v * way < 0);
    }));
    if (engines.length) out.push({ key: 'reverse', group: 'engine', hits: together(engines) });
    const speed = lanes.find(l => l.key === 'sog') || lanes.find(l => l.key === 'stw');
    if (speed) out.push({ key: 'slowing', group: 'speed', hits: falls(speed, from, to) });
    return out;
  }

  /**
   * Orders to the engine, with the lane that says their unit; below zero is astern. PRC sentences say what they are. Without them and without
   * a telegraph, the one of two engine speeds sent as XDR that was inferred to be the order takes their place.
   * @param {Lane[]} lanes @returns {{ lane: Lane, series: Series, inferred: boolean }[]}
   */
  function ordered(lanes) {
    const said = lanes.flatMap(lane => lane.series.filter(s => s.demand).map(series => ({ lane, series, inferred: false })));
    if (said.length || lanes.some(l => l.key.startsWith('telegraph'))) return said;
    return lanes.filter(l => l.key === 'rpmX').flatMap(lane => lane.series.filter(s => s.order).map(series => ({ lane, series, inferred: true })));
  }

  /** What a value can be asked for: to one side of zero or both for an angle or a rate of turn, over or under for the rest. @param {Lane} lane */
  const sidesOf = lane => lane.sided ? ['stbd', 'port', 'either'] : lane.signed ? ['plus', 'minus', 'both'] : ['over', 'under'];
  /** How far a value goes the way that was asked for. @type {Record<string, (v: number) => number>} */
  const SCORE = { over: v => v, under: v => -v, stbd: v => v, port: v => -v, plus: v => v, minus: v => -v };

  /**
   * A condition to start from, near the highest value recorded (the lowest depth), so that the first look finds something.
   * An angle or a rate of turn starts at 20 to either side. @param {Lane} lane @returns {[string, number]}
   */
  function usual(lane) {
    const sides = sidesOf(lane), depth = lane.key === 'depth';
    if (lane.key === 'rudder' || lane.key === 'rot') return [sides[2], 20];
    let most = depth ? Infinity : 0;
    for (const s of lane.series) if (!s.order || lane.series.every(x => x.order)) for (const [, v] of s.points) most = depth ? Math.min(most, v) : Math.max(most, sides.length === 3 ? Math.abs(v) : v);
    const near = most * (depth ? 1.1 : .9), unit = most < 5 ? 10 : 1;
    return [sides.length === 3 ? sides[2] : depth ? 'under' : 'over', depth ? Math.ceil(near * unit) / unit : Math.floor(near * unit) / unit];
  }

  /**
   * Where a value meets a condition. A value that wavers around the number is one place until it stays away for 30 s or goes over to the other side.
   * The actual values count; an order only where nothing else was recorded. Either side means two searches: a swing from one to the other is two places.
   * @param {Lane} lane @param {string} side @param {number} limit @param {number} from @param {number} to @returns {Hit[]}
   */
  function meeting(lane, side, limit, from, to) {
    if (side === 'either' || side === 'both') return (side === 'either' ? ['stbd', 'port'] : ['plus', 'minus']).flatMap(s => meeting(lane, s, limit, from, to)).sort((a, b) => a.t - b.t);
    const score = SCORE[side], least = side === 'under' ? -limit : limit, test = (/** @type {number} */ v) => score(v) >= least;
    const crossed = (/** @type {Point[]} */ points, /** @type {number} */ a, /** @type {number} */ b) => side !== 'over' && side !== 'under' && TREND.cut(points, a, b).some((/** @type {Point} */ [t, v]) => t >= a && t < b && score(v) < 0);
    const actual = lane.series.filter(s => !s.order), lists = (actual.length ? actual : lane.series).map(s => {
      const hits = /** @type {Hit[]} */ ([]);
      for (const r of runs(s, test, test, from, to, score)) {
        const last = hits[hits.length - 1];
        if (!last || r.from - last.to > TOGETHER || crossed(s.points, last.to, r.from)) { hits.push({ t: r.from, to: r.to, peak: r.peak, already: r.already, order: null, answer: null, alone: false, text: lane.text, who: [s.label] }); continue; }
        last.to = r.to;
        if (score(r.peak) > score(last.peak)) last.peak = r.peak;
      }
      return hits;
    });
    return together(lists, score);
  }

  /** When the rudder, or an order to the engine, started each movement of 10 degrees, rpm or % or more, UTC ms. @param {Point[]} points @returns {number[]} */
  function helmMoves(points) {
    const out = [];
    if (!points.length) return out;
    // `pivot` is where the current movement began or turned; `rest` is where the rudder last came to a stop.
    let pivot = points[0][1], way = 0, rest = pivot, since = points[0][0];
    for (const [t, v] of points) {
      if (Math.abs(v - rest) > STEADY) { rest = v; since = t; } else if (t - since >= REST) { pivot = rest; way = 0; }
      if (way && (v - pivot) * way > 0) pivot = v;
      else if (Math.abs(v - pivot) >= HELM) { way = Math.sign(v - pivot); pivot = v; out.push(t); }
    }
    return out;
  }

  /**
   * Whether the autopilot moved the rudder at t: in a sea it corrects all the time, and nobody ordered that. Every instrument that reports the steering mode
   * has to say so; if none does, or one says otherwise, the movement counts.
   * @param {any[]} steer reports of the steering mode, in time order @param {number} t
   */
  function byAutopilot(steer, t) {
    const seen = new Set();
    for (let i = lastT(steer, t); i >= 0 && t - steer[i].t <= MODE_HOLDS; i--) {
      const x = steer[i], instrument = x.port + '|' + x.talker;
      if (seen.has(instrument)) continue;
      if (x.lost <= t || !AUTOPILOT.test(x.mode)) return false;
      seen.add(instrument);
    }
    return seen.size > 0;
  }

  /**
   * The busiest periods by telegraph changes (other engine orders without a telegraph) and rudder movements steered by hand, in time order.
   * @param {Lane[]} lanes @param {number} from @param {number} to @param {any[]} [steer] reports of the steering mode @returns {Period[]}
   */
  function busy(lanes, from, to, steer = []) {
    const moves = /** @type {{ t: number, bell: number }[]} */ ([]);
    const telegraphs = lanes.filter(l => l.key.startsWith('telegraph'));
    const bells = (telegraphs.length ? telegraphs.flatMap(l => {
      // Some recordings hold hardly any orders, others no answers: the line that moved most is counted.
      const changes = l.series.map(({ points: p }) => p.filter(([, v], i) => i && v !== p[i - 1][1]).map(([t]) => t));
      return changes.reduce((a, b) => b.length > a.length ? b : a);
    }) : ordered(lanes).flatMap(({ series }) => helmMoves(series.points))).sort((a, b) => a - b);
    for (const t of bells) if (t >= from && !(moves.length && t - moves[moves.length - 1].t < 3000)) moves.push({ t, bell: 1 });
    // Two instruments report the same helm, and one of them may stand still all the time: here too the one that moved most.
    const helm = (lanes.find(l => l.key === 'rudder')?.series || []).filter(s => !s.order).map(s => helmMoves(s.points)).reduce((a, b) => b.length > a.length ? b : a, []);
    for (const t of helm) if (t >= from && !byAutopilot(steer, t)) moves.push({ t, bell: 0 });
    moves.sort((a, b) => a.t - b.t);
    const all = /** @type {Period[]} */ ([]);
    let first = 0, end = 0, bell = 0;
    for (const m of moves) {
      const start = Math.max(from, m.t - LEAD), until = Math.min(to, start + PERIOD);
      while (end < moves.length && moves[end].t <= until) bell += moves[end++].bell;
      while (moves[first].t < start) bell -= moves[first++].bell;
      if (end - first >= LEAST) all.push({ from: start, to: until, telegraph: bell, rudder: end - first - bell, sound: null });
    }
    const picked = /** @type {Period[]} */ ([]);
    for (const p of all.sort((a, b) => count(b) - count(a) || a.from - b.from)) {
      if (picked.length === MOST) break;
      if (picked.every(q => p.to <= q.from || p.from >= q.to) && picked.filter(q => Math.abs(p.from - q.from) < NEAR).length < FROM_ONE) picked.push(p);
    }
    return picked.sort((a, b) => a.from - b.from);
  }
  const count = (/** @type {Period} */ p) => p.telegraph + p.rudder;
  /** Busiest first: sound all the time doubles the weight of the moves; a period without known sound gets the average. @param {Period[]} periods @returns {Period[]} */
  function ranked(periods) {
    const share = (/** @type {Period} */ p) => p.sound == null ? null : p.sound / Math.max(1, p.to - p.from), known = periods.map(share).filter(x => x != null);
    const usual = known.length ? known.reduce((a, b) => a + /** @type {number} */ (b), 0) / known.length : 0;
    return [...periods].sort((a, b) => count(b) * (1 + (share(b) ?? usual)) - count(a) * (1 + (share(a) ?? usual)) || a.from - b.from);
  }

  /** Milliseconds covered by any of the intervals inside a period. @param {[number, number][]} intervals @param {number} from @param {number} to */
  function covered(intervals, from, to) {
    let sum = 0, until = from;
    for (const [a, b] of [...intervals].sort((x, y) => x[0] - y[0])) {
      const start = Math.max(a, until), end = Math.min(b, to);
      if (end > start) { sum += end - start; until = end; }
    }
    return sum;
  }

  /**
   * The "Find" menu above the conning panel; tick(t) marks the place at the playhead.
   * @param {VDRViewContext & { nav: any, conningRows: any[], conningTick: (t: number) => void, lever: (code: string) => string, timeLink: (ms: number, label: string, withPlayback?: boolean) => string, clockMs: (ms: number) => string,
   *   activity: (ch: string) => [number, number][], analyse: (channels: string[], start: number, end: number, signal: AbortSignal) => Promise<any> }} deps
   */
  function create(deps) {
    const { $, tr, esc, html, fmtClock, fmtDT, S, CHS, DUR, timeAt, tz, tNow, queryMs, seekReport, reviewStart, reviewEnd, editor, sourceLabel, nav, conningRows, lever, timeLink, clockMs, activity, analyse, reveal } = deps;
    const panel = $('conningDetails'), pick = $('movePick'), list = $('moveList'), own = $('moveOwn'), value = $('ownValue'), limit = $('ownLimit'), side = $('ownSide');
    const names = { tr, sourceLabel, lever, rowLabel: (/** @type {string} */ key) => conningRows.find(r => r.key === key)?.label() ?? key };
    let found = /** @type {Choice[]} */ ([]), periods = /** @type {Period[]} */ ([]), order = /** @type {Period[]} */ ([]), builtFor = '', chosen = '', current = -1, counted = 'moves.count';
    let scan = /** @type {AbortController | null} */ (null), done = 0;
    // The person's own condition: the value looked at last, and the number and side last used for each value.
    let values = /** @type {Lane[]} */ ([]), wanted = /** @type {{ value: string, at: Record<string, [string, number]> }} */ ({ value: '', at: {} });
    try { const kept = JSON.parse(localStorage.getItem(OWN) || ''); if (kept && typeof kept.value === 'string' && typeof kept.at === 'object') wanted = { value: kept.value, at: { ...kept.at } }; } catch (e) { /* none yet */ }
    const lane = () => values.find(l => l.key === wanted.value) || values[0];
    /** The condition for one value: as last set by the person, or one to start from. @param {Lane} l @returns {[string, number]} */
    const condition = l => {
      const [kept, number] = wanted.at[l.key] || [];
      return kept && sidesOf(l).includes(kept) && Number.isFinite(number) ? [kept, /** @type {number} */ (number)] : usual(l);
    };
    const keep = () => { try { localStorage.setItem(OWN, JSON.stringify(wanted)); } catch (e) { /* private window */ } };
    const step = (/** @type {number} */ level) => { const [code, english] = STEP[level], name = lever(code); return name === english ? name : name + ' ' + english.toUpperCase(); };
    const label = (/** @type {string} */ key) => key.startsWith('step') ? step(+key.slice(4)) : tr('moves.' + key, { degrees: found.find(c => c.key === key)?.degrees });
    const at = (/** @type {number} */ ms) => fmtClock(wholeSecond(ms / 1000)).slice(0, 8);

    function build() {
      const from = reviewStart(), to = reviewEnd(), V = S.conning?.values;
      if (builtFor === from + '|' + tz()) return;
      builtFor = from + '|' + tz(); stop();
      const lanes = V ? TREND.lanes({ rudder: V.rudder, order: V.order, telegraph: V.telegraph, rpm: V.rpm, prc: V.prc, thruster: V.thruster, rot: V.rot, depth: V.depth }, from, to, names) : [];
      const speeds = TREND.speeds(nav, from, to, tr);
      found = choices([...lanes, ...speeds], from, to); periods = busy(lanes, from, to, V?.steer); order = periods;
      values = [...speeds, ...lanes.filter(l => !l.levels)];
      const orders = ordered(lanes);
      counted = !orders.length || found.some(c => c.group === 'telegraph') ? 'moves.count' : orders[0].inferred ? 'moves.countInferred' : 'moves.countDemand';
      // What was not recorded is said once, so that a missing picture or choice is not taken for a fault.
      const missing = [['rudder', 'rudder'], ['telegraph', 'telegraph'], ['rpm', 'rpmE']].filter(([kind]) => !V?.[kind]?.length).map(([, row]) => 'conn.row.' + row);
      $('moves').hidden = !found.length && !values.length && !missing.length;
      $('movesBar').hidden = !found.length && !values.length;
      html('movesMissing', () => missing.length ? esc(tr('moves.missing', { names: missing.map(k => tr(k)).join(tr('conn.sep')) })) : '');
      if (chosen === 'own' ? !values.length : chosen === 'busy' ? !handled() : !found.some(c => c.key === chosen)) chosen = '';
      html('movePick', options); ask(); show();
      if (chosen === 'busy') listen();
    }
    /** Whether any orders, rudder or engine were recorded: without them there are no busy periods. */
    const handled = () => found.some(c => c.group !== 'speed');
    function options() {
      const option = (/** @type {string} */ key, /** @type {number} */ n) => '<option value="' + key + '"' + (key === chosen ? ' selected' : '') + '>' + esc(tr('moves.option', { label: label(key), count: n })) + '</option>';
      return '<option value="">' + esc(tr('moves.pick')) + '</option>' + (['telegraph', 'demand', 'rudder', 'engine', 'speed']).map(g => {
        const own = found.filter(c => c.group === g);
        return own.length ? '<optgroup label="' + esc(tr(g === 'engine' || g === 'speed' ? 'moves.' + g : 'conn.row.' + (g === 'demand' ? 'prc' : g))) + '">' + own.map(c => option(c.key, c.hits.length)).join('') + '</optgroup>' : '';
      }).join('') + (handled() ? '<optgroup label="' + esc(tr('moves.periods')) + '">' + option('busy', periods.length) + '</optgroup>' : '')
        + (values.length ? '<option value="own"' + (chosen === 'own' ? ' selected' : '') + '>' + esc(tr('moves.own')) + '</option>' : '');
    }
    /** The three fields of the own condition: the value, the number, and the side. */
    function ask() {
      own.hidden = chosen !== 'own';
      if (own.hidden) return;
      const l = lane(), [which, number] = condition(l);
      html('ownValue', () => values.map(x => '<option value="' + esc(x.key) + '"' + (x === lane() ? ' selected' : '') + '>'
        + esc(x.key === 'rudder' ? tr('conn.of', { label: x.title(), which: '°' }) : x.title()) + '</option>').join(''));
      html('ownSide', () => sidesOf(lane()).map(s => '<option value="' + s + '"' + (s === condition(lane())[0] ? ' selected' : '') + '>' + esc(tr('moves.side.' + s)) + '</option>').join(''));
      limit.value = String(number); side.value = which;
    }
    /** Takes over the fields, keeps them for the next recording and looks again. */
    function changed() {
      const l = lane(), number = limit.valueAsNumber;
      if (Number.isFinite(number)) wanted.at[l.key] = [side.value, number];
      wanted.value = l.key; keep(); show();
    }
    /** Astern begins with one step and may go on to a higher one. @param {Hit} h */
    const astern = h => h.first == null || h.first === h.peak ? step(h.peak) : tr('moves.upTo', { first: step(h.first), most: step(h.peak), time: at(h.at ?? h.t) });
    /** The rows shown, as [time, end, words]. @returns {[number, number, string][]} */
    function rows() {
      if (chosen === 'busy') return order.map(p => [p.from, p.to, tr(counted, { telegraph: p.telegraph, rudder: p.rudder }) + tr('conn.sep')
        + (p.sound == null ? tr('moves.soundUnknown') : tr('moves.sound', { time: lasting(p.sound, tr) }))]);
      const choice = found.find(c => c.key === chosen), mine = chosen === 'own', [which, number] = mine ? condition(lane()) : ['', 0];
      const hits = !mine ? choice?.hits || [] : limit.value === '' ? [] : meeting(lane(), which, number, reviewStart(), reviewEnd());
      return hits.map(h => [h.t, h.to, h.fell ? tr('moves.fell', { from: h.fell[0].toFixed(1), to: h.text(h.fell[1]), time: lasting(h.to - h.t, tr) }) : [
        h.who.map(w => w()).join(tr('sep.and')),
        h.already ? tr('moves.already') : h.old != null ? tr('event.between', { from: at(h.old), to: at(h.t) }) : '',
        chosen === 'allSteps' ? step(h.peak) : chosen === 'astern' ? astern(h) : choice?.group === 'telegraph' || chosen === 'demandStop' ? '' : tr(which === 'under' ? 'moves.least' : 'moves.most', { value: h.text(h.peak) }),
        choice?.group !== 'telegraph' || h.already ? '' : h.order != null && h.answer != null
          ? tr(...replied(h.order, h.answer))
          : tr(h.alone ? 'moves.unanswered' : h.order != null ? 'trend.telegraphOrder' : 'trend.answer'),
        tr('moves.held', { time: lasting(h.to - h.t, tr) })].filter(Boolean).join(tr('conn.sep'))]);
    }
    /** Nothing met the own condition: how far the value did go that way. */
    function furthest() {
      const l = lane(), [which] = condition(l), hits = meeting(l, which, which === 'under' ? Infinity : -Infinity, reviewStart(), reviewEnd());
      const score = SCORE[which] || Math.abs, best = hits.reduce((/** @type {Hit | null} */ a, h) => a && score(a.peak) >= score(h.peak) ? a : h, null);
      // An angle that was only ever on the other side did not go that way at all.
      return best && (!l.signed && !l.sided || score(best.peak) > 0) ? tr('conn.sep') + tr(which === 'under' ? 'moves.least' : 'moves.most', { value: best.text(best.peak) }) : '';
    }
    let shown = /** @type {[number, number, string][]} */ ([]);
    function show() {
      current = -1;
      html('moveList', () => { shown = rows(); return shown.map(([t, to, words], i) => '<li data-i="' + i + '"' + (i === current ? ' class="cur"' : '') + ' title="' + esc(fmtDT(t)) + '">'
        + timeLink(t, chosen === 'busy' ? at(t) + '–' + at(to) : clockMs(t), true) + ' <span>' + esc(words) + '</span></li>').join(''); });
      html('moveStatus', () => esc(!chosen ? '' : scan ? tr('moves.scanning', { done, count: periods.length }) : chosen === 'own' && limit.value === '' ? '' : !shown.length ? tr('moves.none') + (chosen === 'own' ? furthest() : '') : chosen === 'own' ? tr('moves.places', { count: shown.length }) : ''));
      list.hidden = !shown.length;
      $('movePrev').disabled = $('moveNext').disabled = !shown.length;
      tick(tNow());
    }
    /** Sound in a period on any channel, with the transcript; null unless one channel is analysed for most of it. @param {Period} p */
    function soundIn(p) {
      const start = timeAt(0), a = Math.max(0, p.from / 1000 - start), b = Math.min(DUR, p.to / 1000 - start), spans = /** @type {[number, number][]} */ ([]);
      let known = false;
      for (const ch of Object.keys(CHS)) {
        const flags = CHS[ch].envKnown, size = Math.round(b - a);
        let n = 0;
        for (let k = 0; k < size; k++) if (!flags || flags[Math.floor((a + k) * DSP.ENV_RATE)]) n++;
        if (n < size * .8) continue;
        known = true;
        for (const [x, y] of activity(ch)) if (y > a && x < b) spans.push([x * 1000, y * 1000]);
      }
      if (!known) return null;
      for (const lines of Object.values(editor()?.state() || {})) for (const c of /** @type {any[]} */ (lines)) if (c.text && c.end > a && c.start < b) spans.push([c.start * 1000, c.end * 1000]);
      return covered(spans, a * 1000, b * 1000);
    }
    function stop() { scan?.abort(); scan = null; }
    /** Reads the sound of the candidate periods only, one after the other, and ranks them once all are known. */
    async function listen() {
      stop();
      const own = scan = new AbortController(), channels = Object.keys(CHS), start = timeAt(0);
      done = 0; order = periods; show();
      for (const p of periods) {
        p.sound = soundIn(p);
        if (p.sound == null && channels.length) {
          try { await analyse(channels, p.from / 1000 - start, p.to / 1000 - start, own.signal); } catch { /* the period keeps "not analysed" */ }
          if (own.signal.aborted) return;
          p.sound = soundIn(p);
        }
        done++; show();
      }
      scan = null; order = ranked(periods); show();
    }
    function tick(/** @type {number} */ t) {
      if (!panel.open) return;
      build();
      const ms = queryMs(t);
      let now = -1;
      shown.forEach(([from, to], i) => { if (from <= ms && ms <= Math.max(to, from + 1000)) now = i; });
      if (now === current) return;
      list.querySelector('li.cur')?.classList.remove('cur');
      current = now;
      list.querySelector('li[data-i="' + now + '"]')?.classList.add('cur');
    }
    const go = (/** @type {number} */ way) => {
      const now = queryMs(tNow()), times = shown.map(r => r[0]).sort((a, b) => a - b);
      const t = way > 0 ? times.find(x => x > now + 500) : times.reverse().find(x => x < now - 1500);
      if (t != null) seekReport(t);
    };
    pick.onchange = () => { chosen = pick.value; stop(); ask(); if (chosen === 'busy') listen(); else show(); };
    value.onchange = () => { wanted.value = value.value; keep(); ask(); show(); };
    limit.oninput = side.onchange = changed;
    // Losses of speed are looked for beside the curves first: from there the panel opens with that choice.
    $('plotFalls').hidden = !['sog', 'stw'].some(key => nav.points?.[key]?.t.length);
    $('plotFalls').onclick = () => { reveal('conningDetails'); build(); pick.value = 'slowing'; pick.onchange(); };
    /** From the ship strip, show the steps near the playhead or the particular instrument if there are several. @param {string} key */
    function showTelegraph(key) {
      reveal('conningDetails');
      // The toggle event runs later. Replace readings left from the last visit before scrolling to this one.
      deps.conningTick(tNow());
      build();
      if (conningRows.filter(r => r.key.startsWith('telegraph')).length === 1 && found.some(c => c.key === 'allSteps')) {
        pick.value = 'allSteps'; pick.onchange();
        const ms = queryMs(tNow()), near = shown.findLastIndex(([t]) => t <= ms);
        $('movesBar').scrollIntoView({ block: 'nearest' });
        list.children[Math.max(0, near)]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      // Leave the person's Find choice alone.
      $('conningList').querySelector('[data-k="' + CSS.escape(key) + '"] > :last-child')?.scrollIntoView({ block: 'nearest' });
    }
    $('movePrev').onclick = () => go(-1);
    $('moveNext').onclick = () => go(1);
    list.onclick = (/** @type {any} */ e) => {
      const play = e.target.closest('[data-play-before]');
      if (play) return deps.playBefore(+play.dataset.playBefore);
      const b = e.target.closest('[data-t]') || e.target.closest('li')?.querySelector('[data-t]');
      if (b) seekReport(+b.dataset.t);
    };
    const opened = panel.ontoggle;
    panel.ontoggle = (/** @type {any} */ e) => { opened?.call(panel, e); tick(tNow()); };
    return { tick, showTelegraph };
  }

  const api = { create, runs, replied, choices, falls, meeting, sidesOf, usual, helmMoves, busy, ranked, covered };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRMoves = api;
})(typeof self !== 'undefined' ? self : this);
