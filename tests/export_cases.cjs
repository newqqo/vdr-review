// Several channels in one export: the function from export_wav.js with an invented recording. node export_cases.cjs <case>
const fs = require('node:fs'), path = require('node:path'), SRC = path.join(__dirname, '../scripts/vdr_review/src');
const source = fs.readFileSync(path.join(SRC, 'export_wav.js'), 'utf8');
const body = source.slice(source.indexOf('  let exportBusy = false;'), source.indexOf('  return { downloadArchive, bundleEntries'));
const DSP = require(SRC + '/dsp.js'), VDRProject = require(SRC + '/project.js'), start = Date.UTC(2030, 0, 1), rates = { A1: 8000, A2: 16000, A3: 8000 };

const BUTTONS = ['exportRange', 'exportWhole', 'exBundle', 'packNow', 'exportVideo'];

/** Exports `seconds` of the channels; `silent` has no recording there, `damaged` a file that cannot be read, `spare` leaves such a channel out, `fails` breaks the delivery, `offset` corrects the clock, `at` is where it begins (ms); `decoders` is how many the page has, `slow` the ms a channel takes for each minute, `cancel` the ms until that button is pressed; `press` names the buttons to press instead. */
async function run(channels, { seconds = 3, silent = '', damaged = '', spare = false, fails = false, offset = 0, at = 0, video = false, decoders = 4, slow = {}, cancel = 0, press = null } = {}) {
  const said = [], delivered = [], busy = [], saved = [], told = [], stores = { made: 0, closed: 0 }, elements = {};
  let history = ['before'], error = null, most = 0;
  // While a video is being made its button to cancel is there, with its own action.
  if (video) elements.exportCancel = { disabled: false, hidden: false, onclick: 'video' };
  const env = {
    DSP, VDRProject, VDRMedia: {}, NAME: 'SYNTHETIC', BUILD_INFO: {}, CHS: Object.fromEntries(Object.entries(rates).map(([ch, rate]) => [ch, { rate }])),
    S: { identity: 'a'.repeat(64), cls: { audio: { A1: [], A2: [], A3: [] } }, cover: [start, start + at + seconds * 1000] },
    $: id => elements[id] ||= { disabled: false }, au: { pause() {} }, clearArchive() {}, decodeChannel() {}, decoderLimit: decoders, saveExtra() {}, tz: () => 0, ofs: () => offset, ofsBasis: () => '',
    text: (id, key, params) => said.push(key + (params ? ' ' + params.channel + ' ' + params.percent : '')), tr: key => key,
    uiError: key => Object.assign(new Error(key), { uiKey: key }), fmtDT: t => new Date(t).toISOString().slice(0, 23).replace('T', ' ').replace('.000', ''),
    exportHistory: () => history, setExportHistory: list => { history = list; }, manifest: ch => ({ channel: ch }),
    range: { channels: () => channels, times: () => [start + at, start + at + seconds * 1000] }, html: (id, get) => said.push(get()), esc: x => x, errorText: e => e.uiKey || e.message,
    downloadArchive: name => { if (fails) throw new Error('synthetic disk failure'); saved.push(name); }, downloaded: name => told.push(name),
    VDRStream: { createStore: ({ audio }) => {
      const ch = Object.keys(audio)[0], rate = rates[ch]; stores.made++; most = Math.max(most, stores.made - stores.closed);
      return { channels: { [ch]: { rate, sources: [], decoder: [], qa: { gaps: [], overlaps: [], bad: ch === damaged ? [{ file: 'x.dat', reason: 'cut short' }] : [], indexedOnly: false, pending_records: 0 } } },
        readRange: async (_, a, b) => (slow[ch] && await new Promise(done => setTimeout(done, slow[ch])), { pcm: new Int16Array(Math.round((b - a) * rate)).fill(+ch.slice(1)) }), stats: () => ({}), destroy: () => { stores.closed++; },
        exportCoverage: () => ({ gaps: [], overlaps: [], covered_samples: ch === silent ? 0 : seconds * rate, zero_filled_samples: 0, verified_blocks: [] }) };
    } },
  };
  const audioEntries = new Function(...Object.keys(env), body + '\nreturn audioEntries;')(...Object.values(env));
  if (press) { for (const id of press) await elements[id].onclick(); return { saved, told, said, history: history.length }; }
  let given = null;
  if (cancel) setTimeout(() => elements.exportCancel.onclick(), cancel);
  try { await audioEntries(channels, start + at, start + at + seconds * 1000, false, async (entries, check, receipts, missing) => {
    given = [receipts.map(r => [r.channel, r.output_wav_sha256.length]), missing.map(m => [m.channel, m.error.uiKey])];
    busy.push(BUTTONS.every(id => elements[id].disabled)); await check();
    if (fails) throw new Error('synthetic disk failure');
    delivered.push(entries); }, spare); }
  catch (e) { error = [e.uiKey || e.message, e.exportChannel || '']; }
  // What was still being decoded must not begin another channel or say anything once the export is over.
  const after = [stores.made, said.length];
  if (cancel || Object.keys(slow).length) await new Promise(done => setTimeout(done, 60));
  const files = await Promise.all((delivered[0] || []).map(async e => [e.name, e.name.endsWith('.wav') ? e.data.size : JSON.parse(e.data).channel]));
  const facts = (delivered[0] || []).filter(e => e.name.endsWith('fileAlignment')).map(e => JSON.parse(e.data)).map(a => [a.source_start_utc, a.source_end_utc, a.corrected_start_utc]);
  return { files, facts, given, times: delivered.length, busy, error, said, stores, most, quiet: after[0] === stores.made && after[1] === said.length, history: history.map(h => h.channel || h), free: Object.values(elements).every(e => !e.disabled), ...(video ? { cancel: elements.exportCancel } : {}) };
}
const cases = {
  several: () => run(['A1', 'A2']),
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
