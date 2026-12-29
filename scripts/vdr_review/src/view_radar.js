// @ts-check
// 雷達與 ECDIS 畫面：依播放位置顯示當下或之前最近的一張，放大檢視（縮放、平移、逐張看、換畫面）、選看哪幾個畫面。
// Screen captures (radar, ECDIS) of every vendor; images are read when shown and the most recent ones are kept.
const VDRRadarView = (() => {
'use strict';
/** @typedef {{ warmDisplay: (unit: number, units: number) => void,
 *   hlvDecode: (...args: any[]) => Promise<any>, sha256: (data: any) => Promise<string> }} DisplayReader */
/** @param {any[]} radarUnits @param {DisplayReader} reader */
function createCache(radarUnits, { warmDisplay, hlvDecode, sha256 }) {
  // Cache blobs rather than display URLs. An evicted URL must never invalidate a visible frame.
  const radarBlobs = new Map(), hlvPending = new Map();
  function cancelStaleScreens(u, current, next) {
    for (const [promise, { frame, key, controller, held }] of hlvPending) {
      if (held || frame.member !== u.member || frame === current || frame === next) continue;
      hlvPending.delete(promise);
      if (radarBlobs.get(key) === promise) radarBlobs.delete(key);
      controller.abort();
    }
  }
  /** A picture as a file. @param {any} f @param {boolean} [held] a video needs it: it is read whatever the page goes on to */
  function radarBlob(f, held = false) {
    const key = f.path + '|' + f.member + '|' + (f.picture ?? '');
    let p = radarBlobs.get(key);
    if (p) radarBlobs.delete(key);
    else {
      if (f.vendor === 'hldb') {
        const unit = radarUnits.findIndex(u => u.member === f.member);
        warmDisplay(unit, radarUnits.length);
        const controller = new AbortController(), signal = controller.signal;
        p = VDRHldb.screenImage(f, sha256, job => hlvDecode(job,
          () => radarUnits[unit]?.shown === f || radarUnits[unit]?.coming === f, unit, radarUnits.length, signal), signal);
        hlvPending.set(p, { frame: f, key, controller, held });
        const done = () => hlvPending.delete(p);
        p.then(done, done);
      } else {
        p = f.vendor === 'jrc' ? VDR.screenImage(f, sha256) : f.vendor === 'dm100' ? VDRDm100.screenImage(f, sha256) : f.vendor === 'vee' ? VDRVee.screenImage(f, sha256) : VDRFuruno.radarImage(f, sha256);
      }
      p.catch(() => { if (radarBlobs.get(key) === p) radarBlobs.delete(key); });
    }
    if (held && hlvPending.has(p)) hlvPending.get(p).held = true;
    radarBlobs.set(key, p);
    if (radarBlobs.size > 12) radarBlobs.delete(radarBlobs.keys().next().value);
    return p;
  }
  function clear() {
    for (const u of radarUnits) cancelStaleScreens(u);
    radarBlobs.clear();
  }
  return { blob: radarBlob, cancel: cancelStaleScreens, clear };
}

/**
 * Builds the screen panel and returns tick(t), the clock choice (image time or received time) and the units.
 * @param {VDRViewContext & DisplayReader & { au: any, htmlBindings: Map<string, () => string>,
 *   framesByMember: (frames: any[]) => Map<string, any[]> }} deps
 */
function create(deps) {
  const { $, tr, esc, html, errorText, uiError, fmtDT, screenLabel, S, NAME, tz, tNow, queryMs, saveExtra, au, htmlBindings, framesByMember, seekReport, reviewStart, reviewEnd } = deps;
  const { lastAtOrBefore, apart } = VDRViewUtil;
  // ---- 雷達畫面（FURUNO）：顯示播放位置當下或之前最近的一張；圖播放到才讀，最近用過的留著 ----
  // 與航行資料一樣用校正後時間選圖；畫面上的數值是雷達當時的顯示，不是本工具計算。
  const radarUnits = [], radarDialog = $('radarDialog'), radarClock = $('radarClock');
  let radarOpen = null, beside = [], arrange = () => {};   // beside: the pictures before and after the one in the enlarged view
  /** What a screen is called, after its first real picture. */
  const nameOf = (u) => screenLabel(u.frames.find((f) => !f.placeholder) || u.frames[0]);
  // Before a source's first screen: when it arrives and a button to go there, not only "no image" (#75).
  // The screens are sorted by the chosen clock, so the first one is the next one.
  const firstScreen = (u, ms) => { const first = u.frames[0]; return first && first[radarClock.value] > ms ? first[radarClock.value] : null; };
  function emptyStateHTML(u, ms) {
    const at = firstScreen(u, ms);
    if (at == null) return esc(tr('radar.none'));
    if (at > reviewEnd()) return esc(tr('radar.noneInWindow', { time: fmtDT(at) }));
    return esc(tr('radar.firstAt', { time: fmtDT(at), wait: apart(Math.ceil((at - ms) / 1000) * 1000, tr) }))
      + ' <button type="button" class="linkbtn" data-jump="' + at + '">' + esc(tr('radar.jumpFirst')) + '</button>';
  }
  function radarStateHTML(u, f, ms) {
    if (!f) return emptyStateHTML(u, ms);
    if (u.error) return '<span class="err">' + esc(tr('radar.error', { message: errorText(u.error) })) + '</span>';
    if (u.img.hidden) return esc(tr('radar.loading'));
    // 畫面時間取自雷達畫面本身的 Time；FURUNO Live Player 標的是 VDR 收到時間，兩個都列出才對得上。
    // No Input 畫面沒有自己的時間，只有收到時間。
    const own = !f.placeholder && !f.noTime, [field, second] = own && radarClock.value === 'time' ? ['time', 'recv'] : ['recv', 'time'];
    const age = Math.max(0, Math.round((ms - f[field]) / 1000)), warn = [];
    if (f.placeholder) warn.push(tr('radar.noInput')); else if (f.active === 'standby') warn.push(tr('radar.standby'));
    if (age > 30) warn.push(tr('radar.stale'));
    // The time of the picture stands out, as playback can be a quarter of a minute past it. A narrow thumbnail shows the short form
    // ("16:00:57 · 13 s before"); the rest is in its tooltip and in the enlarged view (#78).
    const name = { time: VDRI18n.t('ui.radar.byImage'), recv: VDRI18n.t('ui.radar.byReceipt') }, at = fmtDT(f[field]);
    const rest = [age && tr('radar.before', { time: apart(age * 1000, tr) }), own && name[second] + ' ' + fmtDT(f[second]).slice(11)].filter(Boolean).map((text) => ' · ' + text).join('');
    const charts = f.charts?.length ? tr('screen.charts', { list: f.charts.map((c) => tr('screen.chart', { id: c.id, edition: c.edition || '—', update: c.update || '—' })).join(tr('sep.list')) }) : '';
    return '<span title="' + esc(name[field] + ' ' + at + rest) + '"><span class="rs-full">' + esc(name[field]) + ' ' + at.slice(0, 11) + '</span><b class="rs-time">' + at.slice(11, 19) + '<span class="rs-full">' + at.slice(19) + '</span></b>'
      + (age ? '<span class="rs-short"> · ' + esc(tr('radar.shortAge', { time: apart(age * 1000, tr) })) + '</span>' : '') + '<span class="rs-full">' + esc(rest) + '</span></span>'
      // ECDIS 畫面附帶的使用中海圖（錄音內記錄，不是本工具判斷）。
      + (charts ? '<span class="rs-full"><br>' + esc(charts) + '</span><span class="rs-short charts" title="' + esc(charts) + '"> · ' + esc(tr('screen.chartCount', { count: f.charts.length })) + '</span>' : '')
      + (warn.length ? ' · <span class="warn">' + esc(warn.join(' · ')) + '</span>' : '')
      + (f.ownTime != null ? '<span class="rs-full"> · ' + esc(tr('radar.ownTime', { time: fmtDT(f.ownTime) })) + '</span>' : '')
      + (own ? '<span class="rs-full"> · ' + esc(tr('radar.delay', { seconds: ((f.recv - f.time) / 1000).toFixed(1) })) + '</span>' : '');
  }
  const cache = createCache(radarUnits, deps);
  function clearImage(img) {
    img.hidden = true;
    img.onerror = null;
    img.removeAttribute('src');
  }
  function showRadarBig() {
    const u = radarOpen, big = $('radarBig');
    if (!u) return;
    if (u.img.hidden || !u.url) clearImage(big);
    else if (big.src !== u.url) {
      const token = u.token;
      big.onerror = () => { if (u === radarOpen && token === u.token) radarFailed(u, uiError('radar.decode')); };
      big.src = u.url; big.hidden = false;
    }
    html('radarBigCap', () => {
      const tags = !u.error && !u.img.hidden && u.shown?.ndp;
      return '<b>' + esc(nameOf(u)) + '</b> '
        + radarStateHTML(u, u.shown, tNow() * 1000)
        + (tags ? '<br>' + esc(tr('streams.veeTags')) + ' · ' + esc(Object.entries(tags).map(([k, v]) => k + '=' + v).join(' · ')) : '');
    });
  }
  // The picture as recorded, pixel for pixel, with a strip under it that says what it is. Nothing is drawn on the picture.
  async function savePicture(u) {
    const f = u?.shown, img = u?.img;
    if (!f || img.hidden || !img.naturalWidth || img.src !== u.url) return;
    const lines = [screenLabel(f) + ' · ' + NAME,
      (f.placeholder || f.noTime ? '' : tr('radar.saveImageTime', { time: fmtDT(f.time) }) + ' · ') + tr('radar.saveReceived', { time: fmtDT(f.recv) }) + ' (UTC' + (tz() >= 0 ? '+' : '') + tz() / 3600 + ')',
      f.path.split(/[\\/]/).pop() + ' · ' + VDRI18n.t('app.title') + ' v' + BUILD_INFO.version];
    const blob = await captioned(img, img.naturalWidth, img.naturalHeight, lines);
    if (!blob) { u.error = uiError('radar.decode'); u.key = ''; radarTick(tNow()); return; }
    const file = NAME + '_' + screenLabel(f).replace(/[\\/:*?"<>|\s]+/g, '_') + '_' + fmtDT(f.placeholder || f.noTime ? f.recv : f.time).replace(/[-:]/g, '').replace(' ', '-') + '.png';
    VDRViewUtil.download(file, blob);
    tellSaved(u, file);
  }
  /** Names the file for some seconds on the picture that was saved: the browser's own sign of a download is easily missed. */
  function tellSaved(u, file) {
    const note = radarOpen ? $('radarSaved') : u.saved, words = tr('radar.saved', { file });
    note.textContent = words;
    setTimeout(() => { if (note.textContent === words) note.textContent = ''; }, 6000);
  }
  function clearRadar(u) {
    ++u.token; u.key = ''; u.coming = null;
    clearImage(u.img);
    if (radarOpen === u) clearImage($('radarBig'));
    if (u.url) URL.revokeObjectURL(u.url);
    u.url = null;
  }
  function radarFailed(u, error) {
    if (u.coming) u.shown = u.coming;
    clearRadar(u);
    u.error = error;
    radarTick(tNow());
  }
  /**
   * Until the picture can be drawn. A window nobody sees, another tab or one under other programs, is not drawn, and decode() waits for the return:
   * there a loaded picture will do. Otherwise it would hold up all the later ones, and be the first thing shown on return.
   */
  const drawable = (/** @type {HTMLImageElement} */ img) => new Promise((done, failed) => {
    const look = setInterval(() => { if (img.ownerDocument.hidden && img.complete) { clearInterval(look); done(null); } }, 1000);
    img.decode().then(done, failed).finally(() => clearInterval(look));
  });
  /** So many pictures may pass while one is read; further on, playback has been moved. */
  const NEAR_PICTURES = 8;
  async function showRadar(u, f, index) {
    // When playback reaches the next picture, the one on show stays, with its own time, until the new one can replace it. In the enlarged
    // view so it does on a step to a picture near it, either way: without a picture the buttons would jump away from under the mouse.
    // Where reading takes longer than playback needs from one picture to the next, the one being read is still shown, and then the latest.
    const large = radarOpen === u, from = f && (large || !au.paused) && !u.img.hidden && u.shown ? u.frames.indexOf(u.shown) : -1;
    if (from >= 0 && (large || from < index) && Math.abs(index - from) <= NEAR_PICTURES) { if (u.coming) return; ++u.token; u.coming = f; }
    else { clearRadar(u); u.shown = f; u.error = null; }
    const next = f && !au.paused ? u.frames[index + 1] : null;
    cache.cancel(u, f, next);
    if (!f) return;
    const token = u.token;
    let url = '';
    try {
      const pending = cache.blob(f);
      if (next && f.vendor !== 'hldb') cache.blob(next).catch(() => {});
      const blob = await pending;
      if (token !== u.token) return;
      // Publish a read-ahead promise only when it can start. A new seek
      // to that frame must never wait on an obsolete, uncancellable read.
      if (next && f.vendor === 'hldb' && !au.paused) cache.blob(next).catch(() => {});
      url = URL.createObjectURL(blob);
      u.img.onerror = () => { if (token === u.token) radarFailed(u, uiError('radar.decode')); };
      u.img.src = url;
      await drawable(u.img);
      if (token === u.token) {
        if (u.url) URL.revokeObjectURL(u.url);
        u.url = url; u.shown = f; u.coming = null;
        u.img.hidden = false; u.key = '';
        radarTick(tNow());
      }
    } catch (e) { if (token === u.token) radarFailed(u, e?.name === 'EncodingError' ? uiError('radar.decode') : e); }   // that of the browser is in English
    if (url && u.url !== url) URL.revokeObjectURL(url);
  }
  function radarTick(t) {
    const ms = queryMs(t), field = radarClock.value;
    if (radarOpen) {
      $('radarBigClock').textContent = $('clock').textContent;
      beside = neighbours(radarOpen.frames, ms, field, reviewStart(), reviewEnd());
      ['radarPrev', 'radarNext'].forEach((id, i) => {
        const button = $(id), off = !beside[i];
        // Keys pressed on a button that is off would go nowhere: the picture takes them.
        if (off && button.ownerDocument.activeElement === button) $('radarStage').focus();
        button.disabled = off;
      });
    }
    for (const u of radarUnits) {
      // A hidden thumbnail should neither prefetch the next record nor retain
      // an in-flight decode that can overwrite the frame after a later seek.
      if (radarOpen !== u && (!$('radarDetails').open || u.img.parentElement.hidden)) {
        if (u.shown !== undefined) { clearRadar(u); cache.cancel(u); u.shown = undefined; u.error = null; }
        continue;
      }
      const i = lastAtOrBefore(u.frames, ms, field), f = u.frames[i] || null;
      if (f !== (u.coming || u.shown)) showRadar(u, f, i);
      const key = f ? field + '|' + i + '|' + Math.round((ms - f[field]) / 1000) : '-|' + field + '|' + Math.ceil(((firstScreen(u, ms) ?? ms) - ms) / 1000);
      if (key === u.key) continue;
      const state = () => radarStateHTML(u, u.shown, tNow() * 1000);
      u.key = key;
      if (htmlBindings.has(u.stateId)) VDRViewUtil.patch($(u.stateId), state()); else html(u.stateId, state);
      if (radarOpen === u) showRadarBig();
    }
    // Paused in the enlarged view, the pictures its two buttons lead to are made ready while this one is looked at.
    if (radarOpen?.url && !radarOpen.coming && au.paused) for (const f of [beside[1], beside[0]]) if (f) cache.blob(f).catch(() => {});
  }
  window.addEventListener('pagehide', e => {
    if (e.persisted) return;
    for (const u of radarUnits) clearRadar(u);
    cache.clear();
  });
  function setRadarClock(value) {
    const field = value === 'recv' ? 'recv' : 'time';
    radarClock.value = field;
    for (const u of radarUnits) {
      u.frames.sort((a, b) => a[field] - b[field] || a.recv - b.recv || a.time - b.time);
      u.key = '';
    }
    // The choice is folded away with the note; when it is not the usual one, the button says so.
    html('radarClockNow', () => field === 'recv' ? ' · ' + esc(VDRI18n.t('ui.radar.byReceipt')) : '');
    radarTick(tNow());
  }
  radarClock.onchange = () => { setRadarClock(radarClock.value); saveExtra(); };
  for (const id of [...htmlBindings.keys()]) if (id.startsWith('radarCap_') || id.startsWith('radarState_') || id === 'radarTabs' || id === 'radarSwitch') htmlBindings.delete(id);
  $('radarGrid').textContent = ''; $('radarTabs').textContent = ''; $('radarTabs').hidden = true; $('radarDetails').hidden = $('digitalDetails').hidden = true;
  const radarFrames = S.extras?.radar.length ? S.extras.radar : S.screens?.frames || [];
  if (radarFrames.length) {
    const by = framesByMember(radarFrames);
    const grid = $('radarGrid'), jrc = radarFrames[0].vendor === 'jrc';
    // 有的 JRC 機型畫面沒附畫面時間，只能用 VDR 收到時間；JCY-1800／1850 只有存檔時間。說明依實際情況換。
    const noteKey = radarFrames.every((f) => f.legacy) ? 'screen.noteFile' : radarFrames.every((f) => f.noTime) ? 'screen.noteReceived' : 'screen.note';
    // FURUNO 分檔匯出的雷達檔只有 VDR 收到時間，說明與 JRC 無畫面時間的機型相同。
    html('radarNote', () => esc(['hldb', 'dm100'].includes(radarFrames[0].vendor) ? tr('screen.noteSystem') : radarFrames[0].vendor === 'vee' ? tr('screen.noteVee') : jrc || noteKey === 'screen.noteReceived' ? tr(noteKey) : VDRI18n.t('ui.radarNote')));
    const source = f => [f.location, f.source].filter(Boolean).join(' · ');
    for (const member of [...by.keys()].sort()) {
      const frames = by.get(member).sort((a, b) => a.time - b.time || a.recv - b.recv);
      const fig = document.createElement('figure'), cap = document.createElement('figcaption'), img = document.createElement('img'), state = document.createElement('div'), saved = document.createElement('div');
      fig.className = 'radar-unit'; fig.dataset.member = member; cap.id = 'radarCap_' + member; state.id = 'radarState_' + member; state.className = 'note radar-state';
      img.alt = ''; img.hidden = true; img.title = tr('radar.enlarge');
      state.tabIndex = -1; // takes the focus after "go to the first screen", whose button the new state replaces
      saved.className = 'radar-saved'; saved.setAttribute('role', 'status');
      fig.append(cap, img, state, saved); grid.append(fig);
      const unit = { member, frames, img, saved, stateId: state.id, shown: undefined, coming: null, key: '', token: 0, error: null };
      const real = frames.find((f) => !f.placeholder) || frames[0];
      html(cap.id, () => '<b>' + esc(screenLabel(real)) + '</b> <span class="note" title="' + esc(source(real)) + '">' + esc(source(real)) + '</span>'
        + '<button type="button" class="linkbtn radar-save" data-save title="' + esc(VDRI18n.t('ui.savePictureHint')) + '" aria-label="' + esc(VDRI18n.t('ui.savePicture').slice(2)) + '">⤓<span> ' + esc(VDRI18n.t('ui.savePicture').slice(2)) + '</span></button>');
      img.tabIndex = 0; img.setAttribute('role', 'button'); img.setAttribute('aria-labelledby', cap.id);
      img.onclick = () => { radarOpen = unit; resetZoom(); html('radarSwitch', screens); showRadarBig(); VDRSecond.show(radarDialog, img); radarTick(tNow()); };
      // Its shape decides in how many columns the pictures come out largest.
      img.onload = () => arrange();
      img.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ' && !VDRViewUtil.spacePlays(img)) { e.preventDefault(); img.click(); } };
      radarUnits.push(unit);
    }
    radarDialog.onclose = () => { if ($('radarMeasure').getAttribute('aria-pressed') === 'true') $('radarMeasure').click(); clearImage($('radarBig')); radarOpen = null; radarTick(tNow()); };
    // "Go to the first screen": a seek like any other; the focus moves to the state line the button was in.
    const jumpFrom = (/** @type {any} */ e) => {
      const b = e.target.closest?.('[data-jump]');
      if (!b) return;
      const holder = b.closest('.radar-state, #radarBigCap');
      seekReport(+b.dataset.jump); radarTick(tNow());
      holder?.focus();
    };
    grid.onclick = e => { const b = e.target.closest?.('[data-save]'); if (b) savePicture(radarUnits.find(u => u.member === b.closest('figure').dataset.member)); else jumpFrom(e); };
    $('radarSave').onclick = () => savePicture(radarOpen);
    $('radarBigCap').onclick = jumpFrom;
    $('radarClockLabel').hidden = radarFrames.every(f => f.noTime || f.placeholder);
    // Esc 在主畫面是暫停／繼續；對話框開著時只關閉對話框。
    // Enlarged view: zoom with the wheel, the buttons or + / − / 0; drag or arrow keys to move; double-click to fit or zoom.
    const stage = $('radarStage'), big = $('radarBig');
    let zoom = { s: 1, x: 0, y: 0 }, pan = null, panEnded = -1e9;
    const measure = VDRMeasure.onScreen({ $, tr: VDRI18n.t, shown: () => {
      const f = radarOpen?.shown;
      return f ? { key: radarOpen.member, time: fmtDT(f.placeholder || f.noTime ? f.recv : f.time).slice(11, 19) } : null;
    } });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => measure.draw()).observe(stage);
    function paintZoom() {
      big.style.transform = zoom.s === 1 ? '' : 'translate(' + zoom.x + 'px,' + zoom.y + 'px) scale(' + zoom.s + ')';
      $('radarZoomFit').textContent = Math.round(zoom.s * 100) + '%';
      stage.classList.toggle('zoomed', zoom.s > 1);
      measure.draw();
    }
    function clampPan() {
      const w = big.offsetWidth, h = big.offsetHeight;
      zoom.x = Math.min(0, Math.max(w - w * zoom.s, zoom.x));
      zoom.y = Math.min(0, Math.max(h - h * zoom.s, zoom.y));
    }
    function zoomAt(factor, px, py) {
      const s = Math.max(1, Math.min(8, zoom.s * factor));
      if (s === zoom.s) return;
      zoom.x = px - (px - zoom.x) * s / zoom.s; zoom.y = py - (py - zoom.y) * s / zoom.s; zoom.s = s;
      if (s === 1) zoom.x = zoom.y = 0;
      clampPan(); paintZoom();
    }
    function resetZoom() { zoom = { s: 1, x: 0, y: 0 }; paintZoom(); }
    const imagePoint = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - big.offsetLeft, e.clientY - r.top - big.offsetTop]; };
    const imageCentre = () => [big.offsetWidth / 2, big.offsetHeight / 2];
    stage.onwheel = e => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, ...imagePoint(e)); };
    stage.ondblclick = e => { if (measure.on()) return; if (zoom.s > 1) resetZoom(); else zoomAt(2, ...imagePoint(e)); };
    stage.onpointerdown = e => {
      if (e.button !== 0 || zoom.s === 1) return;
      pan = { id: e.pointerId, x: e.clientX - zoom.x, y: e.clientY - zoom.y };
      stage.setPointerCapture(e.pointerId); stage.classList.add('panning'); e.preventDefault();
    };
    stage.onclick = e => { if (measure.on() && performance.now() - panEnded > 300) measure.click(e); };
    stage.onpointermove = e => {
      if (pan?.id !== e.pointerId) { measure.move(e); return; }
      const x = e.clientX - pan.x, y = e.clientY - pan.y;
      // A hand that clicks is never quite still, as for the marks of the waveforms.
      if (!pan.moved && Math.hypot(x - zoom.x, y - zoom.y) < 3) return;
      pan.moved = true; zoom.x = x; zoom.y = y; clampPan(); paintZoom();
    };
    // A drag released outside the image must not count as a click on the backdrop.
    stage.onlostpointercapture = () => { if (pan?.moved) panEnded = performance.now(); pan = null; stage.classList.remove('panning'); };
    $('radarZoomIn').onclick = () => zoomAt(1.5, ...imageCentre());
    $('radarZoomOut').onclick = () => zoomAt(1 / 1.5, ...imageCentre());
    $('radarZoomFit').onclick = resetZoom;
    // Playback without leaving the enlarged view: these press the play bar's own buttons.
    $('radarPlay').onclick = () => $('playbtn').click();
    // From picture to picture of this screen: they come every 5 to 60 s, so steps of 3 s took many presses.
    const step = (i) => { if (beside[i]) { seekReport(beside[i][radarClock.value]); radarTick(tNow()); } };
    $('radarPrev').onclick = () => step(0);
    $('radarNext').onclick = () => step(1);
    // The screens by name; more than three are a menu, which keeps the bar on one line.
    const screens = () => radarUnits.length > 3
      ? '<select aria-label="' + esc(VDRI18n.t('ui.radarTitle')) + '">' + radarUnits.map((u, k) => '<option value="' + k + '"' + (u === radarOpen ? ' selected' : '') + '>' + esc(nameOf(u)) + '</option>').join('') + '</select>'
      : radarUnits.map((u, k) => '<button type="button" data-k="' + k + '" aria-pressed="' + (u === radarOpen) + '">' + esc(nameOf(u)) + '</button>').join('');
    const pick = (u) => {
      if (u === radarOpen) return;
      radarOpen = u; measure.changed(); resetZoom(); VDRViewUtil.patch($('radarSwitch'), screens()); showRadarBig(); radarTick(tNow());
    };
    $('radarSwitch').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) pick(radarUnits[+b.dataset.k]); };
    $('radarSwitch').onchange = (e) => pick(radarUnits[+e.target.value]);
    $('radarSwitch').hidden = radarUnits.length < 2;
    radarDialog.onkeydown = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); radarDialog.close(); return; }
      // Alt+←/→ and Ctrl+S still reach the main handler.
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      if (e.target.closest?.('input')) return;
      const onButton = e.target.closest?.('button, select');
      const keys = { '+': () => $('radarZoomIn').click(), '=': () => $('radarZoomIn').click(), '-': () => $('radarZoomOut').click(), '0': resetZoom };
      const moves = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
      if (keys[e.key]) { e.preventDefault(); e.stopPropagation(); keys[e.key](); }
      else if (e.key === ' ' && VDRViewUtil.spacePlays(e.target, undefined, radarDialog)) { e.preventDefault(); e.stopPropagation(); $('radarPlay').click(); }
      else if (zoom.s > 1 && moves[e.key] && !onButton) { e.preventDefault(); e.stopPropagation(); zoom.x += moves[e.key][0]; zoom.y += moves[e.key][1]; clampPan(); paintZoom(); }
    };
    radarDialog.onclick = (e) => { if (e.target === radarDialog && performance.now() - panEnded > 300) radarDialog.close(); };
    $('radarClose').onclick = () => radarDialog.close();
    $('radarDetails').hidden = false;
    $('radarCount').textContent = String(radarUnits.length);
    $('radarCount').title = tr('radar.sourceCount', { count: radarUnits.length });
    // 幾個畫面時可只看一個。一開始放得下幾張（每張至少 300 px 寬）就顯示幾張，雷達與 ECDIS 各先一張；之後只有使用者能換（#78、#160、#238）。
    if (radarUnits.length > 1) {
      // The first click on a screen, and one while all are shown, shows only it; after that each click adds or removes one (one always stays).
      const every = () => new Set(radarUnits.keys());
      let shown = new Set([0]), chosen = false, settled = false;   // settled: the pictures of the start are chosen
      const keys = /** @type {any[]} */ ([...radarUnits.keys(), 'all']), all = () => shown.size === radarUnits.length;
      const render = () => { radarUnits.forEach((u, j) => { grid.children[j].hidden = !shown.has(j); }); grid.classList.toggle('one', shown.size === 1); html('radarTabs', tabs); };
      const choose = (k) => {
        if (k === 'all') shown = every();
        else if (!chosen || all()) shown = new Set([k]);
        else if (!shown.has(k)) shown.add(k);
        else if (shown.size > 1) shown.delete(k);
        render();
      };
      const tabs = () => keys.map((k) => '<button type="button" data-k="' + k + '" aria-pressed="' + (k === 'all' ? all() : !all() && shown.has(k)) + '"'
        + (k === 'all' ? '' : ' title="' + esc(tr('radar.pickHint')) + '"') + '>'
        + esc(k === 'all' ? tr('radar.all') : nameOf(radarUnits[k])) + '</button>').join('');
      $('radarTabs').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) { choose(b.dataset.k === 'all' ? 'all' : +b.dataset.k); chosen = true; arrange(); radarTick(tNow()); } };
      $('radarTabs').hidden = false; render();
      const kinds = radarUnits.map(u => /ECDIS/.test(nameOf(u)));
      const before = radarUnits.map((_, j) => kinds.slice(0, j).filter(kind => kind === kinds[j]).length);
      const order = [...radarUnits.keys()].sort((a, b) => before[a] - before[b] || a - b);
      arrange = () => {
        const width = grid.clientWidth, height = grid.clientHeight;
        if (!width) return;
        // As many as have room at the start. From then on a larger panel has larger pictures, not more of them, and one made low by an open tab loses none.
        if (!settled) {
          const columns = Math.max(1, Math.floor((width + 8) / 308)), rows = Math.max(1, Math.floor(height / (width / columns * 0.6 + 26)));
          settled = true; shown = new Set(order.slice(0, columns * rows)); render(); radarTick(tNow());
        }
        const shapes = [...shown].map(k => { const { naturalWidth: w, naturalHeight: h } = radarUnits[k].img; return w ? h / w : 0.75; });
        grid.style.gridTemplateColumns = 'repeat(' + columnsFor(shown.size, width, height, Math.max(...shapes)) + ',minmax(0,1fr))';
      };
      if (typeof ResizeObserver === 'function') new ResizeObserver(() => arrange()).observe(grid);
    }
  }
  $('radarDetails').ontoggle = () => radarTick(tNow());
  function refreshLanguage() {
    for (const u of radarUnits) u.img.title = tr('radar.enlarge');
    if (radarUnits.length) $('radarCount').title = tr('radar.sourceCount', { count: radarUnits.length });
  }
  return { tick: radarTick, blob: (/** @type {any} */ f) => cache.blob(f, true), arrange: () => arrange(), setClock: setRadarClock, clock: radarClock, units: radarUnits, refreshLanguage };
}
/** The pictures to go to before and after the one shown at a time, null where the period has none: of several with one time only the last is ever shown, and one from before the period only at its start. */
function neighbours(frames, ms, field, start, end) {
  const i = VDRViewUtil.lastAtOrBefore(frames, ms, field), now = i < 0 ? -Infinity : frames[i][field], next = frames[i + 1];
  let j = i - 1;
  while (j >= 0 && frames[j][field] === now) j--;
  return [now > start && frames[j] || null, next && next[field] <= end ? next : null];
}
/** In how many columns n pictures, `shape` times as high as wide, come out largest: 8 px lie between them, and 26 px under each for its name and time. */
function columnsFor(n, width, height, shape) {
  const size = (across) => Math.min((width + 8) / across - 8, ((height + 8) / Math.ceil(n / across) - 34) / shape);
  let best = 1;
  for (let across = 2; across <= n; across++) if (size(across) > size(best)) best = across;
  return best;
}
/** Lines no wider than `width`, broken at spaces where there are any. */
function wrapText(text, width, measure) {
  const out = [];
  let line = '';
  for (const part of text.match(/\S+\s*|\s+/g) || []) {
    if (measure(line + part.trimEnd()) <= width) { line += part; continue; }
    if (line) { out.push(line.trimEnd()); line = ''; }
    for (const ch of part) { if (line && measure(line + ch) > width) { out.push(line); line = ''; } line += ch; }
  }
  if (line.trim()) out.push(line.trimEnd());
  return out;
}
/**
 * What is drawn in a saved picture, in rows above it, as wide as the picture. The rows are laid out first, as setting the size of a canvas clears it.
 * @param {CanvasRenderingContext2D} g @param {number} width @param {number} ratio pixels of the picture to one of the page
 * @param {{ name: string, color: string, dash?: number[], sign?: (x: number, y: number) => void }[]} items a line in the colour, or a sign of its own around a place
 */
function legend(g, width, ratio, items) {
  const font = 13 * ratio + 'px sans-serif', first = 8 * ratio;
  let pen = first, row = 0;
  g.font = font;
  const keys = items.map(item => {
    const wide = g.measureText(item.name).width + 38 * ratio;
    if (pen > first && pen + wide > width) { pen = first; row++; }
    pen += wide;
    return { ...item, x: pen - wide, y: (row * 18 + 14) * ratio };
  });
  return { height: (row * 18 + 24) * ratio, draw() {
    g.font = font; g.lineWidth = 3 * ratio;
    for (const { name, color, dash = [], sign, x, y } of keys) {
      if (sign) sign(x + 9 * ratio, y);
      else { g.strokeStyle = color; g.setLineDash(dash.map(d => d * ratio)); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 18 * ratio, y); g.stroke(); }
      g.fillStyle = '#132f43'; g.fillText(name, x + 23 * ratio, y + 4.5 * ratio);
    }
  } };
}
/** A picture as a PNG with a strip under it that says what it is, its letters no smaller than `least`; null where the browser cannot make one. The curves (view_plot.js) and the map (view_map.js) are saved the same way. */
function captioned(picture, w, h, lines, least = 13) {
  const size = Math.max(least, Math.round(Math.max(w, 640) / 64)), pad = Math.round(size * 0.8), font = size + 'px system-ui, "Microsoft JhengHei", sans-serif';
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  ctx.font = font;
  const rows = lines.flatMap(line => wrapText(line, w - 2 * pad, text => ctx.measureText(text).width));
  canvas.width = w; canvas.height = h + 2 * pad + Math.round(rows.length * size * 1.5);
  ctx.drawImage(picture, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, h, w, canvas.height - h);
  ctx.fillStyle = '#132f43'; ctx.font = font; ctx.textBaseline = 'middle';
  rows.forEach((text, i) => ctx.fillText(text, pad, h + pad + (i + 0.5) * size * 1.5));
  return new Promise(done => canvas.toBlob(done, 'image/png'));
}
return { create, createCache, neighbours, columnsFor, wrapText, legend, captioned };
})();
