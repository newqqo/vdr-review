// 型別檢查用的全域宣告（check_types.js）。只宣告不在檢查範圍內、但受檢檔案會用到的全域名稱；不影響建置。
// Globals for check_types.js: names that checked files use but that come from files outside the check
// (other modules, the Leaflet bundle, the build header). Not part of the build.

// Bundled modules whose own code is not type-checked yet: what they hand out is.
declare const L: any;
declare const DSP: typeof import('../src/dsp.js');
declare const VDRI18n: typeof import('../src/i18n.js');
declare const VDRFuruno: typeof import('../src/furuno.js');
declare const VDRHldb: typeof import('../src/hldb.js');
declare const VDRDm100: typeof import('../src/dm100.js');
declare const VDRVee: typeof import('../src/vee.js');
declare const VDRItu: typeof import('../src/itu.js');
declare const VDRCaseFile: typeof import('../src/case_file.js');
declare const VDRMerge: typeof import('../src/merge.js');
declare const VDRPackage: typeof import('../src/package.js');
declare const VDRProject: typeof import('../src/project.js');
declare const VDRStream: typeof import('../src/stream.js');
declare const VDRPlayer: typeof import('../src/player.js');
declare const VDRMedia: typeof import('../src/media.js');
declare const VDRReport: typeof import('../src/report.js');
declare const ReviewState: typeof import('../src/review_state.js');
declare const VDRUpdate: typeof import('../src/update.js');
declare const VDRLocal: typeof import('../src/local.js');
declare const VDRCharts: typeof import('../src/charts.js');
declare const AISCSV: typeof import('../src/gatehouse.js');
declare const VDRWorkers: typeof import('../src/workers.js');
declare const VDRJobs: typeof import('../src/jobs.js');
declare const VDRSources: typeof import('../src/sources.js');
declare const VDRMp3: typeof import('../src/mp3.js');
declare const Editor: typeof import('../src/editor.js');
// Written by build.py in front of the modules.
declare const BUILD_INFO: { version: string, commit: string, built_at: string, [key: string]: any };
declare const MANUAL: Record<string, string>;
/** Outlines, filled in by VDRWorkers.source(). */
declare const WORKER_SRC: string, HLV_WORKER_SRC: string, INTEGRITY_WORKER_SRC: string;

// Checked modules that also load in Node (module.exports there), so TypeScript sees them as CommonJS, not as globals.
// VDR also hands out what nmea.js, ais.js, conning.js and jrc.js offer. Those four are not declared: a direct use is then found by the check.
declare const VDR: typeof import('../src/vdr.js');
declare const VDRViewUtil: typeof import('../src/view_util.js');
declare const VDRListen: typeof import('../src/listen.js');
declare const VDRHeard: typeof import('../src/heard.js');
declare const VDRLines: typeof import('../src/lines.js');
declare const VDRSpeakers: typeof import('../src/speakers.js');
declare const VDRPiece: typeof import('../src/piece.js');
declare const VDRTyped: typeof import('../src/typed.js');
declare const VDRWaves: typeof import('../src/waves.js');
declare const VDRStretch: typeof import('../src/stretch.js');
declare const VDRSrt: typeof import('../src/srt.js');
declare const VDRTextFiles: typeof import('../src/export_text.js');
declare const VDRHandIn: typeof import('../src/handin.js');
declare const VDRTargets: typeof import('../src/view_targets.js');
declare const VDRValues: typeof import('../src/view_values.js');
declare const VDRAreas: typeof import('../src/areas.js');
declare const VDRNight: typeof import('../src/night.js');
declare const VDRInputs: typeof import('../src/inputs.js');
declare const VDRVesselsView: typeof import('../src/view_vessels.js');
declare const VDRStreamsView: typeof import('../src/view_streams.js');
declare const VDRCoverage: typeof import('../src/view_coverage.js');
declare const VDRClock: typeof import('../src/view_clock.js');
declare const VDRNotes: typeof import('../src/view_notes.js');
declare const VDRSeek: typeof import('../src/view_seek.js');
declare const VDRTrend: typeof import('../src/view_trend.js');
declare const VDRMeasure: typeof import('../src/measure.js');
declare const VDRGauges: typeof import('../src/view_gauges.js');
declare const VDRConningView: typeof import('../src/view_conning.js');
declare const VDRShipView: typeof import('../src/view_ship.js');
declare const VDRMoves: typeof import('../src/view_moves.js');
declare const VDRMp4: typeof import('../src/mp4.js');
declare const VDRStart: typeof import('../src/start.js');

// RegExp.escape is new (2025); callers test for it first.
interface RegExpConstructor { escape?: (text: string) => string }
// So are fromBase64 and toHex.
interface Uint8ArrayConstructor { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> }
interface Uint8Array<TArrayBuffer extends ArrayBufferLike> { toHex?: () => string }

/** Only the file and content ids are shared between preview and load. */
interface VDRRecordingIds {
  /** Inventory with relative paths. */
  identity: string;
  /** Logical records and their channel assignment, independent of folder names. */
  contents: string;
}
interface VDRKnownRecording extends VDRRecordingIds {
  /** The id used to resume work in this browser, resolved on each lookup. */
  recording: string;
}

/** Files classified by the selected reader. Record details vary by recorder. */
interface VDRRecordingFiles {
  audio: Record<string, any[] & { rate?: number }>;
  logs: any[];
  unsupportedLogs: any[];
  channelInfo?: Record<string, any>;
  config?: any;
  screens?: any[];
  screenTexts?: any[];
  events?: any[];
  checks?: any[];
  unread?: any[];
  outsideRoot?: string[];
  skipped?: string[];
  furuno?: any;
  furunoBlocks?: any[];
  hldb?: any;
  dm100?: any;
  itu?: any;
  vee?: any;
  veeDiagnostics?: any[];
  veeSettings?: any[];
}

/** Cached by the screen file's relative path. */
type VDRScreenIndex = Record<string, { size: number, modified: number, sha256: string, frame: any }>;

/** One shared object. The start page may have only a preview, before any review is open. */
interface VDRFolderState {
  cls: VDRRecordingFiles | null;
  cover?: [number, number] | null;
  loading?: boolean;
  identity?: string | null;
  contents?: string | null;
  keptAs?: string;
  indexKey?: string | null;
  indexReuse?: { files: number, computedAt: number } | null;
  indexScreens?: VDRScreenIndex | null;

  csv: ReturnType<typeof AISCSV.merge> | null;
  csvNames: string[];
  csvSources: { file: string, bytes: number, sha256: string }[];
  csvTexts?: { name: string, text: string }[] | null;
  csvZone?: number;
  csvSelection?: number;
  csvFailed?: { name: string, err: unknown }[];
  csvReport?: () => string;
  charts: any[];
  addAis?: () => void;
  addCharts?: (layers: any[], replaced?: any[]) => void;

  logSources?: any[];
  unreadWithin?: (from: number, to: number, offset: number) => any[];
  veeDiagnostics?: any[];
  screens?: any;
  extras?: any;
  inputs?: any;
  streams?: any;
  jrcConfig?: any;
  jrcEvents?: any;
  jrcChecks?: any;
  raw?: any[];
  conning?: any;
  aisTexts?: any[];
  fixChanges?: any[];
  skippedChannels?: string[];
  refresh?: (channel: string, changed?: number[]) => void;
  refreshDigitalWindow?: (start: number, end: number) => void;
  digitalMarks?: number[];
  digitalMarkText?: (index: number) => string;
  eventMarks?: number[];
  eventMarkGroups?: ('conn' | 'alert')[];
  eventMarkText?: (index: number) => string;
}

/** The main window requires all three ids, including the key chosen for saving progress. */
type VDRLoadedFolder = VDRFolderState & VDRRecordingIds & { keptAs: string };

/**
 * What app.js passes to every view's create(): page helpers, the loaded window and the shared clock.
 * Values that change while reviewing (time zone, clock correction, the editor) are functions, read when used.
 */
interface VDRViewContext {
  /** document.getElementById */
  $: (id: string) => any;
  /** Translated app text (appui.*). */
  tr: (key: string, params?: object) => string;
  /** HTML-escape a value. */
  esc: (value: any) => string;
  /** Set innerHTML from render() and render again after a language change. */
  html: (id: string, render: () => string) => void;
  /** Set translated text (appui.key, or the full key) that follows language changes. */
  text: (id: string, key: string, params?: object, fullKey?: boolean) => void;
  /** Set literal text. */
  rawText: (id: string, value: string) => void;
  errorText: (error: any) => string;
  /** The reason with the file it is about; the first three of a list of files. */
  fileError: (path: string, error: any) => string;
  firstFiles: (files: { path: string }[]) => string;
  uiError: (key: string, params?: object) => Error;
  /** Collapsed ⓘ note. */
  infoNote: (text: string) => string;
  /** Local date and time in the display time zone. */
  fmtDT: (ms: number) => string;
  fmtDTAt: (ms: number, zone: number) => string;
  /** Local clock (hh:mm:ss.s) of a UTC second. */
  fmtClock: (utcSec: number) => string;
  sourceLabel: (port: any) => string;
  screenLabel: (frame: any) => string;
  confText: (config: any) => string;
  chLabel: (channel: string, rate?: number, full?: boolean, bare?: boolean) => string;
  chInputs: (channel: string) => number[];
  /** State of the loaded folder (classified files, streams, screens, CSV ...). */
  S: VDRLoadedFolder;
  /** Audio channels of the loaded window. */
  CHS: Record<string, any>;
  /** Loaded window in UTC ms (W0, W1) and seconds (T0, DUR). */
  W0: number;
  W1: number;
  T0: number;
  DUR: number;
  /** Case name used in file names. */
  NAME: string;
  /** The time of the accident given on the first page (UTC ms), null without one. A fixed moment, like the times of the instruments. */
  incident: number | null;
  /** Display time zone in seconds. */
  tz: () => number;
  /** Recording clock correction in seconds and its stated basis. */
  ofs: () => number;
  ofsBasis: () => string;
  /** The corrected time (UTC s) at a place in the recording, given in seconds from its start, and the place of a corrected time. */
  timeAt: (place: number) => number;
  placeOf: (utc: number) => number;
  /** Corrected review window in UTC ms. */
  reviewStart: () => number;
  reviewEnd: () => number;
  /** Corrected playback time in UTC seconds. */
  tNow: () => number;
  /** UTC ms of a UTC second, rounding only floating-point noise. */
  queryMs: (t: number) => number;
  /** Seek playback to a corrected UTC ms. */
  seekReport: (ms: number) => void;
  /** Start continuous playback ten seconds before an event in corrected UTC ms. */
  playBefore: (ms: number) => void;
  /** The transcript editor, once created (null before). */
  editor: () => any;
  /** Mark the case as changed. */
  saveExtra: (changed?: boolean) => void;
  /** Open and scroll to a panel. */
  reveal: (id: string) => void;
}
