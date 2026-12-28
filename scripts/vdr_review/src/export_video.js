// @ts-check
// 把一段時間存成影片（MP4）：正在顯示的雷達／ECDIS 畫面、AIS 船位圖、校正後時間、船況、逐字稿與聽到的聲音。全部在這台電腦上由瀏覽器的 WebCodecs 編碼。
// Saves a stretch of time as a video (MP4): the radar and ECDIS screens in view, an AIS plot, the corrected clock, the ship's state, the transcript and the
// sound being heard. A presentation of the recording, encoded on this computer by the browser's WebCodecs; recorded pictures are only scaled, never drawn on.
const VDRExportVideo = (() => {
'use strict';
/** Full HD, four pictures a second (screens change every second at most), at most ten minutes. */
const WIDTH = 1920, HEIGHT = 1080, FPS = 4, LONGEST = 600, KEY_EVERY = 5 * FPS, RATE = 48000, PIECE = 60;
const VIDEO = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'], SOUND = /** @type {const} */ ([['aac', 'mp4a.40.2'], ['opus', 'opus']]);
const HEAD = 76, FOOT = 34, SIDE = 400, PAD = 24, CAPTION = 34;
/** A line stays in view for 15 s after it was said, at most the four latest. */
const STAY = 15, LINES = 4;
/** The AIS plot: north up around the own ship, one of these radii in nautical miles, 6-minute vectors, the own track of the last half hour. */
const RADII = [0.25, 0.5, 0.75, 1.5, 3, 6, 12], VECTOR = 6, TRACK = 1800000, PLOT = 460;
const COLOR = { back: '#0b1a26', panel: '#132f43', text: '#ffffff', soft: '#9fb4c2', faint: '#8aa2b1', accent: '#7fd6c2', line: '#2c4d63', other: '#ffb454' };
const FONT = 'system-ui, "Segoe UI", "Microsoft JhengHei", sans-serif', MONO = 'Consolas, "Courier New", monospace';

/** Where `count` pictures of about 5:4 go: as many columns as make them largest; `spare` is the first place left empty. @param {number} count @param {number} width @param {number} height */
function cells(count, width, height) {
  let best = { size: 0, columns: 1 };
  for (let columns = 1; columns <= count; columns++) {
    const size = Math.min(width / columns / 1.28, height / Math.ceil(count / columns) - CAPTION);
    if (size > best.size) best = { size, columns };
  }
  const rows = Math.ceil(count / best.columns), w = width / best.columns, h = height / rows;
  const all = Array.from({ length: best.columns * rows }, (_, i) => ({ x: (i % best.columns) * w, y: Math.floor(i / best.columns) * h, w, h }));
  return { list: all.slice(0, count), spare: all[count] || null };
}
/** Two rows of a value too long for one: broken after the last space or bar in the second half of what fits. @param {string} s @param {number} width @param {(s: string) => number} measure */
function twoRows(s, width, measure) {
  let n = s.length;
  while (n > 1 && measure(s.slice(0, n)) > width) n--;
  const at = Math.max(s.lastIndexOf(' ', n), s.lastIndexOf('／', n - 1) + 1, s.lastIndexOf('/', n - 1) + 1);
  if (at > n / 2) n = at;
  return [s.slice(0, n).trim(), s.slice(n).trim()];
}
/**
 * Where the rows of the ship's state begin, and how much smaller they are drawn: a value over two lines takes more height, and all rows
 * together have to fit. @param {boolean[]} long the values over two lines @param {number} columns @param {number} height
 */
function stateRows(long, columns, height) {
  const need = Array.from({ length: Math.ceil(long.length / columns) }, (_, r) => long.slice(r * columns, (r + 1) * columns).includes(true) ? 74 : 60), total = need.reduce((sum, h) => sum + h, 0);
  const step = Math.min(88, height / need.length), even = step >= Math.max(...need), scale = Math.min(1, height / total), spare = Math.max(0, height - total) / need.length, tops = [0];
  for (const h of need) tops.push(tops[tops.length - 1] + (even ? step : h * scale + spare));
  return { tops, scale };
}
/** The smallest radius that holds a distance. @param {number} miles */
const radiusFor = miles => RADII.find(r => r >= miles) || RADII[RADII.length - 1];
/** A line is on the page when it is heard in the chosen piece; the padding of a neighbour does not count. @param {{ start: number, end: number }} c @param {number} from @param {number} to */
const within = (c, from, to) => Math.min(c.end, to) - Math.max(c.start, from) > Math.min(.2, (c.end - c.start) / 2);
/** The lines in view at a time, oldest first. @param {{ from: number, to: number, who: string, text: string, rows: string[] | null }[]} lines @param {number} t */
const linesAt = (lines, t) => lines.filter(l => l.from <= t && l.to + STAY > t);
/**
 * Those that have room, each whole: where there are too many rows, the oldest line that is over goes first, then the oldest one.
 * A line that is too long by itself ends in "…". @param {any[]} lines as linesAt gives them, each with its rows @param {number} t @returns {any[]}
 */
function fitting(lines, t) {
  const kept = [...lines];
  while (kept.length > 1 && kept.reduce((n, l) => n + l.rows.length, 0) > LINES) kept.splice(Math.max(0, kept.findIndex(l => l.to <= t)), 1);
  return kept.map(l => l.rows.length > LINES ? { ...l, rows: [...l.rows.slice(0, LINES - 1), l.rows[LINES - 1].slice(0, -1) + '…'] } : l);
}

/** What was chosen when the button was pressed: the other vessel, the AIS record and the language. A choice made later is for the page only. @typedef {{ other: string, source: string, locale: string }} Shown */
/**
 * @param {VDRViewContext & { au: any, store: any, radar: any, nav: any, ownReports: any[], ownAge: number, osel: any, targetRows: (t: number, source?: string) => any[], shipItems: (t: number) => any[], range: any,
 *   downloadArchive: (name: string, blob: Blob) => void, downloaded: (name: string) => void }} deps downloaded: says which file it made
 */
function create(deps) {
  const { $, tr, esc, html, text, errorText, uiError, fmtDT, chLabel, screenLabel, DUR, NAME, timeAt, tz, editor, queryMs, au, store, radar, nav, ownReports, ownAge, osel, targetRows, shipItems, range, downloadArchive, downloaded } = deps;
  const { lastAtOrBefore, lastT } = VDRViewUtil, buttons = ['exportVideo', 'exportRange', 'exportWhole', 'exportAsr', 'exBundle', 'packNow'].map($);

  /** The sound of the channels, each in its ear as set under "Sound", without the enhancement. @param {string[]} names @param {number} from @param {number} to @param {() => void} check */
  async function sound(names, from, to, check) {
    const { sides } = au.mix, pieces = /** @type {Int16Array[]} */ ([]);
    let rate = 0, channels = 1;
    // Seconds are fractions: a last piece of less than a sample is none.
    for (let i = 0, count = Math.max(1, Math.ceil((to - from) / PIECE - 1e-6)); i < count; i++) {
      const a = from + i * PIECE, b = i < count - 1 ? a + PIECE : to, read = await Promise.all(names.map(name => store.readRange(name, a, b)));
      check();
      // As the sound files do: a file that cannot be decoded is not passed off as silence.
      for (const r of read) if (r.unread.length) throw uiError('exportReadError', { file: r.unread[0], reason: r.qa.bad.find((/** @type {any} */ x) => x.file === r.unread[0])?.reason || '' });
      const alone = names.length === 1 && (sides[names[0]] || 'both') === 'both';
      const piece = alone ? { pcm: read[0].pcm, rate: read[0].rate, channels: 1 } : VDRListen.mix(read.map((r, i) => ({ pcm: r.pcm, rate: r.rate, side: sides[names[i]] || 'both' })), { seconds: b - a });
      pieces.push(piece.pcm); rate = piece.rate; channels = piece.channels;
    }
    const samples = pieces.reduce((n, p) => n + p.length, 0), wav = new Uint8Array(44 + 2 * samples);
    wav.set(DSP.wavHeader(samples, rate, channels));
    for (let at = 44, p; (p = pieces.shift()); at += p.byteLength) wav.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), at);
    // Also brings the sound to 48 kHz, all of it at once: Chromium's resampler adds up its place from the first sample on, so a piece by itself would differ in the last bit here and there.
    return new OfflineAudioContext(channels, 1, RATE).decodeAudioData(wav.buffer);
  }

  /** @param {string[]} names the channels @param {number} from seconds from the start of the loaded range @param {number} to @param {number} zero UTC s of that start, with the clock correction there was when the button was pressed @param {Shown} shown @param {() => void} check */
  async function make(names, from, to, zero, shown, check) {
    let failure = /** @type {any} */ (null);
    const error = (/** @type {any} */ e) => { failure ||= e; }, ok = () => { check(); if (failure) throw failure; };
    /** Lets the encoder catch up. @param {VideoEncoder | AudioEncoder} encoder */
    const room = async encoder => { while (encoder.encodeQueueSize > 8 && !failure) await new Promise(done => { setTimeout(done, 100); encoder.addEventListener('dequeue', done, { once: true }); }); ok(); };
    const plain = (/** @type {any} */ d) => d && new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0));
    /** Puts what an encoder gives out into its track of the file. @param {any} track @param {{ config?: any }} head @param {number} spare the duration where the encoder names none */
    const into = (track, head, spare) => (/** @type {any} */ chunk, /** @type {any} */ meta) => {
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
      head.config ||= plain(meta?.decoderConfig?.description);
      track.add(data, chunk.timestamp, chunk.duration || spare, chunk.type === 'key');
    };

    const sounds = VDRMp4.collect(), audio = /** @type {{ codec: 'aac' | 'opus', rate: number, channels: number, config?: Uint8Array }} */ ({ codec: 'aac', rate: RATE, channels: 1 });
    /** Encodes the sound and says how the pictures are to be encoded. A function of its own: the decoded sound, 230 MB for ten minutes in two ears, is gone with it before the pictures are made. */
    const hear = async () => {
      const pcm = await sound(names, from, to, ok);
      audio.channels = pcm.numberOfChannels;
      let audioConfig = /** @type {AudioEncoderConfig | null} */ (null), videoConfig = /** @type {VideoEncoderConfig | null} */ (null);
      for (const [kind, codec] of SOUND) {
        const config = { codec, sampleRate: RATE, numberOfChannels: audio.channels, bitrate: 96000 * audio.channels };
        if (!audioConfig && (await AudioEncoder.isConfigSupported(config)).supported) { audioConfig = config; audio.codec = kind; }
      }
      for (const codec of VIDEO) {
        const config = /** @type {VideoEncoderConfig} */ ({ codec, width: WIDTH, height: HEIGHT, bitrate: 2500000, framerate: FPS, avc: { format: 'avc' } });
        if (!videoConfig && (await VideoEncoder.isConfigSupported(config)).supported) videoConfig = config;
      }
      if (!audioConfig || !videoConfig) throw uiError('videoUnsupported');
      const speaker = new AudioEncoder({ error, output: into(sounds, audio, 0) });
      try {
        speaker.configure(audioConfig);
        for (let i = 0; i < pcm.length; i += RATE) {
          const frames = Math.min(RATE, pcm.length - i), data = new Float32Array(frames * audio.channels);
          for (let c = 0; c < audio.channels; c++) data.set(pcm.getChannelData(c).subarray(i, i + frames), c * frames);
          const block = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: frames, numberOfChannels: audio.channels, timestamp: Math.round(i / RATE * 1e6), data });
          speaker.encode(block); block.close(); await room(speaker);
        }
        await speaker.flush(); ok();
      } finally { if (speaker.state !== 'closed') speaker.close(); }
      return videoConfig;
    };
    const videoConfig = await hear();

    const canvas = document.createElement('canvas'), ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false }));
    canvas.width = WIDTH; canvas.height = HEIGHT;
    const paint = VDRI18n.withMessageLocale(shown.locale, () => painter(ctx, names, from, to, zero, shown)), pictures = VDRMp4.collect(), video = { width: WIDTH, height: HEIGHT, config: /** @type {any} */ (null) };
    const camera = new VideoEncoder({ error, output: into(pictures, video, 1e6 / FPS) });
    try {
      camera.configure(videoConfig);
      const count = Math.max(1, Math.round((to - from) * FPS));
      for (let i = 0; i < count; i++) {
        await paint.at(from + i / FPS); ok();
        const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
        camera.encode(frame, { keyFrame: i % KEY_EVERY === 0 }); frame.close(); await room(camera);
        if (i % FPS === 0) { text('exportstatus', 'videoProgress', { percent: Math.floor(i / count * 100) }); await VDRProject.yieldTask(); }
      }
      await camera.flush(); ok();
    } finally { paint.close(); if (camera.state !== 'closed') camera.close(); }
    return new Blob(/** @type {any[]} */ (VDRMp4.write({ video: { ...video, samples: pictures.samples, data: pictures.data() }, audio: { ...audio, samples: sounds.samples, data: sounds.data() } })), { type: 'video/mp4' });
  }

  /** Draws the page for a time, only when something on it changed. @param {CanvasRenderingContext2D} ctx @param {string[]} heard @param {number} from @param {number} to @param {number} zero @param {Shown} shown */
  function painter(ctx, heard, from, to, zero, shown) {
    const units = radar.units.filter((/** @type {any} */ u) => !u.img.parentElement.hidden).map((/** @type {any} */ u) => ({ unit: u, frame: undefined, bitmap: /** @type {ImageBitmap | null} */ (null) }));
    const state = editor()?.state() || {}, field = radar.clock.value;
    const lines = heard.flatMap(ch => (state[ch] || []).filter((/** @type {any} */ c) => c.text?.trim() && within(c, from, to))
      .map((/** @type {any} */ c) => ({ from: c.start, to: Math.max(c.end, c.start), who: c.spk || (heard.length > 1 ? ch : ''), text: c.text.replace(/\s+/g, ' ').trim() + VDRReport.marks(c), rows: /** @type {string[] | null} */ (null) }))).sort((a, b) => a.from - b.from);
    const words = lines.some(l => l.who) ? 400 : 160;  // where the words start: after the time and, when there is one, the speaker
    const band = lines.length ? 236 : 0, start = queryMs(zero + from), end = queryMs(zero + to), plotted = ownReports.some(r => r.t >= start - ownAge && r.t <= end && !(r.lost <= start));
    const beside = units.length || plotted, area = { x: PAD, y: HEAD + 12, w: WIDTH - 2 * PAD - (beside ? SIDE + PAD : 0), h: HEIGHT - HEAD - FOOT - band - 20 };
    // The AIS plot only takes room the pictures do not need: beside a single one, or a place left empty.
    const one = Math.min(area.w - PLOT, (area.h - CAPTION) * 1.34), grid = units.length === 1 && plotted ? { list: [{ x: 0, y: 0, w: one, h: area.h }], spare: { x: one, y: 0, w: area.w - one, h: area.h } }
      : units.length ? cells(units.length, area.w, area.h) : { list: [], spare: { x: 0, y: 0, w: area.w, h: area.h } };
    const places = grid.list, plot = plotted ? grid.spare : null;
    const radius = () => {
      const rows = [from, (from + to) / 2, to].map(x => targetRows(zero + x, shown.source).filter(r => r.range != null));
      const chosen = rows.flat().filter(r => r.mmsi === shown.other).map(r => r.range), near = rows[1].map(r => r.range).sort((a, b) => a - b);
      return radiusFor(chosen.length ? Math.max(...chosen) * 1.1 : near[2] ?? near[0] ?? 1.5);
    };
    const reach = plot ? radius() : 0;
    const font = (/** @type {number} */ size, bold = false, family = FONT) => { ctx.font = (bold ? '600 ' : '') + size + 'px ' + family; };
    const write = (/** @type {string} */ s, /** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ color) => { ctx.fillStyle = color; ctx.fillText(s, x, y); };
    /** One line, smaller where it does not fit, then cut. */
    const fit = (/** @type {string} */ s, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width, /** @type {number} */ size, /** @type {string} */ color, bold = false, family = FONT) => {
      for (font(size, bold, family); size > 17 && ctx.measureText(s).width > width; ) font(--size, bold, family);
      while (s.length > 1 && ctx.measureText(s).width > width) s = s.slice(0, -2) + '…';
      write(s, x, y, color);
    };
    /** Own ship in the middle, north up; other vessels by their last AIS position moved up to now. @param {number} t */
    function drawPlot(t) {
      if (!plot) return;
      const w = plot.w - 10, h = plot.h - CAPTION, left = area.x + plot.x, top = area.y + plot.y, cx = left + w / 2, cy = top + h / 2, scale = Math.min(w, h) / 2 * .94 / reach, ms = queryMs(t), rad = Math.PI / 180;
      ctx.save(); ctx.beginPath(); ctx.rect(left, top, w, h); ctx.clip(); ctx.fillStyle = '#0f2636'; ctx.fillRect(left, top, w, h);
      ctx.strokeStyle = COLOR.line; ctx.lineWidth = 1.5;
      for (const r of [reach / 2, reach]) { ctx.beginPath(); ctx.arc(cx, cy, r * scale, 0, 2 * Math.PI); ctx.stroke(); }
      font(20, true); write('N', cx - 7, top + 14, COLOR.faint);
      const k = lastT(ownReports, ms), here = ownReports[k];
      if (here && ms - here.t <= ownAge && !(here.lost <= ms)) {
        const lat = here.lat, east = 60 * Math.cos(lat * rad) * scale, value = (/** @type {string} */ key) => VDR.navSampleAt(nav, key, ms)?.value ?? null;
        ctx.strokeStyle = COLOR.accent; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, cy);
        for (let i = k; i >= 0 && ownReports[i].t > ms - TRACK; i--) ctx.lineTo(cx + (((ownReports[i].lon - here.lon + 540) % 360 + 360) % 360 - 180) * east, cy - (ownReports[i].lat - lat) * 60 * scale);
        ctx.stroke();
        /** A vessel: a triangle the way it heads (a ring when unknown) and where it gets in six minutes. */
        const vessel = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number | null} */ way, /** @type {number | null} */ course, /** @type {number | null} */ speed, /** @type {string} */ color, size = 9) => {
          ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = 2;
          if (course != null && speed) { const d = speed * VECTOR / 60 * scale; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + d * Math.sin(course * rad), y - d * Math.cos(course * rad)); ctx.stroke(); }
          ctx.save(); ctx.translate(x, y); ctx.beginPath();
          if (way == null) ctx.arc(0, 0, size * .6, 0, 2 * Math.PI); else { ctx.rotate(way * rad); ctx.moveTo(0, -size * 1.5); ctx.lineTo(size * .8, size); ctx.lineTo(-size * .8, size); ctx.closePath(); }
          if (way == null) ctx.stroke(); else ctx.fill();
          ctx.restore();
        };
        const rows = targetRows(t, shown.source).filter(r => r.range != null && r.range * scale < Math.hypot(w, h) / 2).sort((a, b) => b.range - a.range);
        const names = /** @type {{ x: number, y: number, chosen: boolean, text: string }[]} */ ([]), ships = [[cx, cy]];
        rows.forEach(r => {
          const x = cx + r.range * scale * Math.sin(r.bearing * rad), y = cy - r.range * scale * Math.cos(r.bearing * rad), chosen = r.mmsi === shown.other;
          vessel(x, y, r.cog, r.cog, r.sog, chosen ? COLOR.other : r.faded ? COLOR.line : COLOR.soft);
          names.unshift({ x, y, chosen, text: r.name || r.mmsi }); ships.push([x, y]);
        });
        // Names of the other vessel and then the nearest, where they do not cover one another; if there is a place, clear of every vessel too.
        const taken = /** @type {number[][]} */ ([]);
        for (const n of names.sort((a, b) => Number(b.chosen) - Number(a.chosen)).slice(0, 12)) {
          font(17, n.chosen);
          const wide = ctx.measureText(n.text).width;
          const places = [14, -16].flatMap(dy => [n.x + 12, n.x - 12 - wide].map(x => [x, n.y + dy])).filter(([x, y]) => x >= left && x + wide <= left + w && y > top + 8 && y < top + h - 8)
            .filter(([x, y]) => !taken.some(([a, b, at]) => x < b && x + wide > a && Math.abs(y - at) < 20));
          const place = places.find(([x, y]) => !ships.some(([a, b]) => a > x - 9 && a < x + wide + 9 && Math.abs(b - y) < 18)) || places[0];
          if (!place) continue;
          taken.push([place[0], place[0] + wide, place[1]]); write(n.text, place[0], place[1], n.chosen ? COLOR.other : COLOR.faint);
        }
        vessel(cx, cy, value('hdg') ?? value('cog'), value('cog'), value('sog'), COLOR.accent, 11);
      }
      ctx.restore();
      fit(tr('videoChart', { range: reach, minutes: VECTOR }), left, top + h + CAPTION / 2, w, 22, COLOR.soft);
    }
    let last = '';
    async function at(/** @type {number} */ x) {
      const t = zero + x, ms = Math.round(t * 1000);
      let changed = false;
      for (const u of units) {
        const frame = u.unit.frames[lastAtOrBefore(u.unit.frames, ms, field)] || null;
        if (frame === u.frame) continue;
        u.bitmap?.close(); u.bitmap = null; u.frame = frame; changed = true;
        if (frame) try { u.bitmap = await createImageBitmap(await radar.blob(frame)); } catch { /* the caption says that it cannot be read */ }
      }
      VDRI18n.withMessageLocale(shown.locale, () => draw(x, t, ms, changed));
    }
    /** @param {number} x @param {number} t @param {number} ms @param {boolean} changed whether another picture is shown */
    function draw(x, t, ms, changed) {
      const now = linesAt(lines, x), items = shipItems(t), clock = fmtDT(ms).slice(11, 19);
      const key = [clock, now.map(l => l.from + '|' + (l.to > x)).join(), items.map(i => i[2]).join('|')].join('~');
      if (key === last && !changed) return;
      last = key; ctx.textBaseline = 'middle';
      ctx.fillStyle = COLOR.back; ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.fillStyle = COLOR.panel; ctx.fillRect(0, 0, WIDTH, HEAD);
      font(46, true, MONO); write(clock, PAD, HEAD / 2 + 2, COLOR.text);
      const after = PAD + ctx.measureText(clock).width + 22;
      font(26); write(fmtDT(ms).slice(0, 10) + '　' + VDRReport.zoneName(tz() / 3600), after, HEAD / 2 + 3, COLOR.soft);
      ctx.textAlign = 'right'; fit(NAME, WIDTH - PAD, HEAD / 2 + 2, 900, 28, COLOR.text); ctx.textAlign = 'left';
      units.forEach((/** @type {any} */ u, /** @type {number} */ i) => {
        const p = places[i], room = p.h - CAPTION, picture = u.bitmap, named = u.unit.frames.find((/** @type {any} */ f) => !f.placeholder) || u.unit.frames[0], f = u.frame;
        const scale = picture ? Math.min((p.w - 10) / picture.width, room / picture.height) : 0, w = picture ? picture.width * scale : p.w - 10, h = picture ? picture.height * scale : room;
        const left = area.x + p.x + (p.w - 10 - w) / 2, top = area.y + p.y;
        if (picture) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(picture, left, top, w, h); } else { ctx.fillStyle = COLOR.panel; ctx.fillRect(left, top, w, h); }
        const stamp = !f ? tr('radar.none') : (picture ? '' : tr('videoPicture') + '　') + fmtDT(f.placeholder || f.noTime ? f.recv : f.time).slice(11, 19);
        fit(screenLabel(named) + '　' + stamp, left, top + h + CAPTION / 2, w, 22, COLOR.soft);
      });
      drawPlot(t);
      // The ship's state: beside the pictures, or in three columns where there are none.
      const columns = beside ? 1 : 3, width = beside ? SIDE : (area.w - 2 * PAD) / 3, first = beside ? WIDTH - PAD - SIDE : PAD;
      // A long value, such as an order with its answer, takes two smaller lines.
      font(21, true);
      const measure = (/** @type {string} */ s) => ctx.measureText(s).width, long = items.map(([, , value]) => measure(value) > width), { tops, scale: k } = stateRows(long, columns, area.h);
      items.forEach(([, label, value], i) => {
        const left = first + (i % columns) * (width + PAD), top = area.y + tops[Math.floor(i / columns)];
        fit(label, left, top + 14 * k, width, Math.floor(20 * k), COLOR.faint);
        font(21, true);
        if (long[i]) twoRows(value, width, measure).forEach((row, n) => fit(row, left, top + (38 + 25 * n) * k, width, Math.floor(21 * k), COLOR.text, true)); else fit(value, left, top + 46 * k, width, Math.floor(30 * k), COLOR.text, true);
      });
      if (band) {
        const top = HEIGHT - FOOT - band; ctx.fillStyle = COLOR.panel; ctx.fillRect(0, top, WIDTH, band);
        font(32, true);
        // Wrapped once: the page is drawn anew every second.
        for (const l of now) l.rows ||= VDRRadarView.wrapText(l.text, WIDTH - 2 * PAD - words, s => ctx.measureText(s).width);
        /** From the top, clear of the controls a player shows over the lower edge. @type {[string, string, string, boolean][]} */
        const rows = fitting(now, x).flatMap(l => l.rows.map((/** @type {string} */ s, /** @type {number} */ i) => [i ? '' : fmtDT(Math.round((zero + l.from) * 1000)).slice(11, 19), i ? '' : l.who, s, l.to > x]));
        rows.forEach(([head, who, said, speaking], i) => {
          const y = top + 12 + (i + .5) * 45;
          font(24, false, MONO); write(head, PAD, y, COLOR.faint);
          fit(who, PAD + 140, y, 240, 28, speaking ? COLOR.accent : COLOR.faint, true);
          font(32, true); write(said, PAD + words, y, speaking ? COLOR.text : COLOR.soft);
        });
      }
      fit(tr('videoSound', { channels: heard.map(ch => chLabel(ch)).join('＋') }), PAD, HEIGHT - FOOT / 2, WIDTH - 600, 19, COLOR.faint);
      ctx.textAlign = 'right'; fit(VDRI18n.t('app.title') + ' v' + BUILD_INFO.version, WIDTH - PAD, HEIGHT - FOOT / 2, 500, 19, COLOR.faint); ctx.textAlign = 'left';
    }
    return { at, close: () => { for (const u of units) u.bitmap?.close(); } };
  }

  async function run() {
    const cancel = $('exportCancel');
    let stopped = false, started = false;
    try {
      if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') throw uiError('videoUnsupported');
      if (!cancel.hidden) throw uiError('exportBusy');
      const [from, to] = range.seconds();
      if (!(from >= -1 && to <= DUR + 1 && to > from)) throw uiError('videoRange');
      if (to - from > LONGEST + 1e-3) throw uiError('videoLimit', { minutes: LONGEST / 60 });
      const start = Math.max(0, from), end = Math.min(DUR, to), names = [...range.channels()], zero = timeAt(0), shown = { other: osel.value, source: $('aisSource').value, locale: VDRI18n.getLocale() };
      au.pause(); started = true; cancel.hidden = false; buttons.forEach(b => { b.disabled = true; });
      cancel.onclick = () => { stopped = true; cancel.disabled = true; text('exportstatus', 'exportCancelling'); };
      text('exportstatus', 'videoProgress', { percent: 0 });
      const blob = await make(names, start, end, zero, shown, () => { if (stopped) throw uiError('exportCancelled'); });
      const stamp = (/** @type {number} */ x) => fmtDT(Math.round((zero + x) * 1000)).slice(0, 19).replace(/[-:]/g, '').replace(' ', '-');
      const name = [NAME, names.join('-')].filter(Boolean).join('_') + '_' + stamp(start) + '-' + stamp(end).slice(9) + '.mp4';
      downloadArchive(name, blob); downloaded(name);
      text('exportstatus', 'videoReady', { megabytes: (blob.size / 1e6).toFixed(1) });
    } catch (/** @type {any} */ e) {
      if (e.uiKey === 'exportCancelled') text('exportstatus', 'exportCancelled');
      else html('exportstatus', () => esc(tr('exportFailed', { message: errorText(e) })));
    } finally {
      if (started) { cancel.hidden = true; cancel.disabled = false; cancel.onclick = null; buttons.forEach(b => { b.disabled = false; }); }
    }
  }
  buttons[0].onclick = run;
}
return { create };
})();
