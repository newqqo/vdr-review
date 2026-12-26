'use strict';
// Fixed Node entry point for test_vdr_stretch.py: skipping silence and playing stretch by stretch (stretch.js).
// Invented sound, and a player that runs on a clock of its own.
const S = require(require('node:path').resolve(__dirname, '../scripts/vdr_review/src/stretch.js'));
const RATE = 20;
/** An envelope with sound in the given ranges: [start, end, level]. */
function sound(length, ...ranges) {
  const env = new Uint8Array(length * RATE);
  for (const [a, b, level = 200] of ranges) env.fill(level, Math.round(a * RATE), Math.round(b * RATE));
  return env;
}
const round = v => JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 100) / 100 : x));
const brief = r => r && ('to' in r ? [r.from, r.to, r.stop, r.first, r.last] : 'end');
const at = (env, t, more = {}) => {
  const envs = Array.isArray(env) ? env : [env];
  return brief(S.next({ tracks: envs.map(e => ({ env: e })), rate: RATE, t, until: 1e9, end: envs[0].length / RATE, ...more }));
};
/** Every stretch from the start on. */
function walk(env, more) {
  const out = [];
  for (let t = 0, r; Array.isArray(r = at(env, t, more)) && out.length < 99; t = r[1]) out.push(r.slice(0, 3));
  return out;
}
const plan = (env, { rate = 8000, ...more } = {}) =>
  S.transcription({ env, rate, samples: Math.round(env.length * rate / RATE), ...more });

/** The player: time runs only when run() is called; it reports the position four times a second, as a browser does. */
function world(tracks, end, known = tracks.map(() => null)) {
  let clock = 0, id = 0, timers = [], base = 0, since = 0;
  global.setTimeout = (act, ms = 0) => { timers.push({ id: ++id, at: clock + ms, act }); return id; };
  global.clearTimeout = k => { timers = timers.filter(t => t.id !== k); };
  const listeners = {}, log = [], asked = [], emit = (type, e = {}) => { for (const f of listeners[type] || []) f({ type, ...e }); };
  const au = { playbackRate: 1, paused: true, addEventListener: (type, f) => { (listeners[type] ||= []).push(f); },
    get currentTime() { return this.paused ? base : base + (clock - since) / 1000 * this.playbackRate; },
    set currentTime(t) { this.seek(t); },
    seek(t, reason = 'user') { base = t; since = clock; log.push(['seek', t]); emit('timeupdate'); emit('seeked', { reason }); },
    play() { if (!this.paused) return; since = clock; this.paused = false; log.push(['play', base]); emit('play'); },
    pause() { if (this.paused) return; base = this.currentTime; this.paused = true; log.push(['pause', base]); emit('pause'); } };
  const w = { au, log, asked, emit, line: false, bounded: false, ended: 0, tracks, slow: 0, lost: Infinity };
  w.steps = S.create({ au, rate: RATE, end, tracks: () => w.tracks.map((env, i) => ({ env, known: known[i] })), jump: t => { au.currentTime = t; },
    analyse: async (from, to, signal) => { asked.push([from, to]); if (w.slow) await new Promise(done => setTimeout(done, w.slow)); if (signal.aborted) throw Error('aborted'); if (to > w.lost) throw Error('cannot be read'); for (const k of known) k?.fill(1, Math.floor(from * RATE), Math.ceil(to * RATE)); },
    busy: () => w.bounded, typing: () => w.line, over: () => { w.ended++; } });
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  w.run = async seconds => {
    const until = clock + seconds * 1000;
    await settle();
    for (let tick = clock + 250; clock < until;) {
      const next = timers.sort((a, b) => a.at - b.at)[0], when = Math.min(next ? next.at : Infinity, tick, until);
      clock = when;
      if (next && next.at === when) { timers.shift(); next.act(); } else if (when === tick) { tick += 250; if (!au.paused) emit('timeupdate'); }
      await settle();
    }
  };
  return w;
}

const cases = {
  // Speech at 10-12, a short pause, 13-14; a click at 30; a far voice (half the level of speech) at 40-42; speech 60-61.
  next() {
    const env = sound(120, [10, 12], [13, 14], [30, 30.1], [40, 42, 40], [60, 61]);
    return round({ skip: walk(env), parts: walk(env, { parts: true }), inside: at(env, 13.5), silent: at(env, 70), undecided: at(env, 0, { until: 9 }),
      // The silence after the speech is not known to be long enough yet.
      open: at(env, 0, { until: 15 }), settled: at(env, 0, { until: 16.5 }), toTheEnd: at(sound(20, [15, 20]), 0),
      two: walk([sound(120, [10, 12]), sound(120, [12.5, 15], [50, 51])]) });
  },
  estimate() {
    const radio = { env: sound(60, [10, 15], [25, 25.1]) }, bridge = { env: sound(60, [31, 33, 40]) };
    const time = (tracks, t = 0, end = 60) => S.estimate({ tracks, rate: RATE, t, end });
    return round({ radio: time([radio]), both: time([radio, bridge]), within: time([radio], 12.25, 13.87),
      silent: time([{ env: sound(60) }]), steady: time([{ env: sound(60, [0, 60, 40]) }]) });
  },
  knownTime() {
    const radio = { env: sound(60, [10, 15], [40, 45]) }, bridge = { env: sound(60, [31, 33]), known: new Uint8Array(60 * RATE).fill(1) };
    bridge.known.fill(0, 20 * RATE, 22 * RATE);
    const time = (tracks, t = 0) => S.estimate({ tracks, rate: RATE, t, end: 60 });
    return round({ before: time([radio, bridge]), gap: time([radio, bridge], 20), after: time([radio, bridge], 22),
      short: time([radio, { env: sound(13) }]), missing: time([radio, {}]), empty: time([]) });
  },
  transcription() {
    const env = sound(90, [0.7, 2], [3.95, 4.25], [27, 27.05], [29, 29.05], [31, 31.05], [45, 85], [87.05, 88.2]);
    const cuts = plan(env), played = [...walk(env), ...walk(env, { parts: true })];
    return {
      quiet: plan(sound(20, [0, 20, S.QUIET / 2])),
      faint: plan(sound(10, [2, 2.05, 18], [2.1, 2.15, 18], [8, 8.05, 20])),
      soft: plan(sound(20, [2, 2.1, 33], [6, 6.05, 33], [12, 13])),
      pauses: plan(sound(16, [0, 1], [3, 4], [6.05, 7], [14, 14.5])),
      clipped: played.filter(([a, b]) => !cuts.some(([x, y]) => x <= Math.round(a * 8000) && y >= Math.round(b * 8000))),
    };
  },
  transcriptionGaps() {
    const gaps = [[0, 27], [1234, 1235], [1236, 1237], [70003, 80000]].map(pair => pair.map(i => i / 8000));
    return {
      fragments: plan(sound(10, [0, 10]), { gaps }),
      margins: plan(sound(12, [1, 2], [2.5, 3], [6, 7], [8, 9]), { gaps: [[2.125, 2.45], [6, 7]] }),
      missing: plan(sound(10, [0, 10]), { gaps: [[0, 10]] }),
      // At 22.05 kHz the second bin starts at sample 1103. None of it is recorded.
      rounded: plan(Uint8Array.of(0, 255), { rate: 22050, gaps: [[1103 / 22050, 0.1]] }),
    };
  },
  transcriptionEdges() {
    const known = new Uint8Array(10 * RATE).fill(1);
    known.fill(0, 3 * RATE, 3 * RATE + 2);
    const duration = 36 * 3600;
    return {
      unknown: plan(sound(10), { known }),
      short: plan(new Uint8Array(1), { known: new Uint8Array(1), samples: 123 }),
      last: plan(sound(8, [7.95, 8]), { samples: 63601 }),
      long: plan(sound(duration, [59.9, 60], [60, 60.1], [duration - 5, duration - 4.9]), { rate: 22050 }),
    };
  },
  // The longer someone speaks, the shorter the pause that ends the stretch; without any pause it is parted all the same.
  pauses() {
    const parts = env => walk(env, { parts: true }).map(r => r[1]);
    const steady = sound(60, [5, 45]); steady.fill(120, 22 * RATE, 22.2 * RATE);
    return round({ short: parts(sound(60, [5, 6], [6.9, 8])), longer: parts(sound(60, [5, 9], [9.9, 12])), long: parts(sound(60, [5, 14], [14.5, 17])), steady: parts(steady) });
  },
  async skipping() {
    const w = world([sound(300, [10, 12], [100, 102], [200, 201])], 300);
    w.steps.set('skip'); w.au.play(); await w.run(3.2);
    const typed = w.steps.before(); await w.run(9);
    return round({ log: w.log, ended: w.ended, typed, later: w.steps.before(), at: w.au.currentTime });
  },
  async fast() {
    const w = world([sound(600, ...Array.from({ length: 20 }, (_, i) => [10 + 25 * i, 12 + 25 * i]))], 600);
    w.au.playbackRate = 8; w.steps.set('skip'); w.au.play(); await w.run(9);
    const seeks = w.log.filter(x => x[0] === 'seek').length, stop = w.log.at(-1);
    return round({ seeks, stop, ended: w.ended });
  },
  async typing() {
    const w = world([sound(300, [10, 12], [13.5, 15], [100, 102])], 300);
    w.steps.set('parts'); w.au.play(); await w.run(5);
    const first = [w.au.paused, w.au.currentTime, w.steps.stopped, brief(w.steps.at())];
    w.line = true; w.au.play(); const again = w.au.currentTime; await w.run(5); const same = w.au.currentTime;
    w.line = false; w.au.play(); const next = w.au.currentTime; await w.run(5);
    const second = [w.au.currentTime, w.steps.stopped];
    // Back a little and on: to the end of the same stretch. Stopped by hand: on from there.
    w.au.currentTime -= 1; const back = w.steps.stopped; w.au.play(); await w.run(0.5); w.au.pause(); w.au.play(); await w.run(5);
    return round({ first, again, same, next, second, back, end: w.au.currentTime, stops: w.log.filter(x => x[0] === 'pause').length });
  },
  // Somewhere else while it plays; one line played on its own; another channel; back to playing on.
  async moved() {
    const w = world([sound(300, [10, 12], [50, 58], [100, 102])], 300), out = {};
    w.steps.set('parts'); w.au.play(); await w.run(1); w.au.currentTime = 52; await w.run(1); out.moved = [w.au.paused, w.au.currentTime];
    await w.run(9); out.stopped = w.au.currentTime;
    w.bounded = true; w.au.currentTime = 10; w.au.play(); await w.run(4); out.line = [w.au.paused, w.au.currentTime]; w.au.pause(); w.bounded = false;
    w.tracks = [sound(300, [30, 31])]; w.au.currentTime = 20; w.au.play(); await w.run(4); out.channel = w.au.currentTime;
    w.au.play(); await w.run(0.1); w.steps.set('all'); out.all = w.steps.at(); return round(out);
  },
  // Sound that has not been analyzed is analyzed before anything is skipped, and a search ends with the pause.
  async analysis() {
    const known = new Uint8Array(6000), w = world([sound(300, [150, 152])], 300, [known]);
    w.slow = 100; w.steps.set('skip'); w.au.play(); await w.run(0.05); const early = w.au.currentTime; await w.run(1);
    const found = w.au.currentTime, asked = w.asked.slice(), other = world([sound(300, [150, 152])], 300, [new Uint8Array(6000)]);
    other.slow = 100; other.steps.set('skip'); other.au.play(); await other.run(0.05); other.au.pause(); await other.run(2);
    return round({ early, found, asked, given_up: other.log });
  },
  // A file from 90 s on cannot be read: nothing is said about the sound in it, and the player reaches it and reports it.
  // One line or part is played by itself, left by a jump or by switching its repeating off: silence is skipped again from there.
  async left() {
    const out = {}, leave = async (w, seconds) => { w.bounded = false; await w.run(seconds); return round([w.au.paused, w.au.currentTime]); };
    for (const mode of ['skip', 'parts']) {
      const w = world([sound(120, [5, 8], [50, 53], [100, 103])], 120);
      w.steps.set(mode); w.bounded = true; w.au.currentTime = 4.6; w.au.play(); await w.run(2);
      w.au.currentTime = 20;                                   // the piece is still counted as played when the jump is reported
      out[mode] = [await leave(w, 2), await leave(w, 60)];
      const r = world([sound(120, [5, 8], [50, 53])], 120);
      r.steps.set(mode); r.bounded = true; r.au.currentTime = 4.6; r.au.play(); await r.run(1.5); r.au.currentTime = 4.6; await r.run(1);
      out[mode].push(await leave(r, 1), await leave(r, 4));
    }
    // A file that cannot be read is not asked for again and again.
    const w = world([sound(120, [5, 8], [50, 53])], 120, [new Uint8Array(120 * RATE)]); w.lost = 0;
    w.steps.set('skip'); w.au.play(); await w.run(10); out.asked = [w.asked.length, w.au.paused];
    return out;
  },
  async unreadable() {
    const out = {};
    for (const mode of ['skip', 'parts']) {
      const w = world([sound(300, [10, 12], [150, 152])], 300, [new Uint8Array(6000)]);
      w.lost = 90; w.steps.set(mode); w.au.play(); await w.run(4); if (w.au.paused) w.au.play(); await w.run(20);
      out[mode] = [w.au.paused, w.au.currentTime < 60, w.ended];
    }
    return out;
  },
};
(async () => { process.stdout.write(JSON.stringify(await cases[process.argv[2]]())); })();
