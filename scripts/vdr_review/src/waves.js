// @ts-check
// 波形：播放位置前後 30 秒的句子條、各聲道在同一頁時間上的波形、有聲段的按鈕。點了、拖了之後句子與播放怎麼變，由 editor.js 決定。可在 Node 載入。
// The waveforms: the strip of lines 30 s around the playhead, the waveform of every channel over one shared page of time, and the
// buttons of the parts with sound. What a click or a drag does to a line or to the player is up to editor.js. Loads in Node.
(function (/** @type {any} */ root) {
'use strict';
const tr = (/** @type {string} */ key, params = {}) => VDRI18n.t('editor.' + key, params);
/** @typedef {[number, number]} Range start and end in seconds */
/** @typedef {{ id: number, start: number, end: number, text?: string, spk?: string }} Line */
/** The picture under the lines and the cursor, kept while nothing in it changes. @typedef {{ key: string, g: any, env: Uint8Array, known: Uint8Array | null }} Base */
/** @typedef {{ ch: string, row: any, label: any, canvas: any, g: any, base?: Base | null }} Track */

/** The page to show around a moment: a fifth of it lies before. @param {number} time @param {number} span @param {number} duration @returns {Range} */
function waveWindow(time, span, duration) {
  const end = Number.isFinite(duration) && duration > 0 ? duration : Infinity, size = Number.isFinite(span) && span > 0 ? span : 60;
  const t = Math.min(end, Math.max(0, Number.isFinite(time) ? time : 0)), b = Math.min(end, Math.max(0, t - size * 0.2) + size);
  return [Math.max(0, b - size), b];
}
/** The time at a place on a waveform. @param {Range | null} range @param {number} clientX @param {number} left @param {number} width @param {number} duration */
function waveTimeAt(range, clientX, left, width, duration) {
  if (!range || range.length !== 2 || !Number.isFinite(width) || width <= 0) return null;
  const value = range[0] + Math.max(0, Math.min(1, (clientX - left) / width)) * (range[1] - range[0]);
  return Math.min(Number.isFinite(duration) ? duration : Infinity, Math.max(0, value));
}
/** The parts with sound on a page, `limit` of them at most; `total` counts them all. @param {any} segments @param {number} start @param {number} end */
function activityWindow(segments, start, end, limit = 40) {
  const shown = /** @type {{ start: number, end: number, visibleStart: number, visibleEnd: number }[]} */ ([]);
  const cap = Number.isInteger(limit) && limit > 0 ? Math.min(200, limit) : 40;
  let total = 0;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return { segments: shown, total, omitted: 0 };
  for (const pair of Array.isArray(segments) ? segments : []) {
    if (!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]) || pair[1] <= pair[0] || pair[1] <= start || pair[0] >= end) continue;
    total++;
    if (shown.length < cap) shown.push({ start: pair[0], end: pair[1], visibleStart: Math.max(start, pair[0]), visibleEnd: Math.min(end, pair[1]) });
  }
  return { segments: shown, total, omitted: total - shown.length };
}

/** Hatching: no sound was recorded here. @param {any} g @param {number} x0 @param {number} x1 @param {number} H */
function hatch(g, x0, x1, H) {
  if (x1 <= x0) return;
  g.save(); g.beginPath(); g.rect(x0, 0, x1 - x0, H); g.clip();
  g.fillStyle = 'rgba(120,120,120,.12)'; g.fillRect(x0, 0, x1 - x0, H);
  g.strokeStyle = 'rgba(120,120,120,.45)'; g.lineWidth = 2;
  // A long gap can reach millions of pixels past the picture. Only the lines in it are drawn, at the places they would have
  // had, with a margin for the width of the outermost ones: whole steps are skipped in one addition, which is exact while x
  // is negative, one step is kept to spare.
  const right = (g.canvas?.width ?? Infinity) + 4;
  let first = x0 - H;
  if (first < -H - 28 && first >= -Number.MAX_SAFE_INTEGER) first += 12 * (Math.floor((-H - 4 - first) / 12) - 1);
  for (let x = first; x < x1 && x <= right; x += 12) {
    if (x + H < -4) continue;
    g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.stroke();
  }
  g.restore();
}
/** Grey: this sound has not been read yet. @param {any} g @param {Uint8Array | null} known @param {number} rate @param {number} a @param {number} b @param {number} W @param {number} H @param {string} [ink] */
function drawUnknown(g, known, rate, a, b, W, H, ink = '#45565f') {
  if (!known || b <= a) return;
  const from = Math.max(0, Math.floor(a * rate)), to = Math.min(known.length, Math.ceil(b * rate));
  let start = -1, labeled = false;
  for (let k = from; k <= to; k++) {
    if (k < to && !known[k]) { if (start < 0) start = k; continue; }
    if (start < 0) continue;
    const x0 = Math.max(0, (start / rate - a) / (b - a) * W), x1 = Math.min(W, (k / rate - a) / (b - a) * W);
    start = -1;
    if (x1 <= x0) continue;
    g.fillStyle = 'rgba(145,158,153,.25)'; g.fillRect(x0, 0, x1 - x0, H);
    if (!labeled && x1 - x0 > 150) { g.font = '24px sans-serif'; g.fillStyle = ink; g.fillText(tr('notAnalyzed'), x0 + 6, H / 2 + 8); labeled = true; }
  }
}
/**
 * Whether the bins from lo to hi are those kept. The loudness and what is known of it change in place, sometimes between two
 * notices, so the bytes themselves are compared, with the length of a last bin that is not full.
 * @param {Uint8Array | null | undefined} bytes @param {Uint8Array | null} saved @param {number} lo @param {number} hi
 */
function sameBins(bytes, saved, lo, hi) {
  if (!bytes || !saved) return bytes === saved;
  if (Math.max(0, Math.min(hi, bytes.length) - lo) !== saved.length) return false;
  for (let k = 0; k < saved.length; k++) if (bytes[lo + k] !== saved[k]) return false;
  return true;
}

/**
 * @param {{
 *   $: (id: string) => any, rec: any, esc: (text: any) => string,
 *   sound: { nearby: (pairs: any, from: number, to: number) => any[], gaps: (ch: string) => Range[], known: (ch: string) => Uint8Array | null, pending: (ch: string) => number },
 *   time: { clock: (t: number) => string, date: (t: number, offset?: number) => string, offset: () => number },
 *   lines: { selected: () => Line | undefined, channel: () => string, heard: (from: number, to: number) => Line[], on: (ch: string, from: number, to: number) => Line[],
 *     open: (line: any) => boolean, color: (speaker: any) => string },
 *   play: { line: (id: number) => void, hear: (ch: string, time: number | null) => void, part: (from: number, to: number) => Promise<void>, inPart: () => boolean, bounded: () => boolean },
 *   edge: { take: () => void, move: (edge: 'start' | 'end', time: number) => void, leave: () => void },
 * }} deps rec: the recording as editor.js was given it. sound: its gaps, what of its loudness is known, how much is still to be read.
 *   time: a place in the recording as time of day, with and without its date; the correction of the clock. lines: the line selected and
 *   its channel, the lines of the channels heard, those of one channel. play: goes to a line; hears a channel, from a time; plays a part
 *   with sound; whether one was the last thing heard; whether a piece with an end is being heard. edge: the start or end of the
 *   selected line is about to be moved, moved to a time, and let go.
 */
function create({ $, rec, esc, sound, time, lines, play, edge }) {
  const { au, sel, T0, LT, ENV, ENVR: RATE } = rec, VHF = rec.VHF || {}, CH = /** @type {string[]} */ (rec.channels), ui = VDRI18n.t;
  const { nearby, gaps, known, pending } = sound, { clock, date, offset } = time;
  const now = () => /** @type {number} */ (au.currentTime || 0);
  // The speakers keep their own colours, so only what lies behind and around them changes at night.
  const tone = typeof VDRNight === 'undefined' ? (/** @type {string} */ color, /** @type {string} */ _) => color : VDRNight.of;

  // ---- The strip above the lines: 30 s before and after the playhead ----
  const strip = $('edstrip'), sg = strip.getContext('2d');
  let placed = /** @type {[number, number, number, number, number][]} */ ([]);     // the lines on it: left, right, top, bottom, id
  function drawStrip() {
    const W = strip.clientWidth * 2, H = strip.clientHeight * 2, t = now(), a = t - 30, b = t + 30, ch = sel.value;
    const X = (/** @type {number} */ v) => (v - a) / (b - a) * W;
    strip.width = W; strip.height = H; sg.clearRect(0, 0, W, H);
    sg.fillStyle = tone('#f1f4f3', 'surface'); sg.fillRect(0, 0, W, H);
    for (const [s, e] of nearby(gaps(ch), a, b)) if (e >= a && s <= b) hatch(sg, X(s), X(e), H);
    sg.font = '24px sans-serif'; sg.fillStyle = tone('#45565f', 'ink');
    const zero = T0 + LT + offset();
    for (let s = Math.ceil((zero + a) / 10) * 10 - T0 - LT - offset(); s <= b; s += 10) { sg.fillRect(X(s), 0, 1, H); sg.fillText(clock(s).slice(3), X(s) + 3, H - 6); }
    let bands = 0;
    for (const [s, e] of nearby(VHF[ch] || [], a, b)) {
      const x0 = Math.max(0, X(s)), x1 = Math.min(W, X(e));
      if (e <= a || s >= b || x1 <= x0) continue;
      sg.fillStyle = 'rgba(39,122,123,.18)'; sg.fillRect(x0, 0, x1 - x0, H); bands++;
    }
    Object.assign(strip.dataset, { activityChannel: ch, activityCount: String(bands), activityStart: String(a), activityEnd: String(b) });
    // Lines at the same time lie below each other, in three rows at most.
    const chosen = lines.selected()?.id, until = /** @type {number[]} */ ([]), room = (H - 30) / 3;
    placed = [];
    for (const c of lines.heard(a, b)) {
      let row = 0;
      while (until[row] != null && until[row] > c.start) row++;
      until[row] = c.end; row = Math.min(row, 2);
      const x0 = X(c.start), x1 = Math.max(X(c.end), x0 + 4), y = 4 + row * room, h = room - 6;
      sg.fillStyle = lines.color(c.spk); sg.globalAlpha = lines.open(c) ? 0.6 : 0.95; sg.fillRect(x0, y, x1 - x0, h); sg.globalAlpha = 1;
      if (c.id === chosen) { sg.strokeStyle = tone('#000', 'ink'); sg.lineWidth = 3; sg.strokeRect(x0, y, x1 - x0, h); }
      if (x1 - x0 > 60) { sg.fillStyle = '#fff'; sg.fillText((c.spk || '?') + ' ' + (c.text || '').slice(0, 12), x0 + 4, y + room - 14); }
      placed.push([x0 / W, x1 / W, y / H, (y + h) / H, c.id]);
    }
    drawUnknown(sg, known(ch), RATE, a, b, W, H, tone('#45565f', 'ink'));
    sg.fillStyle = '#d0021b'; sg.fillRect(W / 2 - 1, 0, 3, H);
  }
  strip.addEventListener('click', (/** @type {any} */ e) => {
    const box = strip.getBoundingClientRect(), x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
    const hit = placed.find(([x0, x1, y0, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
    if (hit) play.line(hit[4]); else au.currentTime = Math.max(0, now() - 30 + x * 60);
    drawStrip();
  });

  // ---- One waveform for each channel, all over the same page; only the channel chosen is heard ----
  // The elements are held: the panel may be moved to another window (second.js), where they are not found by their id.
  const panel = $('waveDetails'), box = $('edwaves'), first = $('edwave'), rows = $('edwaveRows'), menu = $('edwaveScale'), lineOption = $('edwaveLine');
  const status = $('edwaveStatus'), dates = $('edwaveRange'), parts = $('vhfseg');
  if (!['30', '60', '120', '300'].includes(menu.value)) menu.value = '60';
  // The length chosen; the menu shows "This line" instead while the page is framed on the selected one.
  let span = +menu.value, framed = false;
  /** The page shown. Without one the next is chosen around the selected line or, without a line, around the playhead. @type {Range | null} */
  let page = null;
  /** The page drawn last, and the playhead then. @type {Range | null} */
  let range = null;
  let lastTime = /** @type {number | null} */ (null);
  /** The mark of a line that the button was pressed on: where it was, and the mouse. @type {{ track: Track, id: number, which: 'start' | 'end', at: number, x: number } | null} */
  let drag = null;
  let moved = false;                                     // it is dragged, no longer a click
  rows.innerHTML = '';
  const tracks = CH.map((ch, index) => {
    const row = document.createElement('div'), label = document.createElement('button'), canvas = index ? document.createElement('canvas') : first;
    row.className = 'wave-track'; row.dataset.channel = ch;
    label.type = 'button'; label.className = 'wave-label'; label.dataset.channel = ch;
    if (index) canvas.id = 'edwave_' + ch;
    canvas.className = 'wave-canvas'; canvas.dataset.channel = ch;
    row.appendChild(label); row.appendChild(canvas); rows.appendChild(row);
    const track = /** @type {Track} */ ({ ch, row, label, canvas, g: canvas.getContext('2d') });
    describe(track);
    return track;
  });
  /** The left column: the channel and its input, and below it the places and the sampling rate, each on one line; in full in the tooltip (#78). @param {Track} track */
  function describe({ ch, label, canvas }) {
    const told = (/** @type {any} */ names) => /** @type {string} */ (typeof names === 'function' ? names(ch) : (names || {})[ch]);
    const full = told(rec.channelLabels) || ch, place = told(rec.channelDetails) || '';
    label.textContent = '';
    for (const [kind, text] of [['wave-name', told(rec.channelShort) || full], ['wave-place', place]]) {
      if (!text) continue;
      const part = document.createElement('span');
      part.className = kind; part.textContent = text; label.appendChild(part);
    }
    label.title = full + '\n' + (place ? place + '\n' : '') + tr('switchChannelHelp', { channel: ch });
    canvas.title = tr('waveHelp', { channel: ch });
    canvas.setAttribute?.('aria-label', tr('waveAria', { channel: ch }));
  }

  /** From when to when, to a tenth of a second; the zone, and a date that is the same, once. @param {Range} range */
  function dated(range) {
    const [x, y] = range.map(t => date(Math.round(t * 10) / 10, offset()).split(' ')), tenth = (/** @type {string[]} */ v) => v[1].slice(0, 10);
    return tr('timeRangeLong', { start: x[0] + ' ' + tenth(x), end: (y[0] === x[0] ? '' : y[0] + ' ') + tenth(y) + ' ' + y[2] });
  }
  /** Chooses the page: it stays while the playhead is on it, and is turned for all channels at once. @returns {Range} */
  function turn() {
    const t = now(), c = lines.selected(), anew = () => { framed = false; return waveWindow(t, span, rec.dur); };
    if (!page) {
      if (c) { const a = Math.max(0, c.start - 2); page = [a, Math.min(rec.dur || Infinity, Math.max(c.end + 2, a + 5))]; framed = true; } else page = anew();
    } else if (!drag && lastTime !== t && (t < page[0] || t > page[1] - Math.min(0.2, (page[1] - page[0]) / 20))) {
      // The selected line stays framed while it is heard again.
      if (!(play.bounded() && c && t >= c.start - 0.2 && t <= c.end + 0.2)) page = anew();
    }
    if (page[1] <= page[0]) page = anew();
    const shown = framed ? 'line' : String(span);
    if (menu.value !== shown) menu.value = shown;
    lineOption.disabled = !c;
    range = page; lastTime = t; dates.textContent = dated(range);
    rows.dataset.start = String(range[0]); rows.dataset.end = String(range[1]);
    return range;
  }

  /**
   * What does not change while playing on: the sound, the gaps, the clock and the band of the selected line.
   * @param {Track} track @param {Range} range @param {number} W @param {number} H @param {boolean} chosen @param {Line | null | undefined} c @param {(t: number) => number} X
   */
  function drawBase(track, [a, b], W, H, chosen, c, X) {
    const { ch, canvas, g, row } = track, env = ENV[ch], read = known(ch), k0 = Math.max(0, Math.floor(a * RATE)), k1 = Math.max(k0, Math.ceil(b * RATE));
    const missing = nearby(gaps(ch), a, b).filter(([s, e]) => e > a && s < b);
    // Also in a folded panel, where the pictures are 2 by 2: opening it changes the size.
    const keep = g.canvas === canvas && W * H <= 2000000 && k1 - k0 <= 72000;
    const key = keep ? [a, b, W, H, chosen, c?.start, c?.end, offset(), VDRI18n.getLocale(), !read && pending(ch) > 0, ...missing].join('|') : '';
    const old = track.base;
    if (keep && old && old.key === key && canvas.width === W && canvas.height === H &&
        sameBins(env, old.env, k0, k1) && sameBins(read, old.known, k0, k1) && !old.g.isContextLost?.()) {
      // An opaque copy of the same size. The lines and the cursor are drawn after it, so they are never part of what is kept.
      g.drawImage(old.g.canvas, 0, 0);
      return;
    }
    track.base = null;
    canvas.width = W; canvas.height = H;
    g.clearRect(0, 0, W, H); g.fillStyle = chosen ? '#edf7f5' : '#f8faf9'; g.fillRect(0, 0, W, H);
    // First what is not read yet, then the gaps: missing sound must never look like sound still to come, nor like silence.
    drawUnknown(g, read, RATE, a, b, W, H);
    row.dataset.gaps = String(missing.length);
    for (const [s, e] of missing) {
      const x0 = Math.max(0, X(s)), x1 = Math.min(W, X(e));
      g.fillStyle = '#eef0ef'; g.fillRect(x0, 0, x1 - x0, H); hatch(g, x0, x1, H);
      if (x1 - x0 > 74) { g.fillStyle = '#45565f'; g.font = '24px sans-serif'; g.fillText(ui('wave.missing'), x0 + 4, H - 8); }
    }
    g.font = '24px ui-monospace,Consolas,monospace';
    const width = g.measureText('00:00:00')?.width || 90, least = (b - a) * (width + 14) / W;
    const step = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600].find(s => s >= least) || Math.ceil(least), start = T0 + a + LT + offset();
    let right = 0;
    for (let s = Math.ceil(start / step) * step - T0 - LT - offset(); s <= b; s += step) {
      const x = X(s), left = Math.min(W - width - 4, x + 3);
      g.fillStyle = '#dde5e1'; g.fillRect(x, 0, 1, H);
      if (left < right + 2) continue;
      g.fillStyle = '#45565f'; g.fillText(clock(s), left, 21);
      right = left + width + 10;
    }
    if (c && c.end > a && c.start < b) { g.fillStyle = 'rgba(39,122,123,.12)'; g.fillRect(Math.max(0, X(c.start)), 25, Math.min(W, X(c.end)) - Math.max(0, X(c.start)), Math.max(0, H - 25)); }
    let unknown = 0, analyzed = 0;
    g.fillStyle = chosen ? '#287e77' : '#6b8e89';
    for (let k = k0; k < k1; k++) {
      if (read ? !read[k] : !env || pending(ch) > 0) { unknown++; continue; }
      analyzed++;
      if (!env || k >= env.length) continue;
      const height = env[k] / 255 * H * 0.31;
      g.fillRect(X(k / RATE), H * 0.60 - height, Math.max(1, W / ((b - a) * RATE) - 0.5), Math.max(1, height * 2));
    }
    row.dataset.unknown = String(unknown); row.dataset.analyzed = String(analyzed);
    if (!keep || g.isContextLost?.()) return;
    const copy = old?.g.canvas || document.createElement('canvas');
    if (!old) copy.addEventListener('contextlost', () => { track.base = null; });
    if (copy.width !== W) copy.width = W;
    if (copy.height !== H) copy.height = H;
    const target = copy.getContext('2d');
    if (!target || target.isContextLost?.()) return;
    target.drawImage(canvas, 0, 0);
    track.base = { key, g: target, env: env && env.slice(k0, k1), known: read && read.slice(k0, k1) };
  }
  /** @param {Track} track @param {Range} range */
  function drawTrack(track, range) {
    const { ch, canvas, g, row, label } = track, [a, b] = range, W = Math.max(2, canvas.clientWidth * 2), H = Math.max(2, canvas.clientHeight * 2), t = now();
    const chosen = ch === sel.value, c = ch === lines.channel() ? lines.selected() : null, X = (/** @type {number} */ v) => (v - a) / (b - a) * W;
    row.classList.toggle('is-active', chosen); row.dataset.active = String(chosen);
    label.setAttribute?.('aria-pressed', String(chosen));
    Object.assign(canvas.dataset, { start: String(a), end: String(b), cursor: String(t) });
    drawBase(track, range, W, H, chosen, c, X);
    for (const line of lines.on(ch, a, b)) {
      if (line.end <= a || line.start >= b) continue;
      const x = Math.max(0, X(line.start));
      g.fillStyle = lines.color(line.spk); g.globalAlpha = line === c ? 0.9 : 0.45;
      g.fillRect(x, H - 6, Math.min(W, X(line.end)) - x, 5); g.globalAlpha = 1;
    }
    if (c && c.end >= a && c.start <= b) drawEnds(g, c, W, H, X);
    if (t >= a && t <= b) { g.fillStyle = '#c1272d'; g.fillRect(X(t) - 1, 0, 3, H); }
  }
  /** The start and end of the selected line, with their times. @param {any} g @param {Line} c @param {number} W @param {number} H @param {(t: number) => number} X */
  function drawEnds(g, c, W, H, X) {
    g.fillStyle = '#1c716c'; g.font = '24px ui-monospace,Consolas,monospace';
    let free = 0;
    for (const [at, name] of /** @type {[number, string][]} */ ([[c.start, tr('start')], [c.end, tr('end')]])) {
      const x = X(at);
      if (x < 0 || x > W) continue;
      g.fillRect(x - 1, 25, 3, H - 25);
      // A short line: the start is written before its mark, or where there is no room for it the end after the start, so that
      // the two times do not lie over each other.
      const text = name + date(Math.round(at * 10) / 10, offset()).slice(11, 21), room = g.measureText(text).width;
      const before = at === c.start && X(c.end) - x < room + 8 && x - 4 - room >= 2;
      const left = before ? x - 4 - room : Math.max(2, Math.min(W - room - 2, Math.max(free, x + 4)));
      free = left + room + 6;
      g.fillStyle = '#ffffffd9'; g.fillRect(left - 2, H - 32, room + 4, 26);
      g.fillStyle = '#1c716c'; g.fillText(text, left, H - 10);
    }
  }

  // The loudness of the page shown is asked for once; an answer that another page has overtaken is left alone.
  let asked = '', request = 0, busy = false, failure = /** @type {any} */ (null);
  function showStatus() {
    status.className = failure ? 'err' : '';
    status.textContent = failure ? tr('waveFailed', { message: VDRI18n.errorText(failure) }) :
      busy ? ui('wave.loading') : ui(typeof rec.requestWaveforms === 'function' ? 'wave.ready' : 'wave.pending');
    status.title = tr('waveScope', { count: CH.length });
  }
  /** @param {Range} range */
  function ask([a, b]) {
    const key = CH.join(',') + ':' + a.toFixed(3) + ':' + b.toFixed(3);
    if (key === asked) return;
    asked = key;
    if (typeof rec.requestWaveforms !== 'function') return;
    const mine = ++request;
    busy = true; failure = null;
    /** @param {any} error */
    const done = error => {
      if (mine !== request) return;
      busy = false; failure = error?.name === 'AbortError' ? null : error;
      showStatus();
    };
    let answer;
    try { answer = rec.requestWaveforms(CH.slice(), a, b); } catch (error) { answer = Promise.reject(error); }
    Promise.resolve(answer).then(() => { if (mine === request) { done(null); draw(); } }, done);
  }
  // The channels share the height of the open panel: a laptop shows them all, a large screen leaves no empty band.
  let fitted = '';
  function fitHeight() {
    const view = box?.closest?.('.tool-scroll'), n = tracks.length;
    if (!view?.getBoundingClientRect || !n || !view.clientHeight || !rows.getBoundingClientRect) return;
    // Measured from the top of the panel's content, so scrolling a long list of channels does not change it.
    const free = view.clientHeight - (rows.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop) - 8, key = Math.round(free) + ':' + n;
    if (key === fitted) return;
    fitted = key;
    const h = Math.max(22, Math.min(64, Math.floor((free - 8) / n) - 6));
    box.style.setProperty('--wave-h', h + 'px'); box.classList.toggle('tight', h < 34);
  }
  function draw() {
    // Folded up there is nothing to see. The loudness of the page is still asked for: the strip and the typing times go by it.
    if (panel.open === false) { ask(turn()); return; }
    fitHeight();
    const range = turn();
    for (const track of tracks) drawTrack(track, range);
    ask(range); showStatus(); drawParts();
  }

  // ---- A click hears the channel from there; the marks of the selected line are dragged ----
  /** @param {Track} track @param {any} e */
  function timeUnder(track, e) { const r = track.canvas.getBoundingClientRect(); return waveTimeAt(range, e.clientX, r.left, r.width, rec.dur); }
  /** The mark under the mouse, of two the nearer one. @param {Track} track @param {any} e @returns {'start' | 'end' | null} */
  function markAt(track, e) {
    const c = lines.selected();
    if (!c || !range || track.ch !== lines.channel()) return null;
    const r = track.canvas.getBoundingClientRect(), [a, b] = range, off = (/** @type {number} */ t) => Math.abs(e.clientX - (r.left + (t - a) / (b - a) * r.width));
    const which = off(c.start) <= off(c.end) ? 'start' : 'end';
    return off(c[which]) <= 8 ? which : null;
  }
  /** @param {Track} track @param {number | null} time */
  function hear(track, time) {
    page = range;                                        // the page stays, also when the channel is changed
    play.hear(track.ch, time);
    drawStrip(); draw();
  }
  for (const track of tracks) {
    track.label.onclick = () => hear(track, null);
    track.canvas.addEventListener('mousedown', (/** @type {any} */ e) => {
      if (e.button) return;                              // only the left one
      moved = false; draw();
      const which = markAt(track, e), c = lines.selected();
      if (!which || !c) return;
      e.preventDefault(); drag = { track, id: c.id, which, at: c[which], x: e.clientX };
    });
    track.canvas.addEventListener('mousemove', (/** @type {any} */ e) => { if (!drag) track.canvas.style.cursor = markAt(track, e) ? 'ew-resize' : 'crosshair'; });
    track.canvas.addEventListener('click', (/** @type {any} */ e) => { if (!range || moved) { moved = false; return; } hear(track, timeUnder(track, e)); });
  }
  // A hand that clicks is never quite still: only from 3 pixels on is it a drag. The mark then moves as far as the mouse did,
  // it does not jump to it.
  window.addEventListener('mousemove', e => {
    if (!drag || !range || lines.selected()?.id !== drag.id || drag.track.ch !== lines.channel()) return;
    const by = e.clientX - drag.x, { at } = drag, [a, b] = range;
    if (!moved) {
      if (Math.abs(by) < 3) return;
      moved = true; edge.take();
    }
    const time = at + by / Math.max(1, drag.track.canvas.getBoundingClientRect().width) * (b - a);
    edge.move(drag.which, Math.max(Math.min(a, at), Math.min(Math.max(b, at), time)));
    draw();
  });
  window.addEventListener('mouseup', () => { if (drag) { drag = null; if (moved) edge.leave(); } });
  menu.onchange = () => {
    if (menu.value === 'line') page = null; else { span = +menu.value; framed = false; page = waveWindow(now(), span, rec.dur); }
    draw();
  };
  // Folded up, the pictures have no size.
  panel.addEventListener('toggle', () => { if (panel.open) draw(); });

  // ---- The parts of the page with sound on the channel chosen: by loudness only, not certain to be speech ----
  let listed = '', over = false;
  parts.addEventListener('pointerenter', () => { over = true; });
  parts.addEventListener('pointerleave', () => { over = false; drawParts(); });
  function drawParts() {
    const ch = sel.value, waiting = pending(ch), read = known(ch), [start, end] = range || waveWindow(now(), span, rec.dur);
    const visible = activityWindow(nearby(VHF[ch], start, end), start, end, 40), missing = nearby(gaps(ch), start, end).filter(([s, e]) => e > start && s < end);
    let unknown = 0, analyzed = 0, next = 0;
    for (let k = Math.max(0, Math.floor(start * RATE)), to = Math.ceil(end * RATE); k < to; k++) {
      if (rec.orderedIntervals) {
        while (next < missing.length && missing[next][1] <= k / RATE) next++;
        if (next < missing.length && missing[next][0] < (k + 1) / RATE) continue;
      } else if (missing.some(([s, e]) => e > k / RATE && s < (k + 1) / RATE)) continue;
      if (read ? !read[k] : waiting > 0 || !ENV[ch]) unknown++; else analyzed++;
    }
    const key = [VDRI18n.getLocale(), ch, start, end, offset(), waiting, unknown, analyzed, missing.length, visible.total, visible.segments.map(s => s.start + ',' + s.end).join(';')].join('|');
    // While a part is heard with the mouse still on the list, the buttons stay: another click must play the same part again.
    if (key === listed || over && ch === parts.dataset.channel && play.inPart()) return;
    listed = key; parts.style.display = '';
    Object.assign(parts.dataset, { channel: ch, start: String(start), end: String(end), total: String(visible.total), shown: String(visible.segments.length),
      pending: String(waiting), unknown: String(unknown), analyzed: String(analyzed), gaps: String(missing.length) });
    const note = (/** @type {string} */ help, /** @type {string} */ text, kind = 'note') => '<span class="' + kind + '" title="' + esc(help) + '">' + esc(text) + '</span>';
    const buttons = visible.segments.map(s => '<button class="chip ghost" data-channel="' + esc(ch) + '" data-t="' + s.visibleStart + '" data-start="' + s.start + '" data-end="' + s.end + '" title="' +
      esc(tr('activityChipHelp')) + '">' + esc(tr('activityPart', { time: clock(s.visibleStart), length: tr('seconds', { seconds: Math.max(1, Math.round(s.visibleEnd - s.visibleStart)) }) })) + '</button>');
    parts.innerHTML = note(tr('activityTitle', { channel: ch, start: clock(start), end: clock(end) }), tr('activityLabel', { channel: ch }), 'activity-scope') +
      (buttons.join('') || (analyzed ? note(tr('activityNoThresholdHelp'), tr('activityBelow')) :
        unknown ? note(tr('activityUnknownHelp'), tr('activityWaiting')) : note(tr('activityEmptyHelp'), tr('activityEmpty')))) +
      (visible.omitted ? note(tr('activityOmittedHelp', { count: visible.omitted }), tr('activityOmitted', { count: visible.omitted })) : '') +
      (unknown ? note(tr('activityPendingHelp'), ui('wave.pending')) : waiting ? note(tr('activityOtherPendingHelp'), tr('activityOtherPending')) : '') +
      (missing.length ? note(tr('activityGapsHelp', { count: missing.length }), tr('activityGaps', { count: missing.length }), 'note warn') : '');
  }
  parts.addEventListener('click', async (/** @type {any} */ e) => {
    const b = e.target.closest('[data-t]'), from = b ? +b.dataset.t : NaN;
    if (Number.isFinite(from) && (!b.dataset.channel || b.dataset.channel === sel.value)) await play.part(from, +b.dataset.end);
  });

  return {
    strip: drawStrip, draw,
    /** The page is chosen anew, for the line selected now. */
    reframe() { page = null; },
    refreshLanguage() { for (const track of tracks) describe(track); },
  };
}
const api = { create, waveWindow, waveTimeAt, activityWindow };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRWaves = api;
})(typeof self !== 'undefined' ? self : this);
