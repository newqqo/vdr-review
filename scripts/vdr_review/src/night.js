// @ts-check
// 夜間配色：把頁面自己的樣式表逐一換成暗色，不另外維護第二套樣式；雷達／ECDIS 畫面與所有匯出檔不變。
// Night colours. The page's own style sheets are rewritten colour by colour, so a new rule needs no second palette.
// Radar and ECDIS pictures are never touched, and nothing that is exported is drawn with these colours.
// This runs in the head, before the first paint, so a page opened at night does not flash white.
(function (/** @type {any} */ root) {
  'use strict';
  const KEY = 'vdrreview:night';
  /** @typedef {'ink' | 'surface' | 'line'} Role what a colour is used for: text and marks, areas, or thin rules */

  /** #rgb, #rgba, #rrggbb, #rrggbbaa or rgb()/rgba() as 0–1 values. @param {string} text @returns {number[] | null} */
  function parse(text) {
    const f = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/.exec(text);
    if (f) return [+f[1] / 255, +f[2] / 255, +f[3] / 255, f[4] == null ? 1 : +f[4]];
    let h = text.slice(1);
    if (h.length < 5) h = h.replace(/./g, '$&$&');
    if (h.length !== 6 && h.length !== 8) return null;
    return [0, 2, 4, 6].map(i => i < h.length ? parseInt(h.slice(i, i + 2), 16) / 255 : 1);
  }
  const linear = (/** @type {number} */ v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const gamma = (/** @type {number} */ v) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  /** Lightness (0–1), and the two OKLab colour axes. @param {number[]} c */
  function lab(c) {
    const [r, g, b] = c.map(linear), l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
      m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  /** Back to 0–1 RGB. @param {number} L @param {number} A @param {number} B */
  function rgb(L, A, B) {
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  /** The night version of one colour; the hue stays, so red is still red and port is still port. @param {string} text @param {Role} role */
  function tone(text, role) {
    const c = parse(text);
    if (!c) return text;
    let [L, A, B] = lab(c.slice(0, 3)), to = L, keep = 1;
    const chroma = Math.hypot(A, B);
    // White and grey areas take a little of the page's blue, or they would look brown beside it.
    if (role !== 'ink' && chroma < 0.004) { A = -0.005; B = -0.009; }
    if (role === 'ink') {
      if (L >= 0.6) return text;                       // already light: it sits on something dark by day as well
      to = 1.17 - 0.9 * L; keep = 0.85;
    } else if (role === 'surface') {
      if (L < 0.6) return text;                        // the header and the filled buttons are dark by day as well
      to = L > 0.95 ? 0.19 + (L - 0.95) * 1.1 : 0.19 + (0.95 - L) * 0.9 + chroma * 0.9;
      keep = L > 0.9 ? 1.6 : 0.9;
    } else {
      if (L < 0.75) return tone(text, 'ink');
      to = 0.33 + (0.93 - L) * 0.4; keep = 0.9;
    }
    let out = rgb(to, A * keep, B * keep);
    for (let k = keep; k > 0.05 && out.some(v => v < -0.0005 || v > 1.0005); k -= 0.05) out = rgb(to, A * k, B * k);
    const hex = (/** @type {number} */ v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
    return '#' + out.map(v => hex(gamma(Math.max(0, v)))).join('') + (c[3] < 1 ? hex(c[3]) : '');
  }

  const COLOUR = /(?<!url\()#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|rgba?\([^()]*\)|(?<![\w-])(?:white|black)(?![\w-])/gi;
  const NAMED = /** @type {Record<string, string>} */ ({ white: '#ffffff', black: '#000000' });
  /** @param {string} name of the property @param {string} colour @returns {Role} */
  function roleOf(name, colour) {
    if (/^(background|box-shadow|text-shadow)/.test(name)) return 'surface';
    if (/^outline/.test(name)) return 'ink'; // the ring of the keyboard has to stand out like text
    if (/^(border|column-rule)/.test(name)) return 'line';
    if (name === 'fill' || name === 'stroke') {
      const c = parse(colour), L = c ? lab(c.slice(0, 3))[0] : 0;
      return L > (name === 'fill' ? 0.6 : 0.75) ? (name === 'fill' ? 'surface' : 'line') : 'ink';
    }
    return 'ink';
  }
  const swap = (/** @type {string} */ value, /** @type {(colour: string) => string} */ to) => value.replace(COLOUR, c => to(NAMED[c.toLowerCase()] || c));
  /**
   * A style sheet with its colours changed and everything else as it was. A custom property becomes three, because one
   * name (such as the accent) is used for text, for areas and for borders.
   * @param {string} text
   */
  function css(text) {
    return text.replace(/([\w-]+)(\s*:\s*)([^;{}]+)(?=[;}])/g, (all, name, colon, value) => {
      if (name.startsWith('--')) {
        const ink = swap(value, c => tone(c, 'ink'));
        return ink === value && !value.match(COLOUR) ? all : name + colon + ink + ';' + name + '-surface' + colon + swap(value, c => tone(c, 'surface')) + ';' + name + '-line' + colon + swap(value, c => tone(c, 'line'));
      }
      const role = roleOf(name, '');
      const known = role === 'ink' ? value : value.replace(/var\((--[\w-]+)\)/g, (/** @type {string} */ use, /** @type {string} */ v) => 'var(' + v + '-' + role + ',' + use + ')');
      return name + colon + swap(known, c => tone(c, roleOf(name, c)));
    });
  }
  // What a changed colour cannot do. Curves, waveforms and the overview are drawn by scripts, so they are inverted with their
  // hue kept; the lines on the map only get brighter, and its tiles darker.
  const EXTRA = `
:root{color-scheme:dark}
#cv,#seekmap,.wave-canvas,.plot-legend i{filter:invert(.92) hue-rotate(180deg)}
#cv{background:transparent;border-color:#c3ccd1}
.leaflet-tile-pane{filter:brightness(.6)}.leaflet-overlay-pane canvas{filter:brightness(1.45)}`;

  let on = false;
  const day = /** @type {Map<HTMLStyleElement, string>} */ (new Map());
  /** @param {boolean} value */
  function set(value) {
    on = value;
    const sheets = [...root.document.querySelectorAll('head > style')];
    sheets.forEach((sheet, i) => {
      if (!day.has(sheet)) day.set(sheet, sheet.textContent);
      const text = /** @type {string} */ (day.get(sheet));
      sheet.textContent = on ? css(text) + (i === sheets.length - 1 ? EXTRA : '') : text;
    });
    try { if (on) root.localStorage.setItem(KEY, '1'); else root.localStorage.removeItem(KEY); } catch (_) { /* preferences may be unavailable */ }
  }
  const api = { css, tone, set, isOn: () => on, /** For what a script draws. @param {string} colour @param {Role} role */ of: (colour, role) => on ? tone(colour, role) : colour };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.VDRNight = api;
    let stored = null;
    try { stored = root.localStorage.getItem(KEY); } catch (_) { /* preferences may be unavailable */ }
    if (stored === '1') set(true);
  }
})(typeof self !== 'undefined' ? self : this);
