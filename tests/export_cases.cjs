// Several channels in one export: the function from export_wav.js with an invented recording. node export_cases.cjs <case>
const fs = require('node:fs'), path = require('node:path'), SRC = path.join(__dirname, '../scripts/vdr_review/src');
const source = fs.readFileSync(path.join(SRC, 'export_wav.js'), 'utf8'), exporter = require(SRC + '/../bench/exporter.cjs');
const DSP = require(SRC + '/dsp.js'), VDRProject = require(SRC + '/project.js'), start = Date.UTC(2030, 0, 1), rates = { A1: 8000, A2: 16000, A3: 8000 };

const BUTTONS = ['exportRange', 'exportWhole', 'exportAsr', 'exBundle', 'packNow', 'exportVideo'];

/** Exports `seconds` of the channels; `silent` has no recording there, `damaged` a file that cannot be read, `spare` leaves such a channel out, `fails` breaks the delivery, `offset` corrects the clock, `at` is where it begins (ms); `decoders` is how many the page has, `slow` the ms a channel takes for each minute, `cancel` the ms until that button is pressed; `press` names the buttons to press instead; `words` is what is said on a channel there; `sound` is where it is loud [s]. */
async function run(channels, { seconds = 3, silent = '', damaged = '', spare = false, compact = false, fails = false, offset = 0, at = 0, video = false, decoders = 4, slow = {}, cancel = 0, press = null, words = {}, sound = [[2, 3], [7, 8]] } = {}) {
  const said = [], asked = [], delivered = [], busy = [], saved = [], told = [], stores = { made: 0, closed: 0 }, elements = {};
  let history = ['before'], error = null, most = 0;
  // While a video is being made its button to cancel is there, with its own action.
  if (video) elements.exportCancel = { disabled: false, hidden: false, onclick: 'video' };
  const audioEntries = exporter(source, {
    VDRStretch: require(SRC + '/stretch.js'), VDRSrt: require(SRC + '/srt.js'), VDRViewUtil: require(SRC + '/view_util.js'),
    DSP, VDRProject, VDRMedia: {}, CHS: Object.fromEntries(Object.entries(rates).map(([ch, rate]) => [ch, { rate }])),
    S: { identity: 'a'.repeat(64), cls: { audio: { A1: [], A2: [], A3: [] } }, cover: [start, start + at + seconds * 1000] },
    $: id => elements[id] ||= { disabled: false }, decoderLimit: decoders, ofs: () => offset,
    text: (id, key, params) => said.push(key + (params ? ' ' + params.channel + ' ' + params.percent : '')),
    exportHistory: () => history, setExportHistory: list => { history = list; }, manifest: ch => ({ channel: ch }),
    range: { channels: () => channels, times: () => [start + at, start + at + seconds * 1000] }, html: (id, get) => said.push(get()), esc: x => x, errorText: e => e.uiKey || e.message,
    downloadArchive: name => { if (fails) throw new Error('synthetic disk failure'); saved.push(name); }, downloaded: name => told.push(name),
    subtitles: (ch, from, to) => { asked.push([ch, from - start, to - start, stores.made]); return words[ch]; },
    VDRStream: { createStore: ({ audio, collectEnvelopes }) => {
      const ch = Object.keys(audio)[0], rate = rates[ch]; stores.made++; most = Math.max(most, stores.made - stores.closed);
      let covered = 0;
      const levels = collectEnvelopes ? new Uint8Array(seconds * 20) : null;
      return { duration: seconds, channels: { [ch]: { rate, env: levels, sources: [], decoder: [], qa: { gaps: [], overlaps: [], bad: ch === damaged ? [{ file: 'x.dat', reason: 'cut short' }] : [], indexedOnly: false, pending_records: 0 } } },
        readRange: async (_, a, b) => {
          if (slow[ch]) await new Promise(done => setTimeout(done, slow[ch]));
          // The levels are there as far as the sound has been read. Each whole second has its number, to see which samples were kept.
          if (levels && ch !== silent) for (const [from, to] of sound) levels.fill(90, Math.round(Math.min(from, b) * 20), Math.round(Math.min(to, b) * 20));
          const pcm = new Int16Array(Math.round((b - a) * rate)).fill(+ch.slice(1));
          for (let s = Math.ceil(a); s < b; s++) pcm[Math.round((s - a) * rate)] = 100 + s;
          if (ch !== silent) covered += pcm.length;
          return { pcm };
        },
        stats: () => ({}), destroy: () => { stores.closed++; },
        exportCoverage: () => ({ gaps: [], overlaps: [], covered_samples: covered, zero_filled_samples: 0, verified_blocks: [] }) };
    } },
  });
  if (press) { for (const id of press) await elements[id].onclick(); return { saved, told, said, history: history.length }; }
  let given = null;
  if (cancel) setTimeout(() => elements.exportCancel.onclick(), cancel);
  try { await audioEntries(channels, start + at, start + at + seconds * 1000, false, async (entries, check, receipts, missing) => {
    given = [receipts.map(r => [r.channel, (compact ? r.audio_sha256 : r.output_wav_sha256).length]), missing.map(m => [m.channel, m.error.uiKey])];
    busy.push(BUTTONS.every(id => elements[id].disabled)); await check();
    if (fails) throw new Error('synthetic disk failure');
    delivered.push(entries); }, { spare, compact }); }
  catch (e) { error = [e.uiKey || e.message, e.exportChannel || '']; }
  // What was still being decoded must not begin another channel or say anything once the export is over.
  const after = [stores.made, said.length];
  if (cancel || Object.keys(slow).length) await new Promise(done => setTimeout(done, 60));
  const files = await Promise.all((delivered[0] || []).map(async e => [e.name, e.name.endsWith('.wav') ? e.data.size : e.name.endsWith('.srt') ? e.data : JSON.parse(e.data).channel]));
  /** In the copies for transcription: the parts of the recording that were kept, and [second, sample in the copy] of the whole seconds. */
  const kept = await Promise.all((delivered[0] || []).map((e, i, all) => compact && e.name.endsWith('.wav') && [e, JSON.parse(all[i + 1].data).time_map]).filter(Boolean).map(async ([e, { sample_rate, intervals }]) => ({
    parts: intervals.map(part => part.map(x => x / sample_rate)), seconds: [...new Int16Array(await e.data.slice(44).arrayBuffer())].flatMap((x, i) => x >= 100 ? [[x - 100, i]] : []) })));
  const facts = (delivered[0] || []).filter(e => e.name.endsWith('fileAlignment')).map(e => JSON.parse(e.data)).map(a => [a.source_start_utc, a.source_end_utc, a.corrected_start_utc]);
  return { files, facts, kept, given, asked, times: delivered.length, busy, error, said, stores, most, quiet: after[0] === stores.made && after[1] === said.length, history: history.map(h => h.channel || h), free: Object.values(elements).every(e => !e.disabled), ...(video ? { cancel: elements.exportCancel } : {}) };
}
const cases = {
  transcription: () => run(['A1', 'A3', 'A2'], { seconds: 10, compact: true, silent: 'A3' }),
  longTranscription: () => run(['A1', 'A2', 'A3'], { seconds: 108000, compact: true }),
  /** Sound where one reading of a minute ends and the next one begins. */
  cuts: () => run(['A1'], { seconds: 200, compact: true, sound: [[54.2, 55.1], [57.9, 58], [60, 60.1], [111.9, 112.1], [116.2, 118], [168, 168.1], [170.05, 172.2]] }),
  quiet: () => run(['A3'], { seconds: 10, compact: true, silent: 'A3' }),
  unreadable: () => run(['A1', 'A2'], { seconds: 10, compact: true, damaged: 'A2' }),
  stopAnalysis: () => run(['A1', 'A2'], { seconds: 10, compact: true, slow: { A1: 45 }, cancel: 10, decoders: 1 }),
  several: () => run(['A1', 'A2']),
  /** Lines on one of the channels, from a later moment on; the copy for transcription and the results package go without them. */
  words: () => Promise.all([{ at: 500, offset: 37.25 }, { seconds: 10, compact: true }, { spare: true }].map(more => run(['A1', 'A2'], { words: { A2: 'WORDS' }, ...more }))),
  one: () => run(['A2']),
  corrected: () => run(['A2'], { offset: 37.25 }),
  /** From a fraction of a millisecond, as the first record of a recording can begin. */
  fraction: () => run(['A2'], { offset: 0.25, at: 0.6 }),
  /** One of the channels has no recording in the range. */
  silent: () => run(['A1', 'A3'], { silent: 'A3' }),
  /** For the results package: the others go in without it, unless there is none. */
  spared: () => run(['A1', 'A2', 'A3'], { silent: 'A3', damaged: 'A1', spare: true }),
  sparedAll: () => run(['A1', 'A3'], { silent: 'A3', damaged: 'A1', spare: true }),
  sparedFails: () => run(['A1', 'A2'], { spare: true, fails: true }),
  silentAlone: () => run(['A3'], { silent: 'A3' }),
  video: () => run(['A1'], { video: true }),
  failed: () => run(['A1'], { fails: true }),
  /** The buttons in "Export": the range chosen, and the whole recording. */
  buttons: () => run(['A1', 'A2'], { press: ['exportRange', 'exportWhole'] }),
  buttonsFail: async () => [await run(['A3'], { silent: 'A3', press: ['exportRange'] }), await run(['A1'], { fails: true, press: ['exportRange'] })],
  /** Three channels of two and a half minutes, the first the slowest: side by side, and one after the other as with two decoders or fewer. */
  sideBySide: () => Promise.all([4, 3, 2, 1].map(decoders => run(['A1', 'A2', 'A3'], { seconds: 150, slow: { A1: 25 }, decoders }))),
  /** The second one fails long before the first is done. */
  laterFails: () => Promise.all([4, 1].map(decoders => run(['A1', 'A2', 'A3'], { seconds: 150, slow: { A1: 25, A3: 40 }, damaged: 'A2', decoders }))),
  laterSpared: () => Promise.all([4, 1].map(decoders => run(['A1', 'A2', 'A3'], { seconds: 150, slow: { A1: 25 }, damaged: 'A2', spare: true, decoders }))),
  cancelled: () => Promise.all([4, 1].map(decoders => run(['A1', 'A2', 'A3', 'A1', 'A2'], { seconds: 150, slow: { A1: 25, A2: 25, A3: 25 }, cancel: 35, decoders }))),
  /** 30 hours of three channels: refused before anything is decoded. */
  large: () => run(['A1', 'A2', 'A3'], { seconds: 108000 }),
};
cases[process.argv[2]]().then(r => console.log(JSON.stringify(r)));
