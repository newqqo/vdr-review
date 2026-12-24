// @ts-check
// 進度條與下方的總覽：時鐘刻度、已打的句子、缺段，以及事件與輸入變化的記號。點記號到那件事，點其他地方到那個時間。可在 Node 載入。
// The seek bar and the overview under it: ticks of the clock, the lines typed, missing sound, and the marks of events and of changes of the
// inputs. A click on a mark goes to that event, elsewhere to that time. Loads in Node.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  const { wholeSecond } = inNode ? require('./view_util.js') : root.VDRViewUtil;
  const Heard = inNode ? require('./heard.js') : root.VDRHeard;

  /** Pixels at both ends that the thumb of the seek bar takes. */
  const INSET = 8;
  const CUE_COLORS = /** @type {Record<string, string>} */ ({ '': '#2f9e44', new: '#7b8a87', unclear: '#f08c00' });
  /** A click this near to a mark means the mark; the tooltip names so many of them. */
  const HIT_PX = 5, TIP_ROWS = 4;

  /**
   * Ticks for a bar: the shortest interval whose labels (about 70 px) still fit, on whole hours and minutes of the local clock.
   * With an interval of more than three hours midnight shows the date.
   * @param {number} duration seconds @param {number} width pixels @param {number} localStart local time of its start in seconds
   */
  function ticks(duration, width, localStart) {
    const steps = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400], least = 70 * duration / (width - 2 * INSET), day = 86400;
    const step = steps.find(s => s >= least) || Math.ceil(least / day) * day, times = /** @type {number[]} */ ([]);
    for (let t = Math.ceil(localStart / step) * step - localStart; t <= duration; t += step) times.push(t);
    const label = (/** @type {number} */ t) => {
      const iso = new Date(Math.round((localStart + t) * 1000)).toISOString(), clock = iso.slice(11, 16);
      return step > 10800 && clock === '00:00' ? iso.slice(5, 10) : clock;
    };
    return { step, times, label };
  }

  /**
   * @param {VDRViewContext & { au: any, sel: any, play: () => void, moved: () => void }} deps au: the player; sel: the choice of the channel;
   * play: plays, and says why it cannot; moved: shows the new place of the player at once
   */
  function create(deps) {
    const { $, tr, fmtClock, S, CHS, DUR, timeAt, placeOf, tz, seekReport, editor, au, sel, play, moved } = deps;
    const bar = $('seek'), node = $('seekmap');
    /** Pixels from the left of a bar `width` pixels wide. @param {number} place seconds @param {number} width */
    const across = (place, width) => INSET + Math.max(0, Math.min(1, place / DUR)) * (width - 2 * INSET);
    /** The place in the recording under the pointer. @param {any} e @param {any} on */
    const under = (e, on) => { const r = on.getBoundingClientRect(); return Math.max(0, Math.min(DUR, (e.clientX - r.left - INSET) / Math.max(1, r.width - 2 * INSET) * DUR)); };
    const clock = (/** @type {number} */ utc) => fmtClock(wholeSecond(utc)).slice(0, 8);

    bar.max = DUR;
    // The end stops the playing when the bar is let go there, not when it is only dragged over it.
    let playedBefore = /** @type {boolean | null} */ (null);
    bar.addEventListener('pointerdown', () => { playedBefore = null; });
    bar.oninput = (/** @type {any} */ e) => { playedBefore ??= !au.paused; au.currentTime = +e.target.value; moved(); };
    bar.onchange = () => { if (playedBefore && au.paused && au.currentTime < DUR) play(); playedBefore = null; };
    // Keyboard steps on the seek bar: arrows 1 s, Page Up / Page Down 1 min, Home / End the ends. Dragging keeps 0.1 s.
    bar.addEventListener('keydown', (/** @type {any} */ e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const step = /** @type {Record<string, number>} */ ({ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -60, PageUp: 60 })[e.key];
      const t = step != null ? (au.currentTime || 0) + step : e.key === 'Home' ? 0 : e.key === 'End' ? DUR : null;
      if (t == null) return;
      e.preventDefault();
      au.currentTime = Math.min(DUR, Math.max(0, t)); moved();
    });
    bar.addEventListener('mousemove', (/** @type {any} */ e) => { bar.title = clock(timeAt(under(e, bar))); });

    // The overview has no playhead or audio bins: most refreshes of the sound and changes of a text leave all its marks alone.
    // Lines change in place while they are edited, so what was drawn is compared by value, in drawing order.
    let drawn = /** @type {any} */ (null);
    node.addEventListener('contextlost', () => { drawn = null; });
    /** @param {number} w @param {number} h @param {number} dpr @param {any[]} gaps @param {any[]} cues @param {number[]} digital @param {number[]} events @param {string[]} groups */
    function unchanged(w, h, dpr, gaps, cues, digital, events, groups) {
      const last = drawn;
      if (!last || w !== last.w || h !== last.h || dpr !== last.dpr || tz() !== last.zone || timeAt(0) !== last.start ||
          gaps.length !== last.gaps || cues.length !== last.cues || digital.length !== last.digital || events.length !== last.events) return false;
      const v = last.values;
      let i = 0;
      for (const gap of gaps) if (gap[0] !== v[i++] || gap[1] !== v[i++]) return false;
      for (const c of cues) if (c.start !== v[i++] || c.end !== v[i++] || Heard.mark(c) !== v[i++]) return false;
      for (const ms of digital) if (ms !== v[i++]) return false;
      for (let k = 0; k < events.length; k++) if (events[k] !== v[i++] || groups[k] !== v[i++]) return false;
      return true;
    }
    function draw() {
      const w = node.clientWidth, h = node.clientHeight, dpr = window.devicePixelRatio || 1;
      if (!w || !h) return;
      const gaps = CHS[sel.value]?.qa.gaps || [], cues = editor()?.listed() || [];
      const digital = S.digitalMarks || [], events = /** @type {number[]} */ (S.eventMarks || []), groups = S.eventMarkGroups || [];
      const width = Math.round(w * dpr), height = Math.round(h * dpr);
      if (node.width === width && node.height === height && unchanged(w, h, dpr, gaps, cues, digital, events, groups)) return;
      if (node.width !== width) node.width = width;
      if (node.height !== height) node.height = height;
      drawn = null;
      const values = /** @type {any[]} */ ([]);
      const g = node.getContext('2d'), X = (/** @type {number} */ t) => across(t, w);
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      g.fillStyle = '#e9edec';
      for (const [a, b] of gaps) {
        values.push(a, b);
        g.fillRect(X(a), 0, Math.max(1, X(b) - X(a)), h);
      }
      if (gaps.length) {
        // Hatching marks missing audio without relying on colour.
        g.save(); g.beginPath();
        for (const [a, b] of gaps) g.rect(X(a), 0, Math.max(1, X(b) - X(a)), h);
        g.clip(); g.beginPath(); g.strokeStyle = '#a3b0ad'; g.lineWidth = 1;
        for (let x = -h; x < w; x += 5) { g.moveTo(x, h); g.lineTo(x + h, 0); }
        g.stroke(); g.restore();
      }
      g.strokeStyle = '#b8c4c1'; g.fillStyle = '#6b7c78'; g.font = '10px ui-monospace,Consolas,monospace'; g.textBaseline = 'bottom';
      const scale = ticks(DUR, w, timeAt(0) + tz());
      for (const t of scale.times) {
        const x = Math.round(X(t)) + 0.5, label = scale.label(t);
        g.beginPath(); g.moveTo(x, 7); g.lineTo(x, 13); g.stroke(); if (x + 2 + g.measureText(label).width <= w) g.fillText(label, x + 2, h);
      }
      for (const c of cues) {
        const mark = Heard.mark(c);
        values.push(c.start, c.end, mark);
        if (c.end < 0 || c.start >= DUR) continue;
        // Lines are solid, those not listened to yet hollow, unclear ones half-filled.
        const x = X(c.start), cw = Math.max(3, X(c.end) - X(c.start)), colour = CUE_COLORS[mark];
        g.fillStyle = g.strokeStyle = colour; g.lineWidth = 1;
        if (!mark) { g.fillRect(x, 0, cw, 6); continue; }
        g.strokeRect(x + 0.5, 0.5, cw - 1, 5);
        if (mark === 'unclear') g.fillRect(x, 3, cw, 3);
      }
      g.fillStyle = '#d9480f'; // changes of the inputs
      for (const ms of digital) {
        values.push(ms);
        g.fillRect(Math.round(X(placeOf(ms / 1000))) - 1, 6, 2, 6);
      }
      // Telegraph and steering mode are violet triangles, alarms and other events red diamonds: other shapes as well as other colours.
      events.forEach((ms, k) => {
        values.push(ms, groups[k]);
        const x = Math.round(X(placeOf(ms / 1000)));
        g.beginPath();
        if (groups[k] === 'conn') { g.fillStyle = '#7048e8'; g.moveTo(x - 3, 6); g.lineTo(x + 3, 6); g.lineTo(x, 11); }
        else { g.fillStyle = '#c92a2a'; g.moveTo(x, 5.5); g.lineTo(x + 3.5, 9); g.lineTo(x, 12.5); g.lineTo(x - 3.5, 9); }
        g.closePath(); g.fill();
      });
      if (!g.isContextLost?.()) drawn = { w, h, dpr, zone: tz(), start: timeAt(0), values,
        gaps: gaps.length, cues: cues.length, digital: digital.length, events: events.length };
    }

    /** The marks within a few pixels of x, in order of time: events, and changes of the inputs. @param {number} x @param {number} width */
    function marksAt(x, width) {
      const marks = [...(S.eventMarks || []).map((/** @type {number} */ ms, /** @type {number} */ k) => ({ ms, name: () => S.eventMarkText?.(k) })),
        ...(S.digitalMarks || []).map((/** @type {number} */ ms, /** @type {number} */ k) => ({ ms, name: () => S.digitalMarkText?.(k) }))];
      return marks.map(m => { const t = placeOf(m.ms / 1000); return { ...m, t, off: Math.abs(across(t, width) - x) }; })
        .filter(m => m.t >= 0 && m.t <= DUR && m.off <= HIT_PX).sort((a, b) => a.ms - b.ms);
    }
    // A click on a mark goes to the event itself: one pixel of a long recording is several seconds.
    node.onclick = (/** @type {any} */ e) => {
      const r = node.getBoundingClientRect(), near = marksAt(e.clientX - r.left, r.width).sort((a, b) => a.off - b.off)[0];
      if (near) seekReport(near.ms); else au.currentTime = under(e, node);
      moved();
    };
    // Over a mark the tooltip names the event(s) there; elsewhere it gives the time only.
    node.addEventListener('mousemove', (/** @type {any} */ e) => {
      const r = node.getBoundingClientRect(), hits = marksAt(e.clientX - r.left, r.width);
      node.title = !hits.length ? clock(timeAt(under(e, node))) + ' · ' + VDRI18n.t('ui.seekOverview')
        : hits.slice(0, TIP_ROWS).map(m => clock(m.ms / 1000) + '  ' + (m.name() || '')).join('\n')
          + (hits.length > TIP_ROWS ? '\n' + tr('seekMore', { count: hits.length - TIP_ROWS }) : '');
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw()).observe(node);
    return { draw };
  }

  const api = { ticks, create };
  if (inNode) module.exports = api;
  else root.VDRSeek = api;
})(typeof self !== 'undefined' ? self : this);
