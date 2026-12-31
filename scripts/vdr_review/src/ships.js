// @ts-check
// 沒有 VDR、只有 AIS 檔時的主畫面：地圖、船舶表、時間軸與播放。沒有聲音可跟，時鐘自己走；點一艘船當本船，就有距離、方位與 CPA。
// The main screen when there is no recording but only AIS files: the map, the table of the ships, the time line and the play bar. With no sound
// to go by, a clock of its own runs. The ships move on between their reports. Any of them can be made the own one; the map and the table then
// work as they do with a recording. shipAt(), pieces() and silent() load in Node.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  const V = inNode ? require('./view_vessels.js') : root.VDRVesselsView;
  const U = inNode ? require('./view_util.js') : root.VDRViewUtil;

  /** Over a silence as long as this a ship is taken to go straight on: Class B ships that hardly move, and the long-range reports, come every three minutes (ITU-R M.1371). */
  const JOIN_MS = 200000;

  /**
   * Where a ship is at a moment: on her way from one report to the next, else at the last one for as long as the map shows it.
   * Of two ships with one number it is the one heard last. A report that no ship can have sent on her way does not count.
   * @param {any[][]} track @param {number} ms @returns {VDRShipPlace | null}
   */
  function shipAt(track, ms) {
    let way = /** @type {any[][] | null} */ (null), i = 0;
    for (const one of V.ways(track)) {
      const k = U.upTo(one, ms) - 1;
      if (k >= 0 && (!way || one[k][0] > way[i][0])) { way = one; i = k; }
    }
    if (!way) return null;
    const a = way[i], b = way[i + 1], age = ms - a[0], between = age > 0 && !!b && b[0] - a[0] <= JOIN_MS;
    if (!between && age > V.TARGET_HIDE_MS) return null;
    const [, lat, lon] = between ? V.between(a, b, ms) : a, next = between ? b : null;
    return { row: a, age, faded: !between && age > V.TARGET_FADE_MS, lat, lon, heading: V.pointingAt(a, next, ms), hull: V.pointingAt(a, next, ms, V.along), byCog: V.byCog(a, next, ms), between };
  }
  /** A track in the pieces over which the place of the ship is known. @param {any[][]} way @returns {any[][][]} */
  function pieces(way) {
    const out = /** @type {any[][][]} */ ([]);
    let from = 0;
    for (let i = 1; i <= way.length; i++) if (i === way.length || way[i][0] - way[i - 1][0] > JOIN_MS) { out.push(way.slice(from, i)); from = i; }
    return out;
  }

  /** The speeds to choose from, and the first one: an hour in three minutes. */
  const SPEEDS = [1, 2, 5, 10, 20, 30, 60, 120], SPEED = 20, STEP_MS = 100;
  /**
   * What plays where there is no sound: a place that moves on by itself, with the parts of a media element that the page uses.
   * It goes by the clock of the computer: where the browser slows down the timers of a page nobody sees, the steps get longer and the time stays right.
   * @param {number} duration seconds @param {() => number} [now] ms
   */
  function silent(duration, now = () => performance.now()) {
    const events = new EventTarget(), say = (/** @type {string} */ name) => events.dispatchEvent(new Event(name));
    let at = 0, rate = SPEED, last = 0, timer = /** @type {any} */ (null);
    function step() {
      const t = now();
      at = Math.min(duration, at + (t - last) / 1000 * rate); last = t;
      say('timeupdate');
      if (at >= duration) { player.pause(); say('ended'); }
    }
    const player = {
      duration, seeking: false,
      get currentTime() { return at; },
      set currentTime(place) { at = Math.max(0, Math.min(duration, place)); last = now(); for (const name of ['seeking', 'timeupdate', 'seeked']) say(name); },
      get paused() { return timer === null; },
      get ended() { return at >= duration; },
      get playbackRate() { return rate; },
      set playbackRate(speed) { if (timer !== null) step(); rate = speed; say('ratechange'); },
      /** From the start again when it has come to the end. */
      async play() {
        if (timer !== null) return;
        if (at >= duration) at = 0;
        last = now(); timer = setInterval(step, STEP_MS); say('play');
      },
      pause() { if (timer === null) return; clearInterval(timer); timer = null; say('pause'); },
      addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events)
    };
    return player;
  }

  /** Names and numbers as they are compared: case, width and the spaces between words do not matter. @param {any} words */
  const plain = words => String(words ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  /** The panels of this screen: the map, and the table beside it. */
  const PANELS = { key: 'vdrreview:layout-ais', built: { ships: { dir: /** @type {const} */ ('row'), sizes: [62, 38], kids: ['map', 'targets'] } }, fixed: '', panels: ['map', 'targets'], menus: false };
  /** The table is redrawn no more often than this while it plays, however fast. */
  const TABLE_MS = 500;

  /**
   * Opens the screen for the AIS files read on the start page (S.csv).
   * @param {any} deps the texts, names and times of the page; S; the chosen period W0 to W1, the time of the accident and the name typed; parseDT; the basemaps and
   *   charts for the map; languageRefresh: what is called after a change of the language
   */
  function open(deps) {
    const { $, tr, esc, html, text, rawText, fmtDT, fmtClock, parseDT, tz, S, W0, W1, incident, name, languageRefresh } = deps;
    $('loadpane').hidden = true; $('mainpane').hidden = false;
    document.body.classList.add('reviewing');
    // What belongs to the sound, the transcript and the recorder is put away.
    for (const el of [$('ch').closest('label'), $('soundBox'), $('playMode'), $('tcbtn'), $('mark'), $('layoutMenu'), $('shipNow').parentElement]) el.hidden = true;
    const DUR = (W1 - W0) / 1000, au = silent(DUR);
    const clock = VDRClock.create({ $, tr, text, rawText, fmtDT, parseDT, W0, W1, player: () => au, fields: [], before() {}, moved() {}, arrived() {} });
    const tNow = clock.now;

    // ---- The ships ----
    const { names, ships, stations } = S.csv, ais = { statics: ships, details: ships };
    const heard = /** @type {Record<string, any[][]>} */ (V.heardIn(S.csv.tracks, null, W0, W1)), aisSources = { vdr: {}, gatehouse: heard };
    /** The own ship ('' until one is chosen) and her reports; the other one is chosen as in the list of a recording. */
    let ownM = '', own = /** @type {any[][]} */ ([]);
    const osel = { value: '' };
    const nameOf = (/** @type {string} */ m) => names[m] || tr('unknownVessel');
    const sizeOf = (/** @type {string} */ m) => ais.statics[m] ? V.hullSize(ais.statics[m]) : null;
    const ownPlace = (/** @type {number} */ ms) => own.length ? shipAt(own, ms) : null;
    const ownValue = (/** @type {string} */ key, /** @type {number} */ ms) => ownPlace(ms)?.row[key === 'sog' ? 3 : 4] ?? null;
    const ownHdgAt = (/** @type {number} */ sec) => ownPlace(sec * 1000)?.hull ?? null, ownByCog = (/** @type {number} */ sec) => !!ownPlace(sec * 1000)?.byCog;
    const otherTrack = () => heard[osel.value] || null;
    /** Both ships at a moment, as the map asks for them: time, place and heading of the own one, and the other one. */
    const hAt = (/** @type {number} */ t) => {
      const ms = U.queryMs(t), mine = ownPlace(ms), track = otherTrack(), other = track && shipAt(track, ms);
      return mine || other ? [t, mine?.lat ?? null, mine?.lon ?? null, mine?.hull ?? null, null, other && [other.lat, other.lon, other.hull, other.faded, other.byCog, other.heading]] : null;
    };
    /** Where the own ship was in the last quarter of an hour, second by second, where that is known. */
    const samples = () => {
      const out = [], end = Math.floor(tNow());
      for (let t = Math.max(Math.ceil(W0 / 1000), end - 900); t <= end; t++) { const at = ownPlace(t * 1000); if (at && (at.between || !at.age)) out.push([t, at.lat, at.lon, at.hull, null, null, at.byCog]); }
      return out;
    };
    let asked = '';
    const fleet = { shipAt, pieces, sizeOf,
      wanted: (/** @type {string} */ m) => !asked || [names[m], m, ais.statics[m]?.callsign].some(words => plain(words).includes(asked)),
      name: () => ownM ? (names[ownM] || ownM).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_') : 'AIS' };
    /** The part of the map where most of the ships are: one heard over the horizon, or a wrong position, does not count. */
    function overview() {
      const spots = Object.values(heard).flatMap(track => [track[0], track[track.length >> 1], track[track.length - 1]]), first = spots[spots.length >> 1][2];
      const number = (/** @type {number} */ a, /** @type {number} */ b) => a - b, cut = Math.floor(spots.length / 20), last = spots.length - 1 - cut, mid = spots.length >> 1;
      const lats = spots.map(r => r[1]).sort(number), lons = spots.map(r => DSP.wrapLon(r[2] - first)).sort(number);
      return { mid: [W0, lats[mid], first + lons[mid]], box: [[lats[cut], first + lons[cut]], [lats[last], first + lons[last]]] };
    }

    // ---- The map and the table ----
    const { mid, box } = overview();
    const view = { ...deps, CHS: {}, T0: W0 / 1000, DUR, NAME: 'AIS', ofs: clock.offset, ofsBasis: clock.basis, timeAt: clock.at, placeOf: clock.place, reviewStart: clock.start, reviewEnd: clock.end, tNow,
      queryMs: U.queryMs, seekReport: clock.goTo, playBefore() {}, editor: () => null, saveExtra() {}, reveal() {} };
    /** The first ship pressed is the own one, later ones are the other one. @param {string} m */
    function choose(m) {
      if (!ownM) { setOwn(m); return; }
      if (osel.value === m) return;
      osel.value = m; mapView.drawOtherStatic(); show();
    }
    const mapView = VDRMapView.create({ ...view, ownM: null, own, ownAt: (/** @type {number} */ ms) => { const at = ownPlace(ms); return at && [at.lat, at.lon, at.row, at.faded, at.heading, at.byCog]; }, ownMid: mid, ownHdgAt,
      ownMotion: (/** @type {number} */ sec) => { const ms = U.queryMs(sec); return { sog: ownValue('sog', ms), cog: ownValue('cog', ms) }; },
      osel, names, aisSources, stations, otherTrack, dims: (/** @type {string} */ who) => (who === 'o' ? ownM && sizeOf(ownM) : osel.value && sizeOf(osel.value)) || null, samples, hAt, chooseOther: choose, fleet });
    const targets = VDRTargets.create({ ...view, au, ais, ownValue, own, ownReports: [], ownAge: JOIN_MS, ownHdgAt, ownByCog, dims: (/** @type {'o' | 't'} */ who) => sizeOf(who === 'o' ? ownM : osel.value), names, aisSources, osel, chooseOther: choose, fleet });
    /** @param {string} m '' for none */
    function setOwn(m) {
      if (m) $('findShip').value = asked = '';   // what was typed was for her: none of the others would be listed
      const { [m]: mine, ...others } = heard;   // the own ship is not one of the others
      ownM = m; own = mine || []; aisSources.gatehouse = others; osel.value = '';
      mapView.ownChanged(own); mapView.drawOtherStatic();
      targets.ownChanged(own, V.onWays(own).map(([t, lat, lon]) => ({ t, lat, lon })));
      mapView.ownMarker.unbindTooltip();
      if (m) mapView.ownMarker.bindTooltip(esc(names[m] || m), { permanent: true, direction: 'bottom', offset: [0, 10], className: 'own-label' });
      $('follow').checked = !!m;
      show();
    }
    $('changeOwn').onclick = () => { setOwn(''); $('findShip').focus(); };
    $('findShip').oninput = () => { asked = plain($('findShip').value); targets.again(); };

    // ---- What is shown ----
    const seek = VDRSeek.create({ ...view, au, sel: $('ch'), play: () => au.play(), moved: () => show() });
    const elapsed = (/** @type {number} */ s) => { const part = (/** @type {number} */ n) => U.pad(Math.floor(n)); return (DUR >= 3600 ? part(s / 3600) + ':' : '') + part(s % 3600 / 60) + ':' + part(s % 60); };
    let tableAt = 0;
    /** The page at the moment of the playhead. While it plays the table and the line above it have a pace of their own. */
    function show(whole = au.paused) {
      const t = tNow(), at = fmtClock(VDRViewUtil.wholeSecond(t)).slice(0, 8), day = fmtDT(Math.round(t * 1000)).slice(0, 10) + ' ' + VDRReport.zoneName(tz() / 3600);
      mapView.drawMap(t);
      $('clock').textContent = at;
      if ($('clockDate').textContent !== day) $('clockDate').textContent = day;
      $('seek').value = au.currentTime; $('seek').setAttribute('aria-valuetext', at);
      $('playelapsed').textContent = elapsed(au.currentTime) + ' / ' + elapsed(DUR);
      if (!whole && performance.now() - tableAt < TABLE_MS) return;
      tableAt = performance.now();
      targets.tick(t);
      const row = ownPlace(U.queryMs(t))?.row || [], value = (/** @type {string} */ of, /** @type {any} */ v, digits = 0, unit = '°') => of + ' ' + (v == null ? '—' : v.toFixed(digits) + unit);
      $('fleetOwn').textContent = !ownM ? '' : [VDRI18n.t('ui.ownVessel') + ' ' + nameOf(ownM), ownM, value('SOG', row[3], 1, ' kn'), value('COG', row[4]), value('HDG', row[5])].join(' · ');
      $('follow').closest('label').hidden = !ownM;
      $('changeOwn').hidden = !ownM || Object.keys(heard).length < 2;
    }
    const button = () => rawText('playbtn', (au.paused ? '▶ ' : '⏸ ') + VDRI18n.t(au.paused ? 'action.play' : 'action.pause'));
    au.addEventListener('timeupdate', () => show());
    for (const name of ['play', 'pause']) au.addEventListener(name, () => { button(); show(true); });
    function heading() {
      const start = fmtDT(W0), end = fmtDT(W1), zone = (tz() >= 0 ? '+' : '') + tz() / 3600, title = [name, tr('session.ais')].filter(Boolean).join(' · ');
      document.title = tr('documentTitle', { name: name || 'AIS' });
      rawText('sessioninfo', title + ' · ' + start + ' – ' + (end.startsWith(start.slice(0, 10)) ? end.slice(11) : end));
      rawText('sessionName', title); rawText('sessionTime', start + ' – ' + end + ' UTC' + zone);
      $('sessioninfo').title = $('sessionTime').textContent;
    }
    html('sessionShip', () => S.csvReport()); $('sessionShip').hidden = false; $('ownShip').hidden = true;

    // ---- The controls ----
    const toggle = () => { if (au.paused) au.play(); else au.pause(); }, jump = (/** @type {number} */ seconds) => { au.currentTime += seconds; };
    /** @param {any} el @param {string} key its words @param {string} [title] */
    const label = (el, key, title = key) => { el.dataset.i18n = key; el.textContent = VDRI18n.t(key); el.dataset.i18nTitle = title; el.title = VDRI18n.t(title); };
    $('playbtn').onclick = toggle;
    $('edrate').innerHTML = SPEEDS.map(speed => '<option value="' + speed + '"' + (speed === SPEED ? ' selected' : '') + '>' + speed + '×</option>').join('');
    $('edrate').onchange = () => { au.playbackRate = +$('edrate').value; };
    // Hours of tracks: the steps are a minute and ten seconds.
    const steps = /** @type {[number, string][]} */ ([[-60, 'ui.back60'], [-10, 'ui.back10'], [10, 'ui.forward10'], [60, 'ui.forward60']]);
    [...$('playbackBar').querySelectorAll('[data-j]')].forEach((b, i) => {
      const [seconds, key] = steps[i], unit = i % 3 ? 'ui.seconds' : 'ui.oneMinute';
      b.dataset.j = seconds; b.dataset.i18nTitle = b.dataset.i18nAriaLabel = key; b.title = VDRI18n.t(key); b.setAttribute('aria-label', b.title);
      b.innerHTML = (seconds < 0 ? '−' : '＋') + (unit === 'ui.seconds' ? '10' : '') + '<span data-i18n="' + unit + '">' + esc(VDRI18n.t(unit)) + '</span>';
      b.onclick = () => jump(seconds);
    });
    $('clock').dataset.i18nTitle = 'appui.session.ais'; $('clock').title = tr('session.ais');
    label($('changeSource'), 'ui.changeFiles'); $('changeSource').onclick = () => location.reload();
    const note = $('mapInterp');
    note.dataset.i18nTitle = note.dataset.i18nAriaLabel = 'map.estimatedHint'; note.title = VDRI18n.t('map.estimatedHint'); note.setAttribute('aria-label', note.title);
    note.firstElementChild.dataset.i18n = 'map.estimated'; note.firstElementChild.textContent = VDRI18n.t('map.estimated');
    U.watchSpace(document);
    document.addEventListener('keydown', e => {
      if (e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || document.querySelector('dialog[open]')) return;
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); jump(e.key === 'ArrowLeft' ? -10 : 10); }
      else if (e.key === ' ' && !e.altKey && U.spacePlays(e.target, document)) { e.preventDefault(); if (!e.repeat) toggle(); }
    });

    $('fleetBar').hidden = false;
    targets.tick(tNow());   // the table is there: the layout gives it its place
    VDRLayout.init($, () => {}, () => {}, PANELS);
    mapView.map.invalidateSize({ animate: false });
    mapView.map.fitBounds(box, { padding: [30, 30], maxZoom: 15, animate: false });
    languageRefresh.add(() => {
      heading(); mapView.mapLabels(true); mapView.tileSt(); clock.refreshLanguage(); seek.draw(); button();
      mapView.refreshStatus(); targets.refreshLanguage(tNow()); show(true);
    });
    heading(); button(); mapView.tileSt(); seek.draw();
    const only = Object.keys(heard);
    if (only.length === 1) setOwn(only[0]);
    if (incident != null && incident >= W0 && incident <= W1) clock.goTo(incident); else show(true);
    $('playbtn').focus({ preventScroll: true });
    root.__vdrReview = { player: au, W0, W1, map: mapView.map, ship: mapView.ownMarker };
  }

  const api = { JOIN_MS, shipAt, pieces, silent, open };
  if (inNode) module.exports = api;
  else root.VDRShips = api;
})(typeof self !== 'undefined' ? self : this);
