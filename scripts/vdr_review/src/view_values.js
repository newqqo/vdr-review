// @ts-check
// 數值 CSV：把本次時段的船位、航速、舵角、俥鐘、轉速等，每隔幾秒取一次當時已收到的值，存成一個表。
// Values as CSV: position, speed, rudder, telegraph, engine speed and so on, taken every few seconds over the loaded
// window. Each cell is the last report by then, with the age limits of the ship state and the curves; never interpolated.
(function (/** @type {any} */ root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const VDR = node ? require('./vdr.js') : root.VDR, VDRTrend = node ? require('./view_trend.js') : root.VDRTrend;
  const { lastT, sourceNames } = node ? require('./view_util.js') : root.VDRViewUtil;
  const STEPS = [1, 2, 5, 10, 30, 60], WIND_MS = 10000;
  /** To knots, by the MWV and MWD unit letter. */
  const KNOTS = /** @type {Record<string, number>} */ ({ N: 1, M: 3600 / 1852, K: 1 / 1.852, S: 1609.344 / 1852 });
  /**
   * @typedef {{ head: string, at: (ms: number) => number | string | null }} Column
   * @typedef {{ lanes: any[], nav: any, positions: any[], age: number, wind: any[] | undefined, tr: (key: string, params?: object) => string, sourceLabel: (port: any) => string }} Source
   */
  /** One column per value that this window holds. @param {Source} source @returns {Column[]} */
  function columns({ lanes, nav, positions, age, wind, tr, sourceLabel }) {
    const out = /** @type {Column[]} */ ([]);
    const lost = (/** @type {number} */ ms) => positions[lastT(positions, ms)]?.lost <= ms;
    const point = (/** @type {number} */ ms) => { const p = positions[lastT(positions, ms)]; return p && ms - p.t <= age && !lost(ms) ? p : null; };
    const fixed = (/** @type {number | null | undefined} */ v, /** @type {number} */ digits) => v == null ? null : +v.toFixed(digits);
    if (positions.length) {
      out.push({ head: tr('values.lat'), at: ms => fixed(point(ms)?.lat, 6) }, { head: tr('values.lon'), at: ms => fixed(point(ms)?.lon, 6) });
      // Only where some position is no satellite fix, or the fix was lost.
      if (positions.some(p => p.fix || p.lost)) out.push({ head: tr('event.kind.fix'), at: ms => { const p = point(ms); return p ? tr('fix.' + (p.fix || 'ok')) : lost(ms) ? tr('fix.none') : null; } });
    }
    for (const [key, unit] of [['sog', 'kn'], ['cog', '°'], ['hdg', '°'], ['stw', 'kn']]) {
      if (nav.points?.[key]?.t.length) out.push({ head: key.toUpperCase() + ' (' + unit + ')', at: ms => fixed(VDR.navSampleAt(nav, key, ms)?.value, 3) });
    }
    for (const lane of lanes) for (const series of lane.series) {
      // Depth names its reference and an order says that it is one, as in the readout of the chart.
      const named = lane.series.length > 1 || series.order || lane.key === 'depth';
      const head = lane.title() + (lane.key === 'rudder' ? ' (°)' : '') + (named ? ' ' + series.label() : '') + (lane.sided ? tr('values.sided') : '');
      out.push({ head, at: ms => {
        const v = VDRTrend.valueAt(series, ms);
        if (!v) return null;
        // A lever keeps its position: once the report is old the text says so, as it does everywhere else.
        return lane.levels ? lane.text(v.value) + (v.age ? ' ' + tr('conn.age', { seconds: Math.round(v.age / 1000) }) : '') : fixed(v.value, 3);
      } });
    }
    const winds = new Map(), source = sourceNames(wind, sourceLabel);
    for (const x of wind || []) { const k = x.ref + '|' + x.port + '|' + x.talker; if (winds.has(k)) winds.get(k).push(x); else winds.set(k, [x]); }
    for (const [k, rows] of [...winds].sort((a, b) => 'RTN'.indexOf(a[0][0]) - 'RTN'.indexOf(b[0][0]))) {
      const many = [...winds.keys()].filter(other => other[0] === k[0]).length > 1, which = tr('values.wind.' + k[0]) + (many ? ' ' + source(rows[0]) : '');
      const last = (/** @type {number} */ ms) => { const x = rows[lastT(rows, ms)]; return x && ms - x.t <= WIND_MS ? x : null; };
      out.push({ head: which + ' (°)', at: ms => fixed(last(ms)?.angle, 1) },
        { head: which + ' (kn)', at: ms => { const x = last(ms); return x ? fixed(x.speed * (KNOTS[x.unit] ?? NaN), 1) : null; } });
    }
    return out;
  }
  /** Text is quoted and cannot start a formula in a spreadsheet; numbers stay numbers. @param {any} v */
  function cell(v) {
    if (v == null || Number.isNaN(v)) return '';
    if (typeof v === 'number') return String(v);
    const x = /^\s*[=+@-]/.test(v) ? "'" + v : v;
    return '"' + x.replace(/"/g, '""') + '"';
  }
  /**
   * The whole table as parts of a file. `rest` gives the page a turn between parts, because a day at one second has 86 400 rows.
   * @param {Column[]} list
   * @param {{ from: number, to: number, step: number, local: (ms: number) => string, heads: string[], rest?: () => Promise<any> }} how UTC ms and seconds
   */
  async function table(list, { from, to, step, local, heads, rest = async () => {} }) {
    const parts = ['\uFEFF' + [...heads, ...list.map(c => c.head)].map(cell).join(',') + '\r\n'];
    let lines = /** @type {string[]} */ ([]), rows = 0, due = Date.now() + 12;
    for (let i = 0; from + i * step * 1000 <= to; i++) {
      const ms = from + i * step * 1000;
      lines.push(cell(local(ms)) + ',' + new Date(ms).toISOString() + ',' + i * step + ',' + list.map(c => cell(c.at(ms))).join(','));
      rows++;
      if (Date.now() >= due) { parts.push(lines.join('\r\n') + '\r\n'); lines = []; await rest(); due = Date.now() + 12; }
    }
    if (lines.length) parts.push(lines.join('\r\n') + '\r\n');
    return { parts, rows };
  }

  /**
   * The button above the curves.
   * @param {VDRViewContext & { nav: any, ownReports: any[], ownAge: number, lanes: () => any[] }} deps
   */
  function create(deps) {
    const { $, tr, esc, S, NAME, tz, fmtDT, sourceLabel, reviewStart, reviewEnd, errorText, nav, ownReports, ownAge, lanes } = deps;
    const step = $('valuesStep'), button = $('valuesCsv'), note = $('valuesNote');
    const fill = () => { const v = step.value || '1'; step.innerHTML = STEPS.map(n => '<option value="' + n + '">' + esc(tr('values.every', { seconds: n })) + '</option>').join(''); step.value = v; };
    fill();
    button.onclick = async () => {
      button.disabled = true; note.textContent = '';
      const every = +step.value, name = NAME + tr('values.suffix', { seconds: every }), from = reviewStart(), to = reviewEnd();
      try {
        const list = columns({ lanes: lanes(), nav, positions: ownReports, age: ownAge, wind: S.conning?.values?.wind, tr, sourceLabel });
        const heads = [tr('seq.col.dateTime', { zone: (tz() >= 0 ? '+' : '') + tz() / 3600 }), 'UTC', tr('values.playback')];
        const { parts, rows } = await table(list, { from, to, step: every, heads, local: fmtDT, rest: () => root.VDRProject.yieldTask() });
        root.VDRViewUtil.download(name, new Blob(parts, { type: 'text/csv' }));
        note.textContent = tr('values.done', { count: rows });
      } catch (e) { note.textContent = tr('values.failed', { message: errorText(e) }); }
      finally { button.disabled = false; }
    };
    return { refreshLanguage: () => { fill(); note.textContent = ''; } };
  }
  const api = { create, columns, table, cell, STEPS };
  if (node) module.exports = api;
  else root.VDRValues = api;
})(typeof self !== 'undefined' ? self : this);
