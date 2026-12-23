// 型別檢查用的全域宣告（check_types.js）。只宣告不在檢查範圍內、但受檢檔案會用到的全域名稱；不影響建置。
// Globals for check_types.js: names that checked files use but that come from files outside the check
// (other modules, the Leaflet bundle, the build header). Not part of the build.

// Bundled modules that are not type-checked yet.
declare const L: any;
declare const DSP: any;
declare const VDR: any;
declare const VDRI18n: any;
declare const VDRFuruno: any;
declare const VDRHldb: any;
declare const VDRDm100: any;
declare const VDRVee: any;
declare const VDRItu: any;
declare const VDRProject: any;
declare const VDRStream: any;
declare const VDRMedia: any;
declare const VDRReport: any;
declare const ReviewState: any;
// Written by build.py in front of the modules.
declare const BUILD_INFO: { version: string, commit: string, built_at: string, [key: string]: any };

// Checked modules that also load in Node (module.exports there), so TypeScript sees them as CommonJS, not as globals.
declare const VDRViewUtil: typeof import('../src/view_util.js');
declare const VDRListen: typeof import('../src/listen.js');
declare const VDRHeard: typeof import('../src/heard.js');
declare const VDRTargets: typeof import('../src/view_targets.js');
declare const VDRValues: typeof import('../src/view_values.js');
declare const VDRAreas: typeof import('../src/areas.js');
declare const VDRNight: typeof import('../src/night.js');
declare const VDRInputs: typeof import('../src/inputs.js');
declare const VDRVesselsView: typeof import('../src/view_vessels.js');
declare const VDRStreamsView: typeof import('../src/view_streams.js');
declare const VDRCoverage: typeof import('../src/view_coverage.js');
declare const VDRTrend: typeof import('../src/view_trend.js');
declare const VDRMeasure: typeof import('../src/measure.js');
declare const VDRGauges: typeof import('../src/view_gauges.js');
declare const VDRMoves: typeof import('../src/view_moves.js');
declare const VDRMp4: typeof import('../src/mp4.js');

// RegExp.escape is new (2025); callers test for it first.
interface RegExpConstructor { escape?: (text: string) => string }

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
  S: any;
  /** Audio channels of the loaded window. */
  CHS: Record<string, any>;
  /** Loaded window in UTC ms (W0, W1) and seconds (T0, DUR). */
  W0: number;
  W1: number;
  T0: number;
  DUR: number;
  /** Case name used in file names. */
  NAME: string;
  /** Display time zone in seconds. */
  tz: () => number;
  /** Recording clock correction in seconds and its stated basis. */
  ofs: () => number;
  ofsBasis: () => string;
  /** Corrected review window in UTC ms. */
  reviewStart: () => number;
  reviewEnd: () => number;
  /** Corrected playback time in UTC seconds. */
  tNow: () => number;
  /** UTC ms of a UTC second, rounding only floating-point noise. */
  queryMs: (t: number) => number;
  /** Seek playback to a corrected UTC ms. */
  seekReport: (ms: number) => void;
  /** The transcript editor, once created (null before). */
  editor: () => any;
  /** Mark the case as changed. */
  saveExtra: (changed?: boolean) => void;
  /** Open and scroll to a panel. */
  reveal: (id: string) => void;
}
