'use strict';
// Fixed Node entry point for test_vdr_typed.py: which time a typed line gets (typed.js), told what happens and without a page. Invented sound.
const path = require('node:path');
const T = require(path.resolve(__dirname, '../scripts/vdr_review/src/typed.js'));
const RATE = 20;
/** Speech in the given ranges of seconds: its loudness changes all the time. low: a voice below the usual level. */
function sound(length, ranges, low = false) {
  const env = new Uint8Array(length * RATE);
  for (const [a, b] of ranges) for (let k = Math.round(a * RATE), end = Math.round(b * RATE); k < end; k++) env[k] = low ? 40 + k % 10 : k % 5 < 2 ? 160 : 200;
  return env;
}
/** Somebody at the desk: listens, goes back, types. The first channel is heard and typed on until told otherwise. */
function desk(channels, { end = 120, low = false, held = false, steps = { mode: 'all', at: () => null, before: () => null } } = {}) {
  const names = Object.keys(channels), env = Object.fromEntries(names.map(ch => [ch, sound(end, channels[ch], low)])), state = Object.fromEntries(names.map(ch => [ch, []]));
  let at = 0, playing = false, heard = [names[0]], chosen = names[0], uid = 1, loop = null, entry = null, open = null, picked = held;
  const undone = [];
  const times = T.create({ channels: () => heard, channel: () => chosen, held: () => picked, lines: ch => state[ch], nextId: () => uid, sound: ch => ({ env: env[ch] }), rate: RATE, end,
    now: () => at, playing: () => playing, replay: () => loop, steps });
  const find = text => names.flatMap(ch => state[ch].map(c => ({ ch, c }))).find(x => x.c.text === text);
  const me = {
    times,
    // The player tells the position four times a second.
    play(to, stop = true) { playing = true; if (entry) entry.resumed = true; while (at < to) { at = Math.min(to, at + 0.25); times.reached(at); } playing = !stop; return me; },
    jump(to) { me.enter(); at = to; times.went(to); return me; },
    back(by) { at = Math.max(0, at - by); if (entry) entry.resumed = true; times.went(at, true, entry); return me; },
    hear(...chs) { heard = chs; if (!chs.includes(chosen)) chosen = chs[0]; times.hearing(); return me; },
    on(ch) { chosen = ch; return me; },
    /** The channel of the very next line. */
    pick(ch) { chosen = ch; picked = true; return me; },
    again(from, to) { loop = to == null ? null : { from, to }; return me; },
    type(text, same = false) {
      if (entry) { open.text = text; times.more(entry, open); return me; }
      open = { id: uid++, start: 0, end: 0, text, ovl: false };
      entry = times.open(open, undefined, same); undone.push(entry.undo);
      return me;
    },
    enter() { if (entry) { times.finish(entry, open); picked = held; } entry = open = null; return me; },
    /** Typing pauses with the line still open. */
    rest() { if (entry) times.settle(entry); return me; },
    // A click on a line goes to its start.
    remove(text, click = true) {
      const { ch, c } = find(text);
      if (click) me.jump(c.start);
      undone.push({ ch, stretch: times.keep(ch), data: state[ch].map(x => ({ ...x })) });
      times.deleting(c, ch); state[ch] = state[ch].filter(x => x !== c);
      return me;
    },
    say(text, same) { return me.type(text, same).enter(); },
    move(text, to) { const { ch, c } = find(text); undone.push(times.move(c, ch, to)); return me; },
    atOnce(text) { const { ch, c } = find(text); undone.push(times.overlap(c, ch, entry?.id)); return me; },
    undo() {
      const u = undone.pop();
      entry = open = null;
      if (u.added) state[u.ch] = state[u.ch].filter(c => c.id !== u.added); else state[u.ch] = u.data;
      for (const [ch, was] of u.related || []) state[ch] = was;
      times.restore(u);
      return me;
    },
    next: () => round(times.next() ?? null),
    lines: () => round(Object.fromEntries(names.filter(ch => state[ch].length).map(ch => [ch, state[ch].map(c => [c.text, c.start, c.end, ...(c.ovl ? ['at once'] : [])])]))),
  };
  return me;
}
const round = v => JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 100) / 100 : x));
const THREE = [[10, 12], [20, 22], [30, 32]];

const cases = {
  turns() {
    const d = desk({ A: [[10, 12], [13.5, 14.5]] }).play(15), shown = d.next();
    const one = d.say('Hard to port').lines(), two = d.say('Hard to port, sir').lines(), three = d.say('Aye').lines();
    return { shown, one, two, three, undone: [d.undo().lines(), d.undo().lines(), d.undo().lines()] };
  },
  further() {
    const d = desk({ A: [[10, 12], [20, 21]] }).play(12.5).say('Steady').play(21.5), shown = d.next(), lines = d.say('Midships').lines();
    // Where nothing was said the line begins where the sound stands, and ends with it while it runs on.
    const quiet = d.jump(40).type('Q').play(45).type('Quiet').enter().lines();
    return { shown, lines, quiet };
  },
  back() {
    const went = by => { const d = desk({ A: THREE }).play(33).back(by); return [d.next(), d.say('one').lines().A]; };
    const both = desk({ A: THREE }).play(33).back(24).say('Hard to starboard').say('Starboard twenty now').lines();
    // Only the beginning of the second turn was heard the time before: it is not guessed.
    return { last: went(4), second: went(14), both, part: desk({ A: THREE }).play(20.2).back(2.2).next() };
  },
  fromMemory() {
    // Heard to the end, then back to the first of them, and all of it written down before playing on.
    const three = desk({ A: THREE }).play(33).back(24).say('Hard to starboard').say('Starboard twenty now').say('Midships now please').lines();
    // An answer that came at once, with no pause before it: the third line shows that the first two share one run of sound.
    const d = desk({ A: [[10, 13.4], [15, 16.4]] }).play(17).back(8).say('Port ten, please').say('Port ten, yes sir'), two = d.lines(), all = d.say('Midships now').lines(), undone = d.undo().lines();
    // One run of sound, and as many lines as were said in it.
    const run = desk({ A: [[10, 13.4]] }).play(14).back(5).say('Port ten, please').say('Port ten, yes sir').lines();
    // What has a line from before is not given to another one.
    const between = desk({ A: [[10, 12], [16, 18], [22, 24]] }).play(18.5).say('second').play(25).back(16).say('first').say('third').lines();
    // On two channels heard together: the line on the other one is looked for after those written down on the first.
    const channels = desk({ C: [[4, 8], [10, 14]], A: [[20, 22]] }).hear('C', 'A').play(22.6).back(21).say('Calling you').say('Go ahead please').on('A').say('Dead slow').lines();
    return { three, two, all, undone, run, between, channels };
  },
  begun() {
    // Stopped as somebody else began to speak, then back: two lines for the two sentences heard before that.
    const next = desk({ A: [[10, 11.5], [12, 13], [14, 16]] }).play(14.5).back(6).say('What is your heading?').say('Two three zero').lines();
    // Only one was heard to the end: the second line is about the answer that was beginning.
    const answer = desk({ A: [[10, 11.75], [12.25, 13.5]] }).play(12.75).back(4).say('Port fifteen, easy now').say('Port fifteen, sir').lines();
    // A short last word belongs to the line when it was heard, and to somebody else when the sound was stopped in it.
    const word = desk({ A: [[10, 11], [11.5, 11.9]] }).play(13).back(5).say('Port ten').lines(), stopped = desk({ A: [[10, 11], [11.5, 11.9]] }).play(11.8).back(4).say('Port ten').lines();
    // Two voices at once on the order, marked as such after the second line was typed or while it is typed: they need the order only.
    const order = () => desk({ A: [[10, 11.75], [12.25, 15]] }).play(12.75).back(3).say('Port fifteen, easy now');
    const after = order().say('A boat ahead').atOnce('A boat ahead'), marked = after.lines(), apart = after.atOnce('A boat ahead').lines(), open = order().type('A boat ahead').atOnce('A boat ahead').enter().lines();
    return { next, answer, word, stopped, marked, apart, open };
  },
  // Listened further on before, then back to a question and its answer, one line after the other: as if nothing had been heard further on.
  beyond() {
    const type = (d, asked, stop, on) => d.jump(8).play(stop).back(3).say(asked).play(on).say('Yes, I see it.').lines().A.map(c => c.slice(1));
    const both = (sound, ...rest) => [type(desk({ A: sound }), ...rest), type(desk({ A: sound }).jump(8).play(22), ...rest)];
    // Stopped as the answer began, and typed again before it was over; and an answer so soon after the question that both may be one line.
    return { begun: both([[10, 10.9], [12.2, 14.85], [15.2, 16.6]], 'Captain, can you see it?', 13, 14), soon: both([[10, 11], [11.75, 13.25], [19, 20.5]], 'Message one?', 13, 13.7) };
  },
  heardAgain() {
    // Speech that has a line already is passed over, and what sounded since comes first.
    const d = desk({ A: THREE }).play(12.5).say('first').play(33).say('third').back(17.5), shown = d.next();
    return { shown, lines: d.play(22.5).say('second').lines() };
  },
  // Begun, then back to hear the words again, and finished after that.
  stepped() {
    const two = { A: [[10, 12], [14, 15.5]] }, begin = () => desk(two).play(16).type('Hard to');
    const d = begin(), begun = d.lines(), lines = d.back(6).play(12.6).type('Hard to starboard').enter().lines(), next = d.say('Starboard, sir').lines(), undone = d.undo().undo().lines();
    // Only a word at the end was heard again: the line is about the same as before.
    const end = begin().back(1).play(16).type('Hard to starboard').enter().lines();
    return { begun, lines, next, undone, end };
  },
  // Begun too early, before anything new was said, and listened on: it is about what came then, and the line before keeps its own.
  early() {
    const d = desk({ A: [[10, 12], [14, 15.5]] }).play(12.5).say('Hard to starboard').type('St'), begun = d.lines();
    return { begun, lines: d.play(16).type('Starboard, sir').enter().lines() };
  },
  // Lines stay in the order of their times when one between them goes.
  order() {
    const begin = () => desk({ A: [[10, 12], [13, 14], [15, 17]], B: [] }).hear('A', 'B').play(14.3).say('Aye').jump(9).play(18.5).say('Hard to starboard').type('Ocean'), all = begin().lines();
    return { all, deleted: begin().undo().lines(), moved: begin().enter().move('Ocean', 'B').lines().A };
  },
  // While typing pauses the lines already have the times that Enter gives.
  rests() {
    const two = () => desk({ A: [[10, 12], [13.5, 14.5]] }).play(15), first = () => two().type('Hard to port'), second = () => first().enter().type('Aye');
    const of = d => { const open = d.lines(), rest = d.rest().lines(), more = d.rest().lines(); return { open, rest, more, done: d.enter().lines() }; };
    // Where nothing was said there is nothing to share. A line can be taken back after a pause as before.
    const quiet = desk({ A: [] }).play(5).type('Quiet').play(9).rest(), undone = second().rest().undo().lines();
    return { first: of(first()), second: of(second()), quiet: quiet.lines(), undone };
  },
  // What nobody said does not count for how long a text is: who speaks, with a colon at the beginning, and notes in brackets.
  unsaid() {
    const given = text => desk({ A: [[10, 11], [13.5, 14.3]] }).play(15).say(text).lines().A[0].slice(1);
    return Object.fromEntries(['Aye', 'Captain: Aye', '船長：Aye', 'Aye (all right, carry on as you are)', 'Aye（知道了，照這樣走）', '(alarm bell)', 'All right, carry on as you are', 'At 12:30 we had it all'].map(t => [t, given(t)]));
  },
  // Deleted and typed anew where it was, with nothing played: the same time, whatever else was said near it.
  anew() {
    const three = () => desk({ A: THREE }).play(12.5).say('first').play(22.5).say('secnd').play(33).say('third');
    const d = three().remove('secnd'), shown = d.next(), lines = d.say('second').lines(), undone = d.undo().next(), back = d.undo().lines(), again = d.next();
    // One letter typed and taken out again; the sound played on with the line open.
    const letter = three().remove('secnd').type('s').undo().say('second').lines(), on = three().remove('first').type('fi').play(23).type('first line').enter().lines();
    // Two lines for the same speech share it by their lengths.
    const shared = () => desk({ A: [[10, 14]] }).play(15).say('Hard to port').say('Stop'), split = [shared().lines(), shared().remove('Stop').say('Stop engine now').lines()];
    // A shorter text leaves more to the line before it; taken back, that one is as it was.
    const parts = () => desk({ A: [[10, 11.5], [12, 13.4], [14, 15.6]] }).play(16).say('Steady now').say('Steady as she goes now').remove('Steady as she goes now', false), shorter = () => parts().say('No');
    const moved = [parts().lines(), shorter().lines(), shorter().undo().lines()];
    // A line for something else after it, with nothing played either.
    const next = three().remove('secnd').say('second').say('fourth').lines();
    // Played since, or the sound stands somewhere else: as for any other line.
    const played = three().remove('secnd').play(22.5).say('second').lines(), away = three().remove('secnd').jump(33).next(), far = [three().next(), three().remove('first', false).next()];
    return { shown, lines, undone, back, again, letter, on, split, moved, next, played, away, far };
  },
  // Typed on the wrong channel, deleted, and typed anew on the one picked for it.
  anewThere() {
    const both = () => desk({ A: [[30, 32]], B: [[10, 12], [20, 22]] }).hear('A', 'B').play(12.5).say('first').play(22.5).say('second'), d = both().remove('first');
    const same = [d.times.goesTo(), d.next()], picked = both().remove('first').pick('A').say('first').lines();
    // That channel is not heard any more.
    const unheard = both().remove('first').hear('A');
    return { same, picked, unheard: [unheard.times.goesTo(), unheard.next()] };
  },
  long() {
    // One run of sound without a pause: typed in the middle of it, and again at its end.
    const d = desk({ A: [[10, 30]] }).play(16).say('first part').play(26);
    return { lines: d.say('second part').lines(), undone: d.undo().lines() };
  },
  live() {
    const d = desk({ A: [[10, 12], [12.4, 13], [20, 22]] }).play(12.2, false).say('Steer zero nine zero').play(22.5, false).say('Zero nine zero');
    return d.lines();
  },
  low() { return desk({ A: [[10, 12]] }, { low: true }).play(13).say('hardly heard').lines(); },
  channels() {
    // Both heard: each line is about its own channel.
    const both = desk({ A: [[10, 12]], B: [[13, 14]] }).hear('A', 'B').play(15).say('on the bridge').on('B').say('on the radio').lines();
    // Changed to the other one with nothing played: what was just said, as it sounds there.
    const changed = desk({ A: [[10, 12]], B: [[10.3, 12.2]] }).play(13).hear('B').say('there').lines();
    // Only on the first: its time all the same. With a line there already, the next one is about what comes.
    const nothing = desk({ A: [[10, 12]], B: [[20, 21]] }).play(13).hear('B').say('there').lines();
    const typed = desk({ A: [[10, 12]], B: [[20, 21]] }).play(13).say('here').hear('B').play(22).say('there').lines();
    // Away and back with nothing played: as if never left.
    const back = desk({ A: [[10, 12], [13.5, 14.5]], B: [] }).play(15).say('one').hear('B').hear('A').say('two').lines();
    return { both, changed, nothing, typed, back };
  },
  whose() {
    const two = (A, C, more) => desk({ A, C }, more).hear('A', 'C'), where = d => [d.times.goesTo(), d.next()];
    // Nobody spoke on the channel chosen.
    const other = two([], [[10, 13.5], [14.5, 17]]).play(18), shown = where(other), lines = other.say('Synthetic Alpha, harbour control').say('Harbour control, go ahead').lines();
    const picked = where(two([], [[10, 12]], { held: true }).play(13));
    const both = where(two([[10, 12]], [[13, 15]]).play(16)), nobody = where(two([], []).play(16));
    // Listened on after a line, and somebody spoke on the other one; both heard before the line was typed.
    const since = where(two([[10, 12]], [[14, 16]]).play(13).say('Hard to port').play(17)), before = where(two([[10, 12]], [[14, 16]]).play(17).say('Hard to port'));
    // The bridge hears the radio too: what was typed there is typed.
    const heard = two([[10, 12], [40, 41]], [[10, 12]]).play(13).say('Harbour control'), same = [where(heard.play(30)), where(heard.play(42))];
    // The radio chosen, and somebody on the bridge.
    const radio = two([[10, 12], [20, 22]], [[10, 12]]).on('C').play(13).say('Harbour control').play(23), bridge = radio.say('Midships').lines();
    const three = (A, B, C) => where(desk({ A, B, C }).hear('A', 'B', 'C').play(18));
    return { shown, lines, picked, both, nobody, since, before, same, bridge, last: three([], [[10, 12]], [[14, 16]]), first: three([], [[14, 16]], [[14.1, 16.2]]) };
  },
  moved() {
    const d = desk({ A: [[10, 12], [13.5, 14.5]], B: [[13, 15]] }).hear('A', 'B').play(16).say('Port twenty').say('Good morning'), wrong = d.lines();
    const right = d.move('Good morning', 'B').lines(), next = d.on('B').say('Morning').lines();
    return { wrong, right, next, undone: d.undo().undo().lines() };
  },
  atOnce() {
    const d = desk({ A: [[10, 14]] }).play(15).say('Hard to port').say('Stop engine'), shared = d.lines();
    const on = d.atOnce('Stop engine').lines(), off = d.atOnce('Stop engine').lines();
    const two = desk({ A: [[10, 12]], B: [[10.5, 12.5]] }).hear('A', 'B').play(13).say('here').on('B').say('there').atOnce('there').lines();
    return { shared, on, off, two, undone: d.undo().undo().lines() };
  },
  readback() {
    // Said with the line it repeats: they share its time, also after more has been heard.
    return desk({ A: [[10, 14], [30, 31]] }).play(15).say('Port ten').say('Port ten, sir', true).lines();
  },
  pieces() {
    const part = { from: 9.5, to: 14.8, first: 10, last: 14.5 }, steps = { mode: 'parts', at: () => part, before: () => null };
    const after = desk({ A: [[10, 12], [13.5, 14.5], [20, 21]] }, { steps }).play(14.8).back(3).say('whole part').lines();
    const loop = desk({ A: [[10, 12], [20, 22]] }).play(23).again(9.5, 12.5).say('that piece').lines();
    const silent = desk({ A: [] }).play(23).again(9.5, 12.5).say('nothing found there').lines();
    return { after, loop, silent };
  },
  life() {
    const d = desk({ A: [[10, 12], [13.5, 14.5]], B: [[10, 12]] }), seen = [d.times.changed(), d.times.latest];
    d.play(15).say('before');
    const { ch, id } = d.times.latest, turn = round(d.times.lastTurn());
    d.times.forget();
    const other = desk({ A: [[10, 12]] }).play(13);
    // Another case has other lines; a second desk knows nothing of the first.
    return { seen, latest: [ch, id], turn, forgotten: d.times.latest, after: d.say('after').lines(), other: other.say('own').lines() };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
