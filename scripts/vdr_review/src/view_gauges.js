// @ts-check
// 操船圖示：相對風與橫移（船形俯視圖）、舵角條、俥鐘階梯。和操船面板的文字列是同一筆資料，不另外計算。
// Pictures of the conning values: relative wind and sideways speed on a ship seen from above, rudder bars and telegraph
// ladders. They show the same reports as the text rows. Only what the recording contains is drawn, every source on its own.
(function (/** @type {any} */ root) {
  'use strict';
  /** The text rows state the age of a value after 10 s, and of a telegraph after 2 minutes. The pictures use the same limits. */
  const FRESH = 10000, HOLD = 120000;
  const { toSide, signed, helm, sourceNames, telegraphKey } = typeof module !== 'undefined' && module.exports ? require('./view_util.js') : root.VDRViewUtil;
  /** Telegraph lever codes of ETL (IEC 61162-1), from the top of the ladder to the bottom. */
  const STEPS = ['05', '04', '03', '02', '01', '00', '11', '12', '13', '14', '15'];
  /** Full scale of a rudder bar in degrees: the smallest that holds every angle of the recording. */
  const SCALES = [35, 45, 70, 90];

  /**
   * @typedef {{ values: any, tr: (key: string, params?: object) => string, esc: (text: string) => string, sourceLabel: (port: any) => string,
   *   rowLabel: (key: string) => string, lastT: (list: any[], ms: number) => number }} Deps
   */

  /** @param {number} n */
  const px = n => String(Math.round(n * 10) / 10);

  /** An arrow as a line and a head. @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {string} kind */
  function arrow(x1, y1, x2, y2, kind) {
    const d = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / d, uy = (y2 - y1) / d, bx = x2 - ux * 8, by = y2 - uy * 8;
    return '<path class="' + kind + ' shaft" d="M' + px(x1) + ' ' + px(y1) + 'L' + px(bx) + ' ' + px(by) + '"/><path class="' + kind + '" d="M' + px(x2) + ' ' + px(y2)
      + 'L' + px(bx - uy * 5) + ' ' + px(by + ux * 5) + 'L' + px(bx + uy * 5) + ' ' + px(by - ux * 5) + 'z"/>';
  }

  /** @param {any[]} list @param {(x: any) => string} key @returns {Map<string, any[]>} */
  function grouped(list, key) {
    const groups = new Map();
    for (const x of list || []) { const k = key(x); if (groups.has(k)) groups.get(k).push(x); else groups.set(k, [x]); }
    return groups;
  }

  /** @param {Deps} deps */
  function create(deps) {
    const { values, tr, esc, sourceLabel, rowLabel, lastT } = deps;
    const byName = (/** @type {any} */ a, /** @type {any} */ b) => String(a).localeCompare(String(b), 'en', { numeric: true });
    /** The latest report at or before ms, unless its instrument has said since that it has no valid value, and how old it is once that has to be said. @param {any[] | undefined} list @param {number} ms @param {number} limit */
    function now(list, ms, limit = FRESH) {
      const x = list?.[lastT(list, ms)];
      return x && !(x.lost <= ms) ? { x, old: ms - x.t > limit, age: ms - x.t > limit ? ' ' + tr('conn.age', { seconds: Math.round((ms - x.t) / 1000) }) : '' } : null;
    }
    const sided = (/** @type {number} */ v, /** @type {string} */ unit) => toSide(tr, v, unit);
    const side = (/** @type {number} */ v) => v < 0 ? 'port' : 'stbd';
    const line = (/** @type {string} */ text, kind = '') => '<div' + (kind ? ' class="' + kind + '"' : '') + '>' + esc(text) + '</div>';
    const figure = (/** @type {string} */ name, /** @type {string} */ body) => '<div class="gauge ' + name + '">' + body + '</div>';

    // ---- 船形俯視圖：相對風的箭頭由風來的方向指向船；橫移箭頭指向船移動的方向 ----
    // With several wind gauges or speed logs the first is drawn and named. A log counts with sideways speed, over the ground where it measures that.
    const winds = [...grouped((values.wind || []).filter((/** @type {any} */ x) => x.ref === 'R'), x => x.port + '|' + x.talker)].sort((a, b) => byName(a[0], b[0])).map(x => x[1]), wind = winds[0] || [];
    const logs = [...grouped(values.speedLog, x => x.port + '|' + x.talker).values()].sort((a, b) => byName(a[0].port, b[0].port)).map(rows => {
      const basis = ['ground', 'water'].find(k => rows.some(x => x[k][1] != null || x[k][2] != null));
      return basis ? { basis, rows, stern: rows.some(x => x[basis][2] != null) } : null;
    }).filter(x => x != null);
    function ship(/** @type {number} */ ms) {
      const w = now(wind, ms), log = logs[0], s = log && now(log.rows, ms), speeds = s ? s.x[log.basis] : [], faded = s?.old ? ' old' : '';
      let art = '<circle class="ring" cx="100" cy="100" r="64"/>';
      for (let a = 0; a < 360; a += 30) {
        const x = Math.sin(a * Math.PI / 180), y = -Math.cos(a * Math.PI / 180), r = a % 90 ? 60 : 56;
        art += '<path class="ring" d="M' + px(100 + 64 * x) + ' ' + px(100 + 64 * y) + 'L' + px(100 + r * x) + ' ' + px(100 + r * y) + '"/>';
      }
      art += '<path class="hull" d="M100 48C110 60 117 70 117 84V142Q117 150 109 150H91Q83 150 83 142V84C83 70 90 60 100 48z"/>';
      if (w) {
        const x = Math.sin(w.x.angle * Math.PI / 180), y = -Math.cos(w.x.angle * Math.PI / 180);
        art += arrow(100 + 86 * x, 100 + 86 * y, 100 + 65 * x, 100 + 65 * y, 'wind' + (w.old ? ' old' : ''));
      }
      if (speeds[0] != null) {
        art += '<text class="big' + faded + '" x="100" y="' + (speeds[0] < 0 ? 104 : 116) + '">' + Math.abs(speeds[0]).toFixed(1) + '</text>';
        if (+speeds[0].toFixed(1)) art += '<path class="ink' + faded + '" d="' + (speeds[0] < 0 ? 'M100 118l5-8h-10z' : 'M100 92l5 8h-10z') + '"/>';
      }
      // Without a stern reading the one sideways speed belongs to no end of the ship, so it is drawn amidships.
      for (const [v, y] of [[speeds[1], log?.stern ? 74 : 86], [speeds[2], 140]]) {
        if (v == null) continue;
        const to = v < 0 ? -1 : 1;
        if (+v.toFixed(1)) art += arrow(100 + 19 * to, y, 100 + (33 + Math.min(14, Math.abs(v) * 7)) * to, y, side(v) + faded);
        art += '<text class="' + (v < 0 ? 'end' : 'start') + faded + '" x="' + (100 + 21 * to) + '" y="' + (y - 7) + '">' + esc(sided(v, '')) + '</text>';
      }
      const notes = (wind.length ? line(w ? tr('conn.wind.R', { angle: String(Math.round(w.x.angle) % 360).padStart(3, '0') + '°',
        speed: w.x.speed.toFixed(1) + ' ' + tr('conn.unit.' + w.x.unit) }) + (winds.length > 1 ? ' ' + sourceLabel(w.x.port) : '') + w.age : tr('conn.row.wind') + ' —') : '')
        + (log ? line(tr('conn.gauge.' + log.basis) + (logs.length > 1 ? ' ' + sourceLabel(log.rows[0].port) : '') + (speeds.some((/** @type {any} */ v) => v != null) ? s?.age : ' —')) : '');
      return figure('ship', '<svg viewBox="14 14 172 172">' + art + '</svg>' + notes);
    }

    // ---- 舵角條：每個來源一條；左右雙舵各一條；舵令標在同一條的上緣，有幾個來源標幾個 ----
    let widest = 0;
    const { rudder: angles, order } = helm(values), rudderName = sourceNames(angles, sourceLabel), orderName = sourceNames(order, sourceLabel);
    const each = (/** @type {any[]} */ list) => [...grouped(list, x => x.port + '|' + x.talker)].sort((a, b) => byName(a[0], b[0])).map(x => x[1]), rudders = each(angles), orders = each(order);
    for (const list of [order, angles]) for (const x of list) widest = Math.max(widest, Math.abs(x.stbd ?? 0), Math.abs(x.portSide ?? 0));
    const full = SCALES.find(n => n >= widest) || 90;
    /** Which of the two angles of a report are used in a series. @param {any[]} rows */
    const blades = rows => rows.some(x => x.stbd != null && x.portSide != null) ? ['stbd', 'portSide'] : [''];
    const angle = (/** @type {any} */ x, /** @type {string} */ blade) => blade ? x[blade] : x.stbd ?? x.portSide, orderBlades = orders.map(blades);
    // An angle from a calibrated input has a sign but names no side, so it gets neither the word nor the colour of one.
    const plain = !!(angles[0] || order[0])?.signed;
    const angleText = (/** @type {any} */ x, /** @type {number} */ v) => x.signed ? signed(v, '°') : sided(v, '°');
    const end = (/** @type {number} */ way) => plain ? signed(way * full, '°', 0) : tr(way < 0 ? 'conn.portSide' : 'conn.stbdSide', { value: full + '°' });
    function rudder(/** @type {number} */ ms) {
      const bars = rudders.flatMap(rows => blades(rows).map(blade => ({ source: rows[0], blade, r: now(rows, ms) }))), given = orders.map((rows, i) => ({ o: now(rows, ms), of: orderBlades[i], source: rows[0] }));
      const scale = 88 / full, orderAt = (/** @type {any} */ x, /** @type {string[]} */ of, /** @type {string} */ blade) => of.length > 1 && blade ? x[blade] : angle(x, '');
      let body = given.map(({ o, of, source }) => '<div class="order">' + esc('▼ ' + tr('conn.row.order') + ' ' + (o ? of.map(b => { const v = angle(o.x, b); return v == null ? '—' : angleText(o.x, v); }).join(' / ') + o.age : '—')
        + (orders.length > 1 ? ' · ' + orderName(source) : '')) + '</div>').join('');
      for (const { source, blade, r } of bars.length ? bars : [{ source: null, blade: '', r: null }]) {
        const v = r ? angle(r.x, blade) : null;
        if (bars.length) body += line((blade ? tr('conn.gauge.' + blade) : tr('conn.row.rudder')) + ' ' + (v == null ? '—' : angleText(r?.x, v)) + (r?.age || '') + (rudders.length > 1 || r?.x.signed ? ' · ' + rudderName(source) : ''));
        let art = '<rect class="track" x="12" y="9" width="176" height="11"/>';
        if (v) art += '<rect class="' + (r?.x.signed ? 'plain' : side(v)) + (r?.old ? ' old' : '') + '" x="' + px(100 + Math.min(0, v * scale)) + '" y="9" width="' + px(Math.abs(v * scale)) + '" height="11"/>';
        for (let n = 10; n < full; n += 10) art += '<path class="ring" d="M' + px(100 - n * scale) + ' 16v4M' + px(100 + n * scale) + ' 16v4"/>';
        art += '<path class="zero" d="M100 6v17"/>';
        for (const { o, of } of given) { const mark = o && orderAt(o.x, of, blade); if (mark != null) art += '<path class="ink' + (o?.old ? ' old' : '') + '" d="M' + px(100 + mark * scale) + ' 9l5-8h-10z"/>'; }
        body += '<svg viewBox="0 0 200 24">' + art + '</svg>';
      }
      return figure('rudder', body + '<svg viewBox="0 0 200 13"><text class="start" x="2" y="11">' + esc(end(-1)) + '</text><text class="mid" x="100" y="11">0</text><text class="end" x="198" y="11">'
        + esc(end(1)) + '</text></svg>');
    }

    // ---- 俥鐘階梯：每個來源、每部主機各一座；填滿的一格是回應，右側三角是指令 ----
    const telegraphs = [...grouped(values.telegraph, telegraphKey(values.telegraph))].map(([id, rows]) => ({ id, port: rows[0].port, engine: rows[0].engine, place: rows[0].place || '',
      orders: rows.filter(x => x.order === 'O'), answers: rows.filter(x => x.order === 'A'), lever: rows.some(x => STEPS.includes(x.lever)) }))
      .filter(x => x.lever).sort((a, b) => byName(a.port, b.port) || a.engine - b.engine || byName(a.place, b.place));
    function telegraph(/** @type {typeof telegraphs[number]} */ t, /** @type {number} */ ms) {
      const o = now(t.orders, ms, HOLD), a = now(t.answers, ms, HOLD), row = 15;
      const strip = (/** @type {string} */ kind, /** @type {number} */ from, /** @type {string} */ key) => '<rect class="' + kind + '" x="1" y="' + (from * row + 1) + '" width="18" height="' + 5 * row + '"/><text class="mid" transform="translate(14 '
        + ((from + 2.5) * row + 1) + ')rotate(-90)">' + esc(tr(key)) + '</text>';
      let art = strip('ahead', 0, 'conn.gauge.ahead') + strip('astern', 6, 'conn.gauge.astern');
      STEPS.forEach((code, i) => {
        const at = i * row + 1, on = a?.x.lever === code, zone = i < 5 ? 'ahead' : i > 5 ? 'astern' : 'stop';
        art += '<rect class="' + zone + (on ? a?.old ? ' on old' : ' on' : '') + '" x="' + (i === 5 ? 1 : 19) + '" y="' + at + '" width="' + (i === 5 ? 153 : 135) + '" height="' + row + '"/><text class="mid' + (on ? a?.old ? ' now' : ' lit' : '')
          + '" x="' + (i === 5 ? 77.5 : 86.5) + '" y="' + (at + 11.5) + '">' + esc(tr('conn.step.c' + code)) + '</text>';
        if (o?.x.lever === code) art += '<path class="ink' + (o.old ? ' old' : '') + '" d="M157 ' + (at + 7.5) + 'l11-6v12z"/>';
      });
      return figure('telegraph', line(rowLabel('telegraph' + t.id)) + '<svg viewBox="0 0 170 ' + (11 * row + 2) + '">' + art + '</svg>'
        + '<div class="keys">' + (t.orders.length ? '<span>' + esc('◀ ' + tr('conn.gauge.order') + (o ? o.age : ' —')) + '</span>' : '')
        + (t.answers.length ? '<span>' + esc('■ ' + tr('conn.gauge.answer') + (a ? a.age : ' —')) + '</span>' : '') + '</div>');
    }

    // At one moment; '' for a recording with none of these values. The rudder is on its own because a narrow panel puts it above the text rows.
    return {
      /** Ship and telegraphs. @param {number} ms */
      main: ms => (wind.length || logs.length ? ship(ms) : '') + telegraphs.map(t => telegraph(t, ms)).join(''),
      /** Rudder bars. @param {number} ms */
      rudder: ms => rudders.length || order.length ? rudder(ms) : ''
    };
  }

  const api = { create, STEPS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRGauges = api;
})(typeof self !== 'undefined' ? self : this);
