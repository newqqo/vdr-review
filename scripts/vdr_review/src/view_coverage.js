// @ts-check
// 各來源錄到的時段：聲音、儀器數值、AIS 與畫面各一列，沒有資料的地方留白，點缺口跳到那裡。只供核聽時查看，不匯出。
// What was recorded when: one row for each sound channel, kind of value, AIS and screen. Empty where nothing arrived; a click on a gap
// goes there. A silence is a gap only when it is long for that source, so a slow instrument does not look broken. Nothing here is exported.
(function (/** @type {any} */ root) {
  'use strict';
  const { wholeSecond } = typeof module !== 'undefined' && module.exports ? require('./view_util.js') : root.VDRViewUtil;
  /** Reports up to 10 s apart, or three times the usual interval of the source, are without a gap between them. */
  const LEAST = 10000, TIMES = 3;
  /** Sentences received within a second, such as DPT with DBT or both wind reports, are one report. */
  const MOMENT = 1000;
  /** So many gaps of a row can be clicked, the longest ones; the others are only drawn. */
  const BUTTONS = 40;

  /**
   * @typedef {[number, number]} Span ms from the start of the window
   * @typedef {{ key: string, label: () => string, gaps: Span[] }} Row
   */

  /**
   * Where a source is silent for longer than usual, in ms from `from`; null when it sent nothing at all.
   * Reports outside the window tell whether the silence at its edges, or all through it, is a usual one.
   * @param {ArrayLike<number>} reports UTC ms, in any order @param {number} from @param {number} to @returns {Span[] | null}
   */
  const silences = (reports, from, to) => silent(Float64Array.from(reports).sort(), from, to);
  /** The same of reports in order. @param {Float64Array} all @param {number} from @param {number} to @returns {Span[] | null} */
  function silent(all, from, to) {
    const at = (/** @type {number} */ time) => { let lo = 0, hi = all.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid] < time) lo = mid + 1; else hi = mid; } return lo; }, first = at(from), stop = at(to);
    if (!all.length) return null;
    const moments = (/** @type {Float64Array} */ times) => { const out = /** @type {number[]} */ ([]); for (const t of times) if (!out.length || t - out[out.length - 1] >= MOMENT) out.push(t); return out; };
    const inside = all.subarray(first, stop), here = moments(inside), known = here.length > 1 ? here : moments(all), steps = Float64Array.from({ length: known.length - 1 }, (_, i) => known[i + 1] - known[i]).sort();
    const usual = Math.max(LEAST, steps.length ? TIMES * steps[(steps.length - 1) >> 1] : 0), out = /** @type {Span[]} */ ([]);
    if (!inside.length) return (stop < all.length ? all[stop] : to) - (first ? all[first - 1] : from) > usual ? [[0, to - from]] : [];
    const last = inside[inside.length - 1];
    if (inside[0] - (first ? all[first - 1] : from) > usual) out.push([0, inside[0] - from]);
    for (let i = 1; i < inside.length; i++) if (inside[i] - inside[i - 1] > usual) out.push([inside[i - 1] - from, inside[i] - from]);
    if ((stop < all.length ? all[stop] : to) - last > usual) out.push([last - from, to - from]);
    return out.filter(([a, b]) => b > a);
  }

  /** The recorded share: 100% only without any gap. @param {Span[]} gaps @param {number} length of the window, ms */
  function share(gaps, length) {
    if (!gaps.length || !(length > 0)) return '100%';
    const part = Math.max(0, 1 - gaps.reduce((sum, [a, b]) => sum + b - a, 0) / length);
    return (Math.floor(part * 1000) / 10).toFixed(1) + '%';
  }

  /**
   * The rows for everything but the sound: only what was read of this recording, an hour around the window included. A source that was
   * silent for the whole window keeps its row.
   * @param {any} nav VDR.navSeries @param {any} values S.conning.values @param {any} ais VDR.decodeAis
   * @param {number} from UTC ms @param {number} to @returns {{ key: string, gaps: Span[] }[]}
   */
  const instruments = (nav, values, ais, from, to) => silentRows(received(nav, values, ais), from, to);
  /** @param {[string, Float64Array][]} sources @param {number} from @param {number} to @returns {{ key: string, gaps: Span[] }[]} */
  const silentRows = (sources, from, to) => sources.flatMap(([key, reports]) => { const gaps = silent(reports, from, to); return gaps ? [{ key, gaps }] : []; });
  /** The times of what was read, for each kind of value in order. @param {any} nav @param {any} values @param {any} ais @returns {[string, Float64Array][]} */
  function received(nav, values, ais) {
    const V = values || {}, times = (/** @type {any[] | undefined} */ rows) => (rows || []).map(x => x.t);
    const fixes = times(nav?.fixes?.length ? nav.fixes : ais?.ownFixes), points = nav?.points || {};
    // The own ship's reports count too: a receiver far from other ships is not a gap.
    const heard = [...times(ais?.ownFixes), ...Object.values(ais?.positions || {}).flat().map(p => p[0]), ...Object.values(ais?.stations || {}).flatMap(kind => Object.values(kind)).flatMap(s => s.track).map(p => p[0])];
    const sources = /** @type {[string, ArrayLike<number>][]} */ ([['position', fixes], ['sog', points.sog?.t || []], ['heading', points.hdg?.t || []], ['stw', points.stw?.t || []],
      ['rudder', times(V.rudder)], ['rpm', times((V.rpm || []).filter((/** @type {any} */ x) => x.rpm != null))], ['rot', times(V.rot)], ['depth', times(V.depth)], ['wind', times(V.wind)], ['ais', heard]]);
    return sources.map(([key, reports]) => [key, Float64Array.from(reports).sort()]);
  }

  const LABEL = /** @type {Record<string, string>} */ ({ position: 'now.position', sog: 'cover.sog', heading: 'cover.heading', stw: 'cover.stw', rudder: 'conn.row.rudder', rpm: 'conn.row.rpmX',
    rot: 'conn.row.rot', depth: 'conn.row.depth', wind: 'conn.row.wind', ais: 'cover.ais' });

  /** The chart in the Streams tool. Returns render(), to call when the sound turns out to have other gaps. @param {any} deps */
  function create(deps) {
    const { $, tr, esc, html, fmtClock, fmtDur, chLabel, screenLabel, S, CHS, DUR, timeAt, reviewStart, tz, au, nav, ais, radarUnits, seekTicks } = deps, end = DUR * 1000;
    // Instruments and pictures keep the recorder's time: a correction of the sound's clock moves them along the bar.
    // Of a day among many ships that takes most of a second: it is done when the tool is open, and of the times in order nothing has to be done again.
    let fixed = /** @type {Row[]} */ ([]), since = NaN, times = /** @type {[string, Float64Array][] | null} */ (null), due = false;
    const recorded = () => {
      const from = reviewStart();
      if (from !== since) fixed = [...silentRows(times ||= received(nav, S.conning?.values, ais), since = from, from + end).map(r => ({ ...r, label: () => tr(LABEL[r.key]) })),
        // A picture that only says "no input" is no picture.
        ...radarUnits.flatMap((/** @type {any} */ u) => {
          const frames = u.frames.filter((/** @type {any} */ f) => !f.placeholder), gaps = silences(frames.map((/** @type {any} */ f) => f.recv), from, from + end);
          return gaps ? [{ key: 'screen', gaps, label: () => screenLabel(frames[0]) }] : [];
        })];
      return fixed;
    };
    const at = (/** @type {number} */ ms) => fmtClock(wholeSecond(timeAt(ms / 1000))).slice(0, 8), left = (/** @type {number} */ ms) => (100 * ms / end).toFixed(3) + '%';

    /** @param {Row} row */
    function rowHTML({ label, gaps }) {
      // A short gap in a long recording would be thinner than a pixel: at least 1.5 thousandths of the width.
      const name = esc(label()), x = (/** @type {number} */ ms) => (1000 * ms / end).toFixed(2);
      const buttons = [...gaps].sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, BUTTONS).sort((a, b) => a[0] - b[0]).map(([a, b]) => {
        const text = esc(tr('cover.gap', { from: at(a), to: at(b), length: fmtDur((b - a) / 1000) }));
        return '<button type="button" data-t="' + a / 1000 + '" style="left:' + left(a) + ';width:' + left(b - a) + '" title="' + text + '" aria-label="' + name + ' ' + text + '"></button>';
      }).join('');
      return '<div class="cov-row"><span class="cov-name" title="' + name + '">' + name + '</span><div class="cov-bar">'
        + '<svg viewBox="0 0 1000 1" preserveAspectRatio="none" aria-hidden="true"><path d="' + gaps.map(([a, b]) => 'M' + x(a) + ' 0H' + Math.max(+x(b), +x(a) + 1.5) + 'V1H' + x(a) + 'z').join('') + '"/></svg>' + buttons
        + '</div><span class="cov-share">' + share(gaps, end) + '</span></div>';
    }
    const closed = () => $('streamDetails').open === false, render = () => { due = closed(); if (!due) draw(); }, draw = () => html('coverage', () => {
      const ticks = seekTicks(DUR, 520, timeAt(0) + tz());
      const sound = Object.keys(S.cls.audio).sort().map(ch => ({ key: 'sound', label: () => chLabel(ch, 0, false, true), gaps: (CHS[ch] ? CHS[ch].qa?.gaps || [] : [[0, DUR]]).map((/** @type {Span} */ [a, b]) => /** @type {Span} */ ([a * 1000, b * 1000])) }));
      return '<div class="cov-head"><h3>' + esc(tr('cover.title')) + '</h3><span class="cov-key"><i></i>' + esc(tr('cover.recorded')) + '<i class="none"></i>' + esc(tr('cover.missing')) + '</span></div>'
        + '<div class="cov-row cov-axis" aria-hidden="true"><span></span><div>' + ticks.times.filter((/** @type {number} */ t) => t <= DUR * .94)
          .map((/** @type {number} */ t) => '<span style="left:' + left(t * 1000) + '">' + ticks.label(t) + '</span>').join('') + '</div></div>'
        + [...sound, ...recorded()].map(rowHTML).join('');
    });
    $('streamDetails').addEventListener?.('toggle', () => { if (due) render(); });
    $('coverage').onclick = (/** @type {MouseEvent} */ e) => {
      const target = /** @type {Element} */ (e.target), gap = /** @type {HTMLElement | null} */ (target.closest('[data-t]')), bar = target.closest('.cov-bar');
      if (gap) au.currentTime = +(gap.dataset.t || 0);
      else if (bar) { const r = bar.getBoundingClientRect(); au.currentTime = DUR * Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); }
    };
    // The playback position, on every row. Drawn by the style sheet from one value, so playing redraws nothing.
    let shown = '';
    const panel = $('streamDetails');
    const mark = () => { const now = left(au.currentTime * 1000); if (now !== shown && panel.open !== false) { shown = now; $('coverage').style.setProperty('--at', now); } };
    for (const event of ['timeupdate', 'seeking']) au.addEventListener(event, mark);
    panel.addEventListener?.('toggle', mark);
    render(); mark();
    return { render };
  }

  const api = { create, silences, share, instruments };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRCoverage = api;
})(typeof self !== 'undefined' ? self : this);
