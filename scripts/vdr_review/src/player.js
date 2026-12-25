// @ts-check
// 播放器：把 stream.js 讀出的短段 WAV 接在瀏覽器的 <audio> 上播，其他部分看到的是一條連續的時間軸。
// The player: a native <audio> plays short WAV chunks read from the store (stream.js), while every consumer sees one
// stable global timeline. Seeks/channel changes invalidate stale asynchronous reads.
(function (/** @type {any} */ root) {
'use strict';
/** Why the position changed: 'user' (a jump), 'channel', 'buffer' (the next chunk, or the same sound prepared again) or what the caller of prepare() gives.
 * `repeat`: the browser reports a jump again that was already told.
 * @typedef {{ type: string, target: any, currentTarget: any, reason?: string, repeat?: boolean }} PlayerEvent */
const own = typeof module !== 'undefined' && module.exports;
const I18N = own ? require('./i18n_core.js') : root.VDRI18n, { MAX_RANGE_SECONDS } = own ? require('./stream.js') : root.VDRStream;
const ui = (key, params) => I18N.t('core.' + key, params), coreError = (key, params) => I18N.error('core.' + key, params);
/**
 * @param {{ element: any, store: any, channel: string, status?: (text: string, meta: { key: string, params: any, paramKeys?: any } | null) => void,
 *   onUpdate?: (player: any) => void, chunkSeconds?: number,
 *   mix?: (parts: { pcm: Int16Array, rate: number, side?: string, lead?: number }[], options: { seconds: number, enhanced?: boolean }) => any }} deps
 */
function create({ element, store, channel, status = () => {}, onUpdate = () => {}, chunkSeconds = 60, mix = (parts, options) => root.VDRListen.mix(parts, options) }) {
  if (!element || !store.channels[channel]) throw coreError('stream.playerChannel');
  if (!Number.isFinite(chunkSeconds) || chunkSeconds < 1 || chunkSeconds > MAX_RANGE_SECONDS) throw coreError('stream.bufferLength');
  const listeners = new Map(), nativeListeners = [];
  let currentChannel = channel, current = null, next = null, pending = null, generation = 0;
  let anchor = 0, desiredPlaying = false, loading = false, dead = false, error = null, nativeSeekReason = 'user';
  let preloadPromise = null, preloadToken = 0, preloadController = null, loadController = null;
  element.controls = false; element.preload = 'auto';
  const clamp = t => Math.max(0, Math.min(store.duration, Number.isFinite(+t) ? +t : 0));
  function emit(type, reason, repeat = false) {
    const event = /** @type {PlayerEvent} */ ({ type, target: api, currentTarget: api });
    if (reason) event.reason = reason;
    if (repeat) event.repeat = true;
    for (const item of [...(listeners.get(type) || [])]) {
      if (item.once) api.removeEventListener(type, item.fn);
      // As with the browser's own events, an error in one listener is reported and stops neither the others nor the sound.
      try { item.fn.call(api, event); } catch (e) { queueMicrotask(() => { throw e; }); }
    }
    onUpdate(api);
  }
  function globalTime() {
    if (loading || !current) return anchor;
    if (current.end === store.duration && (element.ended || element.currentTime >= current.pcmDuration)) return store.duration;
    return clamp(current.start + (element.currentTime || 0));
  }
  function revoke(part) { if (part?.url) root.URL.revokeObjectURL(part.url); }
  function clearNext() {
    preloadToken++; preloadController?.abort(); preloadController = null;
    revoke(next); next = null; preloadPromise = null;
  }
  function fail(e) {
    if (dead) return;
    if (error === e && !desiredPlaying && !loading) return;
    anchor = globalTime(); error = e; desiredPlaying = false; loading = false;
    loadController?.abort(); clearNext(); element.pause(); revoke(current); current = null;
    status(typeof I18N.errorText === 'function' ? I18N.errorText(e) : e.message || String(e),
      e.i18nKey ? { key: e.i18nKey, params: e.i18nParams, paramKeys: e.i18nParamKeys } : null); emit('error'); emit('pause');
  }
  // Channels heard with the current one, the ear of each, and the enhancement (listen.js). Playback only.
  let extra = [], sides = {}, enhanced = false;
  const plain = ch => !enhanced && !extra.length && (sides[ch] || 'both') === 'both';
  async function makeMix(ch, start, signal) {
    const Listen = root.VDRListen, until = Math.min(store.duration, start + chunkSeconds);
    const from = name => enhanced ? Listen.warmStart(start, store.channels[name].rate) : start;
    // A slower channel can have no sample left in the last instant of the recording.
    const has = name => { const r = store.channels[name].rate; return Math.round(until * r) > Math.round(from(name) * r); };
    const names = [ch, ...extra.filter(has)], even = enhanced, ears = names.map(name => sides[name] || 'both');
    const tail = even ? Math.min(store.duration, until + Listen.TAIL_SECONDS) : until;
    // readRange() queues the reads, so one after another costs no more than all at once.
    const read = await Promise.all(names.map(name => store.readRange(name, from(name), tail, { signal })));
    if (dead || signal?.aborted) return null;
    const main = read[0], begin = Math.round(start * main.rate) / main.rate, end = Math.round(until * main.rate) / main.rate;
    const sound = await mix(read.map((r, i) => ({ pcm: r.pcm, rate: r.rate, side: ears[i], lead: start - r.start })), { seconds: end - begin, enhanced: even });
    if (dead || signal?.aborted) return null;
    return { start: begin, end, ...sound };
  }
  async function makeChunk(ch, start, signal) {
    const result = plain(ch) ? await store.readRange(ch, start, Math.min(store.duration, start + chunkSeconds), { signal }) : await makeMix(ch, start, signal);
    if (dead || signal?.aborted) return null;
    const wide = result.channels || 1;
    const blob = new root.Blob([root.DSP.wavHeader(result.pcm.length, result.rate, wide), result.pcm], { type: 'audio/wav' });
    // A shared timeline can end between two samples of the active channel.
    // Do not preload an empty sub-sample tail after its final playable sample.
    const end = Math.round(result.end * result.rate) === Math.round(store.duration * result.rate)
      ? store.duration : result.end;
    return { channel: ch, start: result.start, end, pcmDuration: result.pcm.length / wide / result.rate, url: root.URL.createObjectURL(blob) };
  }
  function preload() {
    if (dead || loading || !current || current.end >= store.duration || preloadPromise || next) return;
    const token = ++preloadToken, ch = currentChannel, start = current.end;
    preloadController = new root.AbortController();
    preloadPromise = makeChunk(ch, start, preloadController.signal).then(part => {
      if (dead || token !== preloadToken || ch !== currentChannel || !current || current.end !== start) { revoke(part); return; }
      next = part;
    }).catch(e => { if (!dead && token === preloadToken) {
      const message = typeof I18N.errorText === 'function' ? I18N.errorText(e) : e.message;
      const params = { ...(e.i18nParams || {}), message };
      const paramKeys = e.i18nKey ? { ...e.i18nParamKeys, message: e.i18nKey } : undefined;
      status(ui('stream.nextBuffer', params), { key: 'core.stream.nextBuffer', params, paramKeys });
    } })
      .finally(() => { if (token === preloadToken) preloadPromise = null; });
  }
  function waitMetadata(url, token, signal) {
    return new Promise((resolve, reject) => {
      const loaded = () => { cleanup(); resolve(token === generation && !dead); };
      const failed = () => { cleanup(); reject(coreError('stream.wavFailed')); };
      const canceled = () => { cleanup(); resolve(false); };
      const timer = root.setTimeout(() => { cleanup(); reject(coreError('stream.timeout')); }, 30000);
      const cleanup = () => {
        root.clearTimeout(timer); element.removeEventListener('loadedmetadata', loaded);
        element.removeEventListener('error', failed); signal.removeEventListener('abort', canceled);
      };
      element.addEventListener('loadedmetadata', loaded, { once: true });
      element.addEventListener('error', failed, { once: true });
      signal.addEventListener('abort', canceled, { once: true });
      element.src = url; element.load();
    });
  }
  async function prepareAt(time, force = false, reason = 'user') {
    if (dead) throw coreError('stream.playerClosed');
    const target = clamp(time), ch = currentChannel;
    if (!force && !loading && current?.channel === ch && target >= current.start && target < current.end) {
      anchor = target; nativeSeekReason = reason; element.currentTime = target - current.start; emit('timeupdate', 'jump'); emit('seeked', reason); return;
    }
    const token = ++generation; loadController?.abort(); loadController = new root.AbortController();
    const signal = loadController.signal;
    anchor = target; loading = true; error = null; nativeSeekReason = reason;
    element.pause(); emit('seeking', reason); emit('timeupdate', 'jump'); status(ui('stream.preparing'), { key: 'core.stream.preparing', params: {} });
    const rate = store.channels[ch].rate;
    const start = Math.round(target * rate) >= Math.round(store.duration * rate) ? Math.max(0, store.duration - chunkSeconds)
      : reason === 'buffer' ? target : Math.floor(target / chunkSeconds) * chunkSeconds;
    // With slow storage, the previous chunk may end before its preload
    // finishes. Join that read instead of aborting and starting it over.
    if (preloadPromise && current?.channel === ch && target >= current.end && target < current.end + chunkSeconds) {
      await preloadPromise;
      if (dead || token !== generation) return;
    }
    // A previous chunk can end on a sample-rounded boundary; reuse a preloaded
    // chunk by its actual start instead of re-rounding the native timeline.
    let part = null;
    if (next?.channel === ch && target >= next.start && target < next.end) { part = next; next = null; }
    clearNext();
    if (!part) part = await makeChunk(ch, start, signal);
    if (dead || token !== generation) { revoke(part); return; }
    const old = current; current = part;
    let accepted;
    try { accepted = await waitMetadata(part.url, token, signal); }
    finally { revoke(old); }
    if (!accepted) return;
    element.currentTime = Math.min(part.end - part.start, Math.max(0, target - part.start));
    loading = false; anchor = target; status('', null); emit('loadedmetadata'); emit('seeked', reason); emit('timeupdate');
    if (!desiredPlaying) return;
    // A jump to the end stops there, as playing up to it does.
    if (target >= store.duration) { desiredPlaying = false; emit('pause'); emit('ended'); return; }
    await element.play();
    if (desiredPlaying) preload();
  }
  function prepare(time = globalTime(), force = false, reason = 'user') {
    if (!arguments.length && loading && pending) return pending;
    const operation = prepareAt(time, force, reason), token = generation;
    pending = operation.catch(e => {
      if (e.name === 'AbortError' || token !== generation || dead) return;
      fail(e); throw e;
    });
    // The currentTime property setter cannot return a promise. Mark this as
    // handled while leaving the returned promise rejectable for explicit calls.
    pending.catch(() => {}); return pending;
  }
  function listen(type, fn) { element.addEventListener(type, fn); nativeListeners.push([type, fn]); }
  const api = {
    get currentTime() { return globalTime(); },
    set currentTime(t) { prepare(clamp(t)); },
    get duration() { return store.duration; },
    get paused() { return !desiredPlaying; },
    get ended() { return !desiredPlaying && globalTime() >= store.duration; },
    get seeking() { return loading; },
    get readyState() { return loading ? 0 : element.readyState; },
    get error() { return error; },
    get channel() { return currentChannel; },
    /** Where playing begins again after the end; the start when not given. @type {(() => number) | null} */
    again: null,
    get playbackRate() { return element.playbackRate; },
    set playbackRate(v) { element.playbackRate = v; emit('ratechange'); },
    get volume() { return element.volume; }, set volume(v) { element.volume = v; },
    get muted() { return element.muted; }, set muted(v) { element.muted = !!v; },
    async play() {
      if (dead) throw coreError('stream.playerClosed');
      if (globalTime() >= store.duration) await prepare(api.again?.() ?? 0);
      // Stopped just where one piece of sound ends: the browser would start that piece again.
      else if (!loading && current && globalTime() >= current.end) await prepare(current.end, true, 'buffer');
      if (!desiredPlaying) { desiredPlaying = true; emit('play'); }
      try {
        if (loading) await pending;
        else if (!current) await prepare(globalTime());
        if (desiredPlaying && !loading) await element.play();
        preload();
      } catch (e) {
        // A pause or a jump before the browser has started the sound ends this request; it is not a failure,
        // and what was asked for since then goes on.
        if (e.name === 'AbortError') return;
        fail(e); throw e;
      }
    },
    pause() {
      anchor = globalTime(); const changed = desiredPlaying; desiredPlaying = false; element.pause();
      if (changed) emit('pause');
    },
    async setChannel(ch) {
      if (!store.channels[ch]) throw coreError('stream.channel', { channel: ch });
      if (ch === currentChannel) return pending;
      // Going to a channel that is already heard keeps the same ones audible: the two change places.
      const t = globalTime(), at = extra.indexOf(ch);
      if (at >= 0) extra[at] = currentChannel;
      currentChannel = ch; clearNext();
      return prepare(t, true, 'channel');
    },
    get mix() { return { extra: [...extra], sides: { ...sides }, enhanced }; },
    /** Which channels are heard with the current one, the ear of each ('both', 'left', 'right') and the enhancement. */
    async setMix(next) {
      const wanted = [...new Set(next.extra ?? extra)].filter(ch => ch !== currentChannel);
      for (const ch of wanted) if (!store.channels[ch]) throw coreError('stream.channel', { channel: ch });
      const before = JSON.stringify([extra, sides, enhanced]), t = globalTime();
      extra = wanted; sides = { ...(next.sides ?? sides) }; enhanced = !!(next.enhanced ?? enhanced);
      if (JSON.stringify([extra, sides, enhanced]) === before) return pending;
      clearNext(); emit('mixchange');
      // Like the next piece of the same sound: the position stays and a line being typed is left open.
      return prepare(t, true, 'buffer');
    },
    prepare,
    addEventListener(type, fn, options = /** @type {{ once?: boolean }} */ ({})) {
      if (!listeners.has(type)) listeners.set(type, []);
      if (!listeners.get(type).some(item => item.fn === fn)) listeners.get(type).push({ fn, once: !!options.once });
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(item => item.fn !== fn));
    },
    destroy() {
      if (dead) return;
      anchor = globalTime(); dead = true; generation++; loadController?.abort(); desiredPlaying = false; loading = false;
      element.pause(); clearNext(); revoke(current); current = null;
      for (const [type, fn] of nativeListeners) element.removeEventListener(type, fn);
      element.removeAttribute('src'); element.load(); listeners.clear();
    }
  };
  listen('timeupdate', () => {
    if (dead || loading || !current) return;
    anchor = globalTime(); emit('timeupdate');
    if (desiredPlaying && current.end - anchor <= 12) preload();
  });
  // Every seek above has already emitted its own seeked. The native element
  // reports the same seek again when it finishes, which can be much later on
  // a busy machine, so mark it as a repeat rather than a new seek.
  listen('seeked', () => { if (!dead && !loading) emit('seeked', nativeSeekReason, true); });
  listen('playing', () => { if (!dead && !loading && desiredPlaying) emit('playing'); });
  listen('error', () => {
    if (dead || loading || !current) return; // Initial load errors are handled by waitMetadata.
    const code = element.error?.code;
    fail(coreError(code ? 'stream.interruptedCode' : 'stream.interrupted', { code }));
  });
  listen('ended', () => {
    if (dead || loading || !current) return;
    // A repeated piece that ends here has gone back in the same moment: the browser has stopped, but this is no longer the end.
    if (element.ended === false) { if (desiredPlaying) element.play().catch(e => { if (e.name !== 'AbortError') fail(e); }); return; }
    anchor = current.end;
    if (anchor >= store.duration) { desiredPlaying = false; emit('timeupdate'); emit('pause'); emit('ended'); return; }
    if (desiredPlaying) prepare(anchor, true, 'buffer');
  });
  return Object.assign(api, { ready: prepare(0) });
}
const api = { create };
root.VDRPlayer = api;
if (own) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
