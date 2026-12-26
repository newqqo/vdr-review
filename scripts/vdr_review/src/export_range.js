// @ts-check
// 「匯出」裡選的起訖與聲道：音檔、逐字稿和影片共用同一組選擇。勾選的聲道就是正在聽的聲道，可以改勾；改聽別的聲道時重新跟上。
// The times and channels chosen in "Export", one choice for the audio, the transcript and the video. The channels ticked
// are those being heard; they can be changed, and follow again when other channels are heard.
const VDRExportRange = (() => {
'use strict';
/** @param {VDRViewContext & { au: any, sel: any, parseDT: (text: string) => number | null }} deps */
function create(deps) {
  const { $, esc, chLabel, uiError, fmtDT, CHS, W0, ofs, tNow, au, sel, parseDT } = deps;
  // On a short screen the new rows can all open below the fold. Scroll just this sheet, keeping
  // the summary (and therefore keyboard focus) in view even when there are many channels.
  const more = $('exportMore');
  more.addEventListener('toggle', () => {
    const body = more.parentElement;
    if (more.open && body && body.scrollHeight > body.clientHeight)
      body.scrollTop += more.getBoundingClientRect().top - body.getBoundingClientRect().top;
  });
  const box = $('exportChannels'), names = Object.keys(CHS);
  let ticked = /** @type {string[]} */ ([]), heard = '';
  const ticks = () => /** @type {HTMLInputElement[]} */ ([...box.querySelectorAll('input')]);
  const paint = () => { for (const tick of ticks()) tick.checked = ticked.includes(tick.value); };
  function follow() {
    const now = names.filter(ch => ch === sel.value || au.mix.extra.includes(ch));
    if (now.join() === heard) return;
    heard = now.join(); ticked = now; paint();
  }
  function build() {
    box.innerHTML = names.map(ch => '<label title="' + esc(chLabel(ch, 0, true)) + '"><input type="checkbox" value="' + esc(ch) + '"> <span>' + esc(chLabel(ch)) + '</span></label>').join('');
    $('exportChannelRow').hidden = names.length < 2;
    paint();
  }
  box.addEventListener('change', () => { ticked = ticks().filter(tick => tick.checked).map(tick => tick.value); });
  sel.addEventListener('change', follow);
  au.addEventListener('mixchange', follow);
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-playhead]'))) b.onclick = () => { $(b.dataset.playhead || '').value = fmtDT(Math.round(tNow() * 1000)); };
  build(); follow();
  const channels = () => { if (!ticked.length) throw uiError('exportNoChannel'); return ticked; };
  /** Start and end in the unmodified time of the recording, ms. The fields show corrected local time. */
  const times = () => {
    const [start, end] = ['exportStart', 'exportEnd'].map(id => {
      const t = parseDT($(id).value);
      if (t == null) { $(id).focus(); throw uiError('exportTimeUnread'); }
      return t - ofs() * 1000;
    });
    if (end <= start) throw uiError('videoRange');
    return [start, end];
  };
  /** The same in seconds from the start of the loaded range. */
  const seconds = () => times().map(t => (t - W0) / 1000);
  return { channels, times, seconds, refreshLanguage: build };
}
return { create };
})();
