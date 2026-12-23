// @ts-check
// 播放列的「聲音」：音量、靜音、加強音，以及和目前聲道一起聽的其他聲道（可分左右耳）。只影響播放，不影響匯出。
// "Sound" on the play bar: volume, mute, enhanced sound, and other channels heard with the current one. Playback only.
const VDRSoundView = (() => {
'use strict';
const VOLUME_KEY = 'vdrreview:volume';
/** @param {VDRViewContext & { au: any, sel: any }} deps */
function create(deps) {
  const { $, tr, esc, chLabel, CHS, errorText, html, au, sel } = deps;
  const box = $('soundBox'), list = $('soundChannels'), names = Object.keys(CHS);
  /** The ear of each channel for this recording; a channel not listed is heard in both. @type {Record<string, string>} */
  const sides = {};
  try { const v = parseFloat(localStorage.getItem(VOLUME_KEY) || ''); if (v >= 0 && v <= 1) au.volume = v; } catch { /* the default volume */ }
  const failed = (e) => { html('playstatus', () => esc(tr('sound.failed', { message: errorText(e) }))); };
  const change = (next) => { au.setMix(next).catch(failed); paint(); };
  function paint() {
    const { extra, enhanced } = au.mix, silent = au.muted || au.volume === 0;
    $('soundVolume').value = Math.round(au.volume * 100); $('soundVolume').setAttribute('aria-valuetext', Math.round(au.volume * 100) + '%');
    $('soundMute').setAttribute('aria-pressed', String(au.muted)); $('soundEnhance').checked = enhanced;
    // What differs from plain sound shows on the closed button too.
    const state = [silent && tr('sound.muted'), enhanced && tr('sound.enhanced'), extra.length && tr('sound.more', { count: extra.length })].filter(Boolean).join(tr('conn.sep'));
    $('soundState').textContent = state; box.classList.toggle('changed', !!state);
    $('soundWaves').setAttribute('d', silent ? 'm16 9 5 6m0-6-5 6' : 'M16 9a4 4 0 0 1 0 6m2.5-8.5a8 8 0 0 1 0 11');
    for (const row of list.querySelectorAll('[data-ch]')) {
      const ch = row.dataset.ch, main = ch === au.channel, on = main || extra.includes(ch), tick = row.querySelector('input'), ear = row.querySelector('select');
      tick.checked = on; tick.disabled = main; row.classList.toggle('main', main); ear.disabled = !on; ear.value = sides[ch] || 'both';
    }
  }
  function build() {
    list.innerHTML = names.map(ch => '<div class="sound-row" data-ch="' + esc(ch) + '"><label title="' + esc(chLabel(ch, 0, true)) + '"><input type="checkbox"> <span>' + esc(chLabel(ch)) + '</span></label>'
      + '<select aria-label="' + esc(tr('sound.ear', { channel: chLabel(ch) })) + '">' + VDRListen.SIDES.map(side => '<option value="' + side + '">' + esc(tr('sound.' + side)) + '</option>').join('') + '</select></div>').join('');
    $('soundMix').hidden = names.length < 2;
    paint();
  }
  list.addEventListener('change', (e) => {
    const row = e.target.closest('[data-ch]'), ch = row.dataset.ch, { extra } = au.mix;
    if (e.target.matches('select')) { sides[ch] = e.target.value; change({ sides }); }
    else change({ extra: e.target.checked ? [...extra, ch] : extra.filter(x => x !== ch) });
  });
  $('soundVolume').oninput = (e) => {
    au.volume = +e.target.value / 100; au.muted = false; paint();
    try { localStorage.setItem(VOLUME_KEY, String(au.volume)); } catch { /* kept for this page only */ }
  };
  const mute = () => { if (au.volume === 0) { au.volume = 1; au.muted = false; } else au.muted = !au.muted; paint(); };
  $('soundMute').onclick = mute;
  $('soundEnhance').onchange = (e) => change({ enhanced: e.target.checked });
  // The current channel changed: the player may have swapped it with one that was already heard.
  sel.addEventListener('change', paint);
  // Channels are also added from the transcript.
  au.addEventListener('mixchange', paint);
  build();
  return { mute, refreshLanguage: build };
}
return { create };
})();
