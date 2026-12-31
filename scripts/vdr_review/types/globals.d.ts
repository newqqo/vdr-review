// 型別檢查用的全域宣告（check_types.js）：受檢檔案會用到、但不是來自 src/ 模組的全域名稱，與共用的型別；不影響建置。
// Globals for check_types.js that come from no module of src/ (the Leaflet bundle, the build header), and shared types.
// The modules are declared by check_types.js itself. Not part of the build.
declare const L: any;
// Written by build.py in front of the modules.
declare const BUILD_INFO: { version: string, commit: string, built_at: string, [key: string]: any };
declare const MANUAL: Record<string, string>;
/** Outlines, filled in by VDRWorkers.source(). */
declare const WORKER_SRC: string, HLV_WORKER_SRC: string, INTEGRITY_WORKER_SRC: string;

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
  indexReuse?: { files: number, computedAt: number, identity: string | null } | null;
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

/** Where a ship is at a moment. `row`: her last report by then, `age` ms ago; `between`: worked out between two reports, not reported. */
/** `heading`: the way her symbol points; `hull`: the way her hull lies, where it is known, and `byCog`: whether that is her course over the ground. */
interface VDRShipPlace { row: any[], age: number, faded: boolean, lat: number, lon: number, heading: number | null, hull: number | null, byCog: boolean, between: boolean }
/** What the map and the table of the ships are given when AIS files are played without a recording (ships.js): the ships move on between their reports, and the own ship is one of them. */
interface VDRFleet {
  shipAt: (track: any[][], ms: number) => VDRShipPlace | null;
  /** A track in the pieces over which the place of the ship is known. */
  pieces: (way: any[][]) => any[][][];
  sizeOf: (mmsi: string) => { A: number, B: number, C: number, D: number } | null;
  /** Whether a ship is to stand in the table. */
  wanted: (mmsi: string) => boolean;
  /** What a saved picture is called. */
  name: () => string;
}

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
