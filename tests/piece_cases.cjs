'use strict';
// Fixed Node entry point for test_vdr_piece.py: one piece of the sound played by itself (piece.js).
// Invented lines, and a player that runs on a clock of its own.
const P = require(require('node:path').resolve(__dirname, '../scripts/vdr_review/src/piece.js'));
const round = v => JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 100) / 100 : x));

/** Time runs only in run(). The position is reported four times a second, as a browser does, and never at the end itself. */
function world() {
  let clock = 0, id = 0, timers = [], base = 0, since = 0, step = null;
  // Each world has timers of its own, also when several are made before the first one runs.
  const use = () => {
    global.setTimeout = (act, ms = 0) => { timers.push({ id: ++id, at: clock + ms, act }); return id; };
    global.clearTimeout = k => { timers = timers.filter(t => t.id !== k); };
  };
  const lines = { 7: { start: 10, end: 12 }, 8: { start: 58, end: 60.4 } }, seeks = [], shown = [];
  const put = t => { base = t; since = clock; };
  const au = { playbackRate: 1, paused: true,
    get currentTime() { return this.paused ? base : base + (clock - since) / 1000 * this.playbackRate; },
    set currentTime(t) { put(t); seeks.push(t); piece.moved(); },
    play() { use(); since = clock; this.paused = false; piece.check(); }, pause() { base = this.currentTime; this.paused = true; } };
  const piece = P.create({ au, end: 60, line: k => lines[k], heard: () => [20, 22], jump: t => { step = t; au.currentTime = t; },
    stepped: t => step != null && Math.abs(t - step) < 0.25, play: () => au.play(), changed: on => shown.push(on) });
  return { piece, au, lines, seeks, shown, put,
    /** Plays one line, as the button of the line does. */
    line(k) { step = null; piece.take(k, P.before(lines[k]), P.after(lines[k])); au.play(); },
    go(t) { step = null; au.currentTime = t; },
    step(s) { step = au.currentTime + s; au.currentTime = step; },
    run(seconds) {
      use();
      for (let until = clock + seconds * 1000, tick = clock + 250; clock < until;) {
        const next = timers.sort((a, b) => a.at - b.at)[0], at = Math.min(next ? next.at : Infinity, tick, until);
        clock = at;
        if (next && next.at === at) { timers.shift(); next.act(); } else if (at === tick) { tick += 250; piece.check(); }
      }
      return this.now();
    },
    /** Playing, where, whether it ends by itself, whether it is repeated. */
    now: () => [!au.paused, au.currentTime, piece.bounded, piece.repeating],
    get waiting() { return timers.length; } };
}

function joined(rate = 1) {
  const w = world();
  w.lines[9] = { start: 1, end: 55.7 };
  w.au.playbackRate = rate;
  w.piece.listen(9, [[1, 2], [15, 15.3], [31, 31.5], [55, 55.7]]);
  w.au.play();
  return w;
}

const cases = {
  /** One click hears one subtitle, however far apart its parts. No lead-in from an omitted interval. */
  joined() {
    const speeds = [1, 1.5, 2, 4, 8].map(rate => {
      const w = joined(rate);
      const initial = [w.piece.plays(9), w.piece.partOf(9), w.piece.partOf(7)];
      const stop = w.run(3);
      return { initial, stop, seeks: w.seeks, part: w.piece.partOf(9), waiting: w.waiting };
    });
    const p = joined(); p.run(1.1); p.au.pause();
    const paused = [p.run(15), p.piece.partOf(9)];
    p.au.play(); const finished = p.run(2);
    p.piece.toggle(); const again = [p.run(2.6), p.piece.replay(), [...p.seeks]];
    p.piece.toggle(); const once = p.run(3);
    return { speeds, paused, finished, again, once };
  },
  leaveParts() {
    const line = joined(); line.run(0.9); line.line(7);
    const playing = [line.piece.plays(7), line.piece.partOf(9)];
    const other = joined(); other.run(0.9); other.go(5);
    const typing = joined(); typing.run(0.9); typing.piece.typing();
    const mixed = joined(); mixed.piece.toggle(); mixed.run(1.1); mixed.piece.relisted();
    const done = joined(); done.run(4); done.piece.forgetParts(); done.piece.toggle();
    const fresh = joined(); fresh.run(1.4); fresh.piece.listen(9, [[1, 2], [55, 55.7]]);
    return { playing, line: line.run(3), other: other.run(3), typing: typing.run(3), mixed: mixed.run(3),
      done: done.now(), fresh: fresh.run(2), seeks: fresh.seeks };
  },
  speeds() {
    const w = world(), stops = [1, 2, 4, 8].map(rate => { w.au.playbackRate = rate; w.line(7); return [...w.run(4), w.waiting]; });
    w.line(7); w.piece.toggle(); w.seeks.length = 0;
    const again = [w.run(3)[0], w.seeks.length];
    // Paused, and past the end without a jump being told: it no longer ends, and playing goes on from there.
    const past = world(); past.line(7); past.au.pause(); past.put(20); past.piece.check(); past.au.play();
    const last = world(); last.line(8);
    // Paused in the last stretch: the timer that was set finds it standing still, and none is set again.
    const held = world(); held.line(7); held.run(1.9); held.au.pause();
    return { stops, again, past: past.run(1), end: last.run(4), held: [...held.run(1), held.waiting] };
  },
  /** The line is changed, deleted or no longer listed while it is repeated. */
  repeat() {
    const w = world(); w.line(7); w.piece.toggle(); w.run(2.5);
    const first = [...w.seeks]; w.seeks.length = 0;
    Object.assign(w.lines[7], { start: 10.5, end: 11.5 }); w.run(5);
    const corrected = [...w.seeks]; delete w.lines[7];
    const deleted = [w.run(3), w.shown.at(-1)];
    const c = world(); c.line(7); c.piece.toggle(); c.lines[7].start = 10.5; c.run(2.5); delete c.lines[7]; c.piece.relisted(); c.run(2.5);
    const o = world(); o.line(7); delete o.lines[7]; o.piece.relisted();
    return { first, corrected, deleted, elsewhere: [c.seeks, c.now().slice(2)], once: o.run(5) };
  },
  /** A subtitle too short for a syllable: a moment, not a length. 0.1 s stands for the same start and end. */
  moment() {
    const set = (w, start, length) => { w.lines[7] = { start, end: start + length }; return w; };
    const heard = (start, length) => { const w = set(world(), start, length); w.line(7); return [w.au.currentTime, w.run(6)[1]]; };
    const w = set(world(), 20, 0.1); w.line(7); w.piece.toggle(); w.seeks.length = 0; w.run(5);
    const again = [...w.seeks]; w.seeks.length = 0;
    set(w, 19, 1); w.run(6);
    return { heard: [0.02, 0.1, 0.18, 0.2].map(length => heard(20.1, length)), edges: [heard(0.5, 0.1), heard(59.5, 0.1)], again, corrected: w.seeks };
  },
  /** Moving while a line is played by itself. */
  moves() {
    const back = world(); back.line(7); back.run(0.5); back.step(-3); back.piece.toggle(); back.seeks.length = 0; back.run(10);
    const inside = world(); inside.line(7); inside.run(1.5); inside.step(-1); inside.piece.toggle(); inside.seeks.length = 0; inside.run(5);
    // Played anew, it begins at its own start again, also when that is corrected later.
    const anew = world(); anew.line(7); anew.step(-3); anew.line(7); anew.piece.toggle(); anew.lines[7].start = 11; anew.seeks.length = 0; anew.run(3);
    // A jump that stays with the line does not move its beginning.
    const stays = world(); stays.line(7); stays.piece.toggle(); stays.go(9.6); stays.seeks.length = 0; stays.run(3);
    const at = (t, how = 'go') => { const w = world(); w.line(7); w.piece.toggle(); w.run(1); w[how](t); return w.now().slice(1); };
    return { back: back.seeks, inside: inside.seeks, anew: anew.seeks, stays: stays.seeks, near: at(9.6), before: at(9.5), after: at(12.5), on: at(3, 'step') };
  },
  button() {
    const w = world(), out = {}; w.go(23); w.seeks.length = 0;
    w.piece.toggle(); out.heard = [w.now(), w.run(3), [...w.seeks]];
    w.piece.toggle(); out.off = [w.now().slice(2), w.run(5)[0]];
    const l = world(); l.line(7); l.piece.toggle(); l.piece.toggle(); out.line = [l.now().slice(2), l.run(5)];
    // Ended a moment ago: the same line again. Switched off while it stands still, nothing holds playback any more.
    l.piece.toggle(); out.again = l.now(); l.au.pause(); l.piece.toggle(); out.still = l.now();
    const m = world(); m.line(7); m.run(5); m.go(15); m.piece.toggle(); out.moved = m.now();
    const d = world(); d.line(7); d.run(5); delete d.lines[7]; d.piece.toggle(); out.deleted = d.now();
    // The line had been begun earlier by a step back: so it is when it is heard again.
    const e = world(); e.line(7); e.run(0.5); e.step(-3); e.run(6); e.piece.toggle(); out.early = e.now();
    out.shown = [w.shown, l.shown];
    return out;
  },
  /** A new line is typed while something is played by itself. */
  typing() {
    const line = world(); line.line(7); line.piece.typing();
    const part = world(); part.piece.take(P.PART, 10, 12); part.au.play(); part.piece.typing();
    const round = world(); round.line(7); round.piece.toggle(); round.piece.typing();
    return { line: line.run(5), part: part.run(5), repeated: round.run(5) };
  },
  /** What is typed is about the whole piece once it has been heard to its end. */
  replay() {
    const w = world(); w.line(7); const plain = w.piece.replay(); w.piece.toggle();
    const first = w.piece.replay(); w.run(3); const heard = w.piece.replay(); w.go(30);
    const j = world(); j.go(23); j.piece.toggle();
    return { plain, first, heard, away: w.piece.replay(), just: j.piece.replay() };
  },
  part() {
    const w = world(), out = [w.piece.inPart()]; w.piece.take(P.PART, 10, 12); w.au.play();
    out.push(w.piece.inPart()); w.run(4); out.push(w.now(), w.piece.inPart()); w.go(15); out.push(w.piece.inPart());
    const l = world(); l.line(7); out.push([l.piece.inPart(), l.piece.plays(7), l.piece.plays(8)]); l.au.pause(); out.push(l.piece.plays(7));
    return out;
  },
};
process.stdout.write(JSON.stringify(round(cases[process.argv[2]]())));
