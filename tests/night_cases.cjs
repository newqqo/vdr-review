'use strict';
// Fixed Node entry point for test_vdr_night.py: the night colours (night.js) on small sheets and on the page's own.
const path = require('node:path'), fs = require('node:fs');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src');
const NIGHT = require(SRC + '/night.js');
const HEX = /#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3,4}\b/gi;
const channel = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const luminance = hex => { const h = hex.length < 6 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1); return [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => sum + k * channel(parseInt(h.slice(2 * i, 2 * i + 2), 16)), 0); };
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const hue = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), hi = Math.max(r, g, b), d = hi - Math.min(r, g, b); return Math.round(60 * (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4)); };
const page = fs.readFileSync(SRC + '/app.html', 'utf8').split('<style>')[2].split('</style>')[0]
  .replace(/\/\*STYLE ([\w-]+\.css)\*\/\n/g, (_, name) => fs.readFileSync(SRC + '/styles/' + name, 'utf8'));

const cases = {
  sheet() {
    return NIGHT.css(`:root{--fg:#172f41;--gap:12px}
a:hover #add{color:var(--fg);background:var(--fg) url(#fade);border:1px solid #d1dde4;white-space:nowrap}
b{background:white;color:white;box-shadow:0 0 3px #0008;fill:#fff;stroke:#123}/* #fff: no; */
i{border-color:var(--c)}@media (width<9px){u{background:rgba(255,255,255,.5)}}`);
  },
  tones() {
    const same = c => ['ink', 'surface', 'line'].filter(role => NIGHT.tone(c, role) === c);
    return { white: same('#ffffff'), header: same('#132f43'), red: [hue('#c92a2a'), hue(NIGHT.tone('#c92a2a', 'ink'))], green: [hue('#22753a'), hue(NIGHT.tone('#22753a', 'ink'))],
      alpha: NIGHT.tone('#ffffff80', 'surface').slice(7), off: NIGHT.of('#fff', 'surface'), bad: ['#12345', 'red'].map(c => NIGHT.tone(c, 'ink')) };
  },
  // The ring of the keyboard, on the header and in the menus in it, and how far it stands out there at night.
  ring: () => [['#ffbc67', '#132f43'], ['#c87011', '#1a2228']].map(([ring, ground]) => { const kept = NIGHT.css(`a{outline-color:${ring}}`).match(HEX)[0]; return [kept, contrast(kept, ground) >= 3]; }),
  // Every rule that sets both a text colour and an area: how readable it is by day and at night.
  rules() {
    const values = css => { const root = Object.fromEntries([...css.matchAll(/(--[\w-]+):(#[0-9a-f]{3,8})/gi)].map(m => [m[1], m[2]]));
      const solve = v => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : v === 'white' ? '#ffffff' : root[(v.match(/^var\((--[\w-]+)/) || [])[1]];
      return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, name, body]) => { const of = p => { const m = new RegExp('(?:^|;)\\s*' + p + '\\s*:\\s*([^;]+)').exec(body); return m && solve(m[1].trim()); };
        const back = of('background(?:-color)?'), text = of('color'); return back && text ? [name.trim().slice(-60), contrast(text, back)] : null; }); };
    const day = values(page), night = values(NIGHT.css(page));
    return { pairs: day.filter(Boolean).length, lost: day.filter((d, i) => d && !night[i]).map(d => d[0]), worse: day.flatMap((d, i) => d && night[i] && night[i][1] < Math.min(4.5, d[1]) ? [[d[0], +d[1].toFixed(2), +night[i][1].toFixed(2)]] : []) };
  },
  page() {
    const night = NIGHT.css(page), root = Object.fromEntries([...night.slice(0, night.indexOf('}')).matchAll(/(--[\w-]+):([^;}]+)/g)].map(m => [m[1], m[2]]));
    const areas = ['--bg-surface', '--paper-surface', '--soft-surface', '--pale-surface', '--navy-surface'], text = ['--fg', '--mut', '--acc'];
    const bare = css => css.replace(/--[\w-]+-(?:surface|line):[^;}]*;?/g, '').replace(/;(?=})/g, '').replace(/var\((--[\w-]+)-(?:surface|line),var\(\1\)\)/g, 'var($1)').replace(/#[0-9a-f]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b/gi, '*');
    return { same: bare(night) === bare(page), braces: [night, page].map(t => t.split('{').length), odd: /NaN|undefined/.test(night), colours: (page.match(HEX) || []).length > 200,
      lowest: Math.min(...areas.flatMap(a => text.map(t => contrast(root[t], root[a])))), order: luminance(root['--bg-surface']) < luminance(root['--paper-surface']) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
