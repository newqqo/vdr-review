// @ts-check
// 當下船況（播放列下方）：船位、艏向、COG／SOG、STW、舵角、操舵模式、俥鐘、轉速、作動中警報；聽寫 CSV 每句也附上同樣的值。
// Ship state at the playback position (strip under the player), and the same values for each transcript line.
const VDRShipView = (() => {
'use strict';
const node = typeof module !== 'undefined' && module.exports;
const { lastT, written, bearing, ago } = node ? require('./view_util.js') : VDRViewUtil, { navSampleAt, goesAstern, ALERT_STALE_MS } = node ? require('./vdr.js') : VDR;
// Keep the native calendar and year format. Within one UTC day,
// finish the stamp using only integral milliseconds (TimeClip).
const reportPairs = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const reportFractions = Array.from({ length: 1000 }, (_, i) => '.' + String(i).padStart(3, '0') + 'Z');
let stampDay, stampDate;
function reportStamp(ms) {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8640000000000000) return new Date(ms).toISOString();
  const whole = Math.trunc(ms);
  let time = whole % 86400000;
  if (time < 0) time += 86400000;
  if (stampDay !== whole - time) {
    stampDate = new Date(whole).toISOString().slice(0, -13);
    stampDay = whole - time;
  }
  return stampDate + reportPairs[Math.floor(time / 3600000)] + ':' + reportPairs[Math.floor(time / 60000) % 60] +
    ':' + reportPairs[Math.floor(time / 1000) % 60] + reportFractions[time % 1000];
}
/**
 * The report behind a value: its source, the time it was received and its age.
 * @param {any} report one, several, or an order with its answer @param {number} ms the moment it is shown at
 * @param {Pick<VDRViewContext, 'tr' | 'sourceLabel'>} names @returns {string}
 */
function reportInfo(report, ms, names, missing = '—') {
  const { tr, sourceLabel } = names;
  if (!report) return '';
  if (Array.isArray(report)) return report.map(r => reportInfo(r, ms, names)).join('; ');
  if ('answer' in report && !('t' in report)) return tr('conn.orderAnswer', {
    order: reportInfo(report.order, ms, names) || missing, answer: reportInfo(report.answer, ms, names) || missing
  });
  const port = report.port != null ? sourceLabel(report.port) : '', tag = report.tag || report.talker;
  const source = port && tag ? port + ' ' + tag : port || tag;
  const details = reportStamp(report.t) + ' · ' + ((ms - report.t) / 1000).toFixed(3) + ' s';
  return source ? source + ' · ' + details : details;
}
/**
 * What the strip and the transcript CSV say at a moment. Needs no page.
 * @param {Pick<VDRViewContext, 'tr' | 'sourceLabel' | 'queryMs'> & { nav: any, ownReports: any[], ownAge: number, alerts: any[], conningRows: any[], conningValue: (row: any, ms: number, words?: any) => any, scope?: number[] }} deps
 *   scope: from when to when the sentences were read; a case also has lines of other times
 */
function stateOf({ tr, sourceLabel, queryMs, nav, ownReports, ownAge, alerts: alertSteps, conningRows, conningValue, scope }) {
  // ---- 當下船況（播放列下方）：船位、艏向、COG／SOG、STW、舵角、操舵模式、俥鐘、轉速、作動中警報 ----
  // 僅使用當時已收到的儀器記錄，地圖內插不帶入船況或核聽表。
  // 作動中警報：依各設備最後一次送出的 ALR／ALF／ALA／FIR 狀態推算。
  const hasStw = nav.series.some((o) => o.stw != null), shipConning = conningRows.filter((row) => /^(rudder|steer|telegraph|rpm)/.test(row.key));
  const dm = (v, pos, neg, width) => { let a = Math.abs(v), d = Math.floor(a), m = Math.round((a - d) * 60000) / 1000; if (m >= 60) { d++; m = 0; }
    return String(d).padStart(width, '0') + '°' + m.toFixed(3).padStart(6, '0') + '′' + (v < 0 ? neg : pos); };
  /** @param {number} t @param {boolean} [labels] @param {typeof ago} [words] for the age of a value; without them it is written as in the exports */
  function shipItems(t, labels = true, words = undefined) {
    const ms = queryMs(t), unread = !!scope && (ms < scope[0] || ms > scope[1]);
    const point = ownReports[lastT(ownReports, ms)];
    const lost = point?.lost <= ms, p = point && ms - point.t <= ownAge && !lost ? point : null, fix = lost ? 'none' : p?.fix;
    const place = p ? dm(p.lat, 'N', 'S', 2) + ' ' + dm(p.lon, 'E', 'W', 3) : '—';
    const items = [['pos', labels && tr('now.position'), fix ? tr('conn.at', { value: place, place: tr('fix.' + fix) }) : place, p]];
    for (const k of ['hdg', 'cog', 'sog', ...(hasStw ? ['stw'] : [])]) {
      const r = navSampleAt(nav, k, ms);
      items.push([k, labels && k.toUpperCase(), r ? k === 'hdg' || k === 'cog' ? bearing(r.value) + '°' : written(r.value) + ' kn' : '—', r]);
    }
    for (const row of shipConning) {
      const x = unread ? null : conningValue(row, ms, words);
      const aged = (value) => [value, x.age].filter(Boolean).join(' ');
      const shown = x ? aged(x.shown ?? x.text) : row.key.startsWith('telegraph') ? tr('conn.noRecord') : null;
      items.push([row.key, labels && row.label(), x ? aged(x.text) : '—', x?.report, shown, x?.together]);
    }
    // Said on the strip only: the exports keep the bare value.
    for (const x of items) if (x[0] === 'sog' && goesAstern(nav, ms)) x[4] = tr('now.astern', { value: x[2] });
    if (alertSteps.length && unread) items.push(['alerts', labels && tr('now.alerts'), '—', null]);
    else if (alertSteps.length) {
      const i = lastT(alertSteps, ms), a = i >= 0 ? alertSteps[i] : { n: 0, stale: 0 };
      items.push(['alerts', labels && tr('now.alerts'), String(a.n) + (a.stale ? tr('now.alertsStale', { count: a.stale, minutes: ALERT_STALE_MS / 60000 }) : ''),
        null, String(a.n) + (a.stale ? tr('now.alertsStaleShort', { count: a.stale }) : '')]);
    }
    return items;
  }
  const names = { tr, sourceLabel }, info = (/** @type {any} */ report, /** @type {number} */ t, missing = '—') => reportInfo(report, queryMs(t), names, missing);
  // 聽寫 CSV 每句附上句子開始時的船況（同播放列下方那一列）：欄名與各句的值。
  /** The columns of the transcript CSV: their names, and the values where a line starts. @param {number} T0 @param {() => number} ofs */
  function columns(T0, ofs) {
    const shipState = {
      headers: () => {
        const items = shipItems(T0);
        return [...items.map(x => tr('now.csvHeader', { label: x[1] })),
          ...items.filter(x => x[0] !== 'alerts').map(x => tr('now.csvSource', { label: x[1] }))];
      },
      at: start => shipState.atOffset(start, ofs()),
      atOffset: (start, offset) => {
        const t = T0 + start + offset, items = shipItems(t, false);
        const values = items.map(x => x[2]);
        for (const x of items) if (x[0] !== 'alerts') values.push(info(x[3], t) || '—');
        return values;
      }
    };
    return shipState;
  }
  return { items: shipItems, info, columns, conning: shipConning };
}
/**
 * Builds the ship-state strip; shipState gives the CSV columns of the transcript export.
 * @param {VDRViewContext & { nav: any, ownReports: any[], ownAge: number, conningRows: any[], conningValue: (row: any, ms: number, words?: any) => any, showTelegraph: (key: string) => void, showAlerts: () => void }} deps
 */
function create(deps) {
  const { $, tr, esc, S, T0, ofs, reveal, reviewStart, reviewEnd, showAlerts } = deps;
  const { items: shipItems, info: reportInfo, columns, conning: shipConning } = stateOf({ ...deps, alerts: S.conning?.alerts || [], scope: S.streams?.scope }), shipState = columns(T0, ofs);
  let shipLast = '', widest = '';
  const height = VDRViewUtil.steadyHeight($('shipNow'));
  window.addEventListener('resize', () => { height.reset(); reserve(); });
  // Read after the browser has laid out the page. Reading it at every change of a value would make the browser lay out the page there and then.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (widest) height.grow(); else reserve(); }).observe($('shipNow'));
  /** In the strip a word goes with the abbreviations; the exports keep these alone. */
  const NAMES = /^(?:hdg|cog|sog|stw)$/;
  const strip = t => shipItems(t, true, ago).map(([key, label, value, report, shown]) => {
    const content = '<span class="k">' + esc(NAMES.test(key) ? tr('now.' + key) : label) + '</span> <b>' + esc(shown || value) + '</b>';
    if (key === 'alerts') return '<button type="button" class="sn alerts' + (!value.startsWith('0') ? ' on' : '') + '" title="' + esc(tr('now.alertsHint', { minutes: ALERT_STALE_MS / 60000 })) + '">' + content + '</button>';
    if (key.startsWith('telegraph')) {
      const source = reportInfo(report, t, tr('conn.noRecord'));
      const title = [tr('now.telegraphHint'), shown || value, source].filter(Boolean).join('\n');
      // In a one-line strip the same button leads with just the label. The full reading
      // stays in the scrollable part, with no second tab stop or repeated announcement.
      return '<button type="button" class="sn telegraph" aria-controls="conningDetails" data-k="' + esc(key) + '" title="' + esc(title) + '">' + content + '</button>'
        + '<span class="sn telegraph-reading" aria-hidden="true" title="' + esc(source) + '">' + content + '</span>';
    }
    return '<span class="sn" data-k="' + esc(key) + '" title="' + esc(reportInfo(report, t)) + '">' + content + '</span>';
  }).join('');

  function shipTick(t) {
    const h = strip(t), first = !shipLast;
    if (h === shipLast) return;
    shipLast = h; VDRViewUtil.patch($('shipNow'), h);
    if (first) { widest = ''; reserve(); }
  }
  // The strip gets the height of the moment with the longest values, so that playing does not move what lies below it.
  function reserve() {
    if (!shipLast || !$('shipNow').offsetHeight) return;
    if (!widest) {
      const from = reviewStart() / 1000, to = reviewEnd() / 1000, step = Math.max(1, (to - from) / 300);
      let most = 0;
      for (let t = from; t <= to; t += step) {
        const length = shipItems(t, true, ago).reduce((sum, [, , value, , shown]) => sum + (shown || value).length, 0);
        if (length > most) { most = length; widest = strip(t); }
      }
    }
    VDRViewUtil.patch($('shipNow'), widest); height.grow();
    VDRViewUtil.patch($('shipNow'), shipLast);
  }
  // A tooltip stays as it is while it is read (patch, view_util.js): once the mouse has left the value it is brought up to date.
  $('shipNow').onmouseout = () => { if (shipLast) VDRViewUtil.patch($('shipNow'), shipLast); };
  $('shipNow').onpointerdown = e => { if (e.button === 0 && e.target.closest('.telegraph') && document.activeElement?.matches('#edcompose, #edlist .tx')) e.preventDefault(); };
  $('shipNow').onclick = (e) => {
    const bell = e.target.closest('.telegraph');
    if (bell) { deps.showTelegraph(bell.dataset.k); return; }
    if (!e.target.closest('.alerts')) return;
    reveal('eventDetails'); showAlerts();
  };
  // For the table copied from the event list: heading, course, speed, rudder and telegraph (the rpm where there is no telegraph).
  const engine = shipConning.some(row => row.key.startsWith('telegraph')) ? /^telegraph/ : /^rpm/;
  /** @param {number} ms corrected UTC ms @returns {{ label: string, value: string }[]} the same items for every moment */
  const briefAt = ms => shipItems(ms / 1000).filter(([key]) => /^(hdg|cog|sog|rudder)$/.test(key) || engine.test(key))
    // The copied table uses the original values, shortened only for matching telegraph orders and answers.
    .map(([, label, value, , , together]) => ({ label, value: together || value }));
  // After a language change.
  const refreshLanguage = (t) => { shipLast = ''; height.reset(); shipTick(t); height.grow(); };
  return { tick: shipTick, refreshLanguage, shipState, items: shipItems, briefAt };
}
return { create, stateOf, reportInfo, reportStamp };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = VDRShipView;
