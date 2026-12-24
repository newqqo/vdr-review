// @ts-check
// 事件筆記：每行一個時間和一句話，標在曲線與事件序列上；時間讀不出來或不在時段內的行，在欄位下方指出。也包含「記下此刻」的一行輸入。可在 Node 載入。
// Event notes, one line each: a time and what happened. They are marked on the curves and in the list of events; lines whose time cannot be read or
// lies outside the period are named under the field. Also "Mark": a one-line field for a note of this moment. Loads in Node.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  const { eventNotes, noteStamp } = inNode ? require('./review_state.js') : root.ReviewState;

  /**
   * @param {Pick<VDRViewContext, '$' | 'text' | 'fmtDT' | 'W0' | 'W1' | 'tz' | 'ofs' | 'reviewStart' | 'reviewEnd'> & { player: () => any, channel: () => string, changed: () => void }} deps
   *   player: the player once it is made; channel: the one listened to, named in a mark; changed: after the reviewer changed the notes
   */
  function create({ $, text, fmtDT, W0, W1, tz, ofs, reviewStart, reviewEnd, player, channel, changed }) {
    const field = $('events'), button = $('mark'), pop = $('markPop'), line = $('markText');
    /** Those inside the period: [time (UTC s), clock and label, label, the note itself]. @type {any[]} */
    let marks = [];
    const notes = () => eventNotes(field.value, reviewStart(), reviewEnd(), tz(), ofs() * 1000);

    /** Read the field again: after typing, and when the clock has moved. */
    function read() {
      const { rows, unresolved } = notes(), from = reviewStart(), to = reviewEnd();
      const inside = rows.filter(r => r.t >= from && r.t <= to), outside = rows.filter(r => !inside.includes(r)).map(r => r.line);
      marks = inside.map(r => [r.t / 1000, fmtDT(r.t).slice(11) + ' ' + r.label, r.label, r]);
      const lines = unresolved.length ? unresolved : outside;
      text('evst', unresolved.length ? 'notes.unresolved' : outside.length ? 'notes.outside' : 'notes.hint', { lines: lines.join(', ') });
      $('evst').classList.toggle('warn', !!unresolved.length);
    }

    /** The notes of a case file with their dates. A time alone belongs to the correction, the period and the time zone it was saved with. @param {any} x its settings @param {any} [origin] the file */
    function from(x, origin = {}) {
      const offset = (+(x.time_offset_s ?? ofs()) || 0) * 1000, zone = Number.isFinite(origin.tz_hours) ? Math.round(origin.tz_hours * 3600) : tz();
      const saved = Date.parse(origin.t0_utc), start = Number.isFinite(saved) ? saved : W0;
      const duration = Number.isFinite(x.note_duration_ms) && x.note_duration_ms > 0 ? x.note_duration_ms : W1 - W0;
      return eventNotes(x.events || '', start + offset, start + duration + offset, zone, offset, start !== W0 || duration !== W1 - W0).text;
    }

    field.oninput = () => { read(); changed(); };

    // "Mark": the field opens under the button (layout.js places it) for what happened at this moment (it may stay empty). Enter writes "@time channel text"
    // to the notes and gives the focus back to where it was; Esc cancels. No tab opens and the focus does not move to another panel (#79).
    /** @type {any} */ let before = null;
    let moment = 0;
    button.onmousedown = () => { if (pop.hidden) before = document.activeElement; };
    button.onclick = () => {
      if (!pop.hidden) { line.focus(); return; }
      moment = Math.round(W0 + player().currentTime * 1000);
      if (!before || before === document.body || !before.isConnected) before = button;
      $('markAt').textContent = $('clock').textContent;
      pop.hidden = false; line.value = ''; line.focus();
    };
    const close = () => {
      const back = before?.isConnected ? before : button;
      pop.hidden = true; line.value = ''; before = null;
      back.focus();
    };
    line.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Enter') {
        const note = line.value.trim();
        field.value += (field.value && !field.value.endsWith('\n') ? '\n' : '') + '@' + noteStamp(moment, tz()) + ' ' + channel() + (note ? ' ' + note : '');
        field.oninput();
        text('playstatus', 'markWritten', { time: $('markAt').textContent });
      }
      close();
    });

    return { read, from, marks: () => marks, text: () => notes().text, unresolved: () => notes().unresolved,
      /** Write the dates out: a time alone would mean another day or another place once the clock moves. */
      settle: () => { field.value = notes().text; } };
  }

  const api = { create };
  if (inNode) module.exports = api; else root.VDRNotes = api;
})(typeof self !== 'undefined' ? self : this);
