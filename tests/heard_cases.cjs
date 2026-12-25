'use strict';
// Fixed Node entry point for test_vdr_heard.py: where the speech just heard is (heard.js). Pure functions, invented sound.
const path = require('node:path');
const H = require(path.resolve(__dirname, '../scripts/vdr_review/src/heard.js'));
const RATE = 20;
/** An envelope with speech in the given ranges of seconds: its loudness changes all the time. */
function sound(length, ...ranges) {
  const env = new Uint8Array(length * RATE);
  for (const [a, b] of ranges) for (let k = Math.round(a * RATE), end = Math.round(b * RATE); k < end; k++) env[k] = k % 5 < 2 ? 160 : 200;
  return env;
}
const round = v => JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));

const cases = {
  phrases() {
    const env = sound(20, [1, 2], [2.1, 3], [3.3, 4], [6, 6.1], [8, 10]), known = new Uint8Array(400).fill(1);
    known.fill(0, 180, 184);
    return round({
      all: H.phrases(env, null, RATE, 0, 20), unread: H.phrases(env, known, RATE, 7, 20), clipped: H.phrases(env, null, RATE, 1.5, 3.6),
      none: [H.phrases(null, null, RATE, 0, 20), H.phrases(env, null, RATE, 5, 5), H.phrases(env, null, RATE, 30, 40)],
      without: H.without([[1, 3], [4, 6]], [[2, 4.5], [5.8, 9]]),
      // As it is in a long case: thousands of lines lie elsewhere.
      among: H.without([[1, 3], [4, 6]], [...Array.from({ length: 5000 }, (_, i) => [10 + i, 10.5 + i]), [2, 4.5], [5.8, 9]]),
    });
  },
  heard() {
    const env = sound(60, [10, 12], [13, 14], [20, 30]), at = (t, more = {}) => H.heard({ env, rate: RATE, from: 0, t, ...more });
    return round({
      stopped: at(14.5), later: at(19.5), waited: at(73), passed: at(75), jumped: at(14.5, { from: 12.5 }), before: at(9),
      // While it plays, the phrase going on counts to its end; one that has only just begun does not count yet.
      playing: at(25, { playing: true }), paused: at(25), justBegun: at(20.2, { playing: true }), long: at(36, { from: 0 }), near: at(36, { back: 10 }),
    });
  },
  beeps() {
    // Three beeps of 0.8 s, words, one beep more; one whistle of 0.3 s among other words; and one long tone.
    const env = sound(60, [10, 10.8], [11, 11.8], [12, 12.8], [15, 16], [17, 17.8], [30, 31], [31.3, 31.6], [32, 33], [50, 54]);
    const tones = new Uint8Array(env.length), tone = (a, b, code) => tones.fill(code, Math.round(a * RATE), Math.round(b * RATE));
    for (const a of [10, 11, 12, 17]) tone(a, a + .8, a === 11 ? 161 : 159);
    tone(31.3, 31.6, 90); tone(50, 54, 60); tones[15 * RATE + 4] = 159;
    // The instants in which a beep swells and dies away are not clean tones.
    env[10 * RATE - 1] = 100; env[10 * RATE - 2] = 50; env[Math.round(10.8 * RATE)] = 120;
    const at = (t, more) => H.heard({ env, tones, rate: RATE, from: 0, t, ...more });
    return round({ plain: at(19, { tones: null }), words: at(19), playing: at(15.5, { playing: true }), whistle: at(34, { from: 29 }), tone: at(55, { from: 49 }),
      // Stopped 0.35 s after a word of 0.2 s began, and in the middle of it.
      short: [5.35, 5.15].map(t => H.heard({ env: sound(20, [3, 4.3], [5, 5.2]), rate: RATE, from: 0, t })) });
  },
  buzzer() {
    // Words, a buzzer of 1.8 s of no single frequency and nearly the same loudness, and words again, close to it and later.
    const env = sound(60, [5, 6], [15.2, 16], [30, 32], [40, 42]), tones = new Uint8Array(env.length), at = (t, more) => H.heard({ env, tones, rate: RATE, from: 0, t, ...more });
    for (let k = 13 * RATE; k < 14.8 * RATE; k++) env[k] = 110 + k * 7 % 20;
    env[13 * RATE - 1] = 70; env[Math.round(14.8 * RATE)] = 80;
    // Clipped speech stays at the top of the scale; an even vowel is over within a second.
    env.fill(255, 30 * RATE, 32 * RATE); env.fill(150, 40.5 * RATE, 41.4 * RATE);
    return round({ list: at(17), line: H.share(at(17, { from: 10 }), [9]), before: H.share(at(17, { from: 10, tones: null }), [9]), plain: at(17, { tones: null }), loud: at(33, { from: 28 }), vowel: at(43, { from: 38 }) });
  },
  lookback() {
    // Whole sentences with long silences, typed only after all of them were heard.
    const env = sound(90, [4, 9], [24, 26], [41, 48]), at = (t, more) => H.heard({ env, rate: RATE, from: 0, t, ...more });
    return round({ list: at(49), lines: H.share(at(49), [24, 8, 34]), older: at(75), last: H.share(at(49), [34]) });
  },
  ahead() {
    const list = [[10, 11], [11.4, 12], [15, 19], [25, 26]];
    return round({ unknown: H.share(list, [0], { ahead: true }), next: H.share(list, [4], { ahead: true }), stopped: H.share(list, [4]), long: H.share(list, [20], { ahead: true }) });
  },
  share() {
    // Two turns; the first has a short pause in it.
    const list = [[10, 11], [11.3, 12], [13.5, 15]], one = [[20, 24]];
    return round({ one: H.share(list, [1]), unknown: H.share(list, [0]), two: H.share(list, [1, 1]), three: H.share(list, [1, 1, 1]), four: H.share(list, [1, 1, 1, 1]),
      even: H.share(one, [5, 5]), answer: H.share(one, [30, 2]), close: H.share([[1, 2], [2.16, 3]], [4, 3]),
      // The pause inside the second line is not where the two lines part.
      pause: H.share([[0, 2], [2.6, 3], [3.3, 6]], [2, 8]),
      // A long pause parts two lines also farther from where their lengths put it.
      clear: H.share([[10, 12], [13.5, 14.5]], [3, 4]), empty: [H.share([], [1, 1]), H.share(list, [])], start: H.share([[0.05, 1]], [1]),
      // One text after hearing three pieces: the one that takes about as long.
      fits: H.share([[10, 11], [14, 18], [21, 22]], [16]), left: H.share([[10, 13], [15, 15.8], [18, 22]], [12, 16]),
      // While the sound is playing the typing follows it; and what is typed on another channel is less likely here.
      stopped: H.share([[10, 12], [16, 17]], [6]), playing: H.share([[10, 12], [16, 17]], [6], { playing: true }),
      typed: H.share([[10, 11], [11.5, 13]], [7]), others: H.share([[10, 11], [11.5, 13]], [7], { others: [[10, 11.1]] }),
      crowded: H.share([[10, 10.4]], [3, 3, 3, 3, 3]),
      // The second call of an order is short; nothing that short is another line.
      twice: H.share([[10, 11], [11.8, 12.05]], [5]),
      // The same little sound is the next speaker when it was going on where the sound was stopped.
      starting: H.share([[10, 12], [13, 13.4]], [5], { cut: true }), answered: H.share([[10, 12], [13, 13.4]], [5]),
      spoken: ['Midships', 'Hard to port', '右滿舵', '舵角 20', 'はい', '네', '...', ''].map(H.spoken) });
  },
  marks() {
    const kinds = { typed: { st: 0, origNo: null }, imported: { st: 0, origNo: 3 }, source: { st: 0, srt_source: {} }, confirmed: { st: 1, origNo: 3 },
      unclear: { st: 2, origNo: null }, older: { st: 3, origNo: 3 }, timing: { st: 0, origNo: null, timing_review: {} }, readback: { st: 1, repetition_review: {} } };
    return Object.fromEntries(Object.entries(kinds).map(([name, c]) => [name, [H.mark(c), H.open(c)]]));
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
