// @ts-check
// 數位輸入（FURUNO sporadic）：目前各輸入的狀態與載入時段內的每次變化，狀態文字取自錄音內的設定。
// Digital inputs recorded by FURUNO VDRs: state now, and every change in the review window.
const VDRDigitalView = (() => {
'use strict';
/**
 * Builds the digital-input panel. S.refreshDigitalWindow(start, end) and S.digitalMarks are set here, as before the split.
 * @param {VDRViewContext} deps
 */
function create(deps) {
  const { $, tr, esc, html, errorText, infoNote, fmtDT, fmtClock, S, W0, W1, ofs, tNow, seekReport } = deps;
  // ---- 數位輸入變化（FURUNO sporadic）：載入時段內每次開關變化，狀態文字取自錄音內的設定 ----
  const { PAGE_ROWS, pageStart, lastAtOrBefore } = VDRViewUtil;
  const pageControls = (offset, count) => VDRViewUtil.pageControls(offset, count, tr, esc);
  let digitalRows = [], digitalCur = -2, digitalNowBody = null, digitalNowLast = '', digitalText = null;
  function digitalTick(t) {
    if (!digitalNowBody) return;
    const ms = Math.floor(t * 1000 + 0.0005), i = lastAtOrBefore(digitalRows, ms);
    const h = digitalNowBody(ms);
    if (h !== digitalNowLast) { digitalNowLast = h; const b = $('digitalNow'); if (b) b.innerHTML = h; }
    if (i === digitalCur) return;
    digitalCur = i;
    const list = $('digitalList');
    list.querySelector('tr.cur')?.classList.remove('cur');
    list.querySelector('tr[data-i="' + i + '"]')?.classList.add('cur');
  }
  if (S.extras) {
    const ex = S.extras, timeline = VDRFuruno.digitalTimeline(ex.digital), fu = S.cls.furuno;
    const allRows = [], errors = ex.errors.filter(e => e.kind === 'sporadic');
    const configs = new Map(), emptyInputs = [];
    function namesAt(ms) {
      const config = fu.digital_configs.length ? VDRFuruno.digitalConfigAt(fu, ms) : emptyInputs;
      if (!configs.has(config)) configs.set(config, new Map(config.map(d => [d.id, d])));
      return configs.get(config);
    }
    for (const [id, seq] of timeline) seq.forEach((r, k) => allRows.push({
      id, time: r.time, from: k ? seq[k - 1].state : null, to: r.state, uncertain: !!r.uncertain
    }));
    allRows.sort((a, b) => a.time - b.time || a.id - b.id);
    const stateText = (id, state, ms, uncertain) => {
      if (state == null) return '—';
      const d = namesAt(ms).get(id);
      return ((state ? d?.on : d?.off) || tr('digital.state', { state })) + (uncertain ? ' (' + tr('digital.uncertain') + ')' : '');
    };
    const inputText = (id, ms) => {
      const d = namesAt(ms).get(id);
      return d ? [d.category, d.name].filter(Boolean).join('｜') : tr('digital.input', { id });
    };
    digitalText = r => [inputText(r.id, r.time), '', stateText(r.id, r.from, r.time) + ' → ', stateText(r.id, r.to, r.time, r.uncertain)];
    const sinceCell = ms => ms >= W0 + ofs() * 1000 && ms < W1 + ofs() * 1000
      ? '<button type="button" class="etime" data-t="' + ms + '">' + esc(fmtClock(ms / 1000).slice(0, 8)) + '</button>' : esc(fmtDT(ms).slice(0, 19));
    let lastIndex = -2, lastNames = null, lastLanguage = '', offset = 0, changed = 0;
    digitalNowBody = ms => {
      const index = lastAtOrBefore(allRows, ms), names = namesAt(ms), language = VDRI18n.getLocale();
      if (index === lastIndex && names === lastNames && language === lastLanguage && digitalNowLast) return digitalNowLast;
      lastIndex = index; lastNames = names; lastLanguage = language;
      return [...timeline].map(([id, seq]) => {
        const r = seq[lastAtOrBefore(seq, ms)];
        return '<tr data-id="' + id + '"><td>' + esc(inputText(id, ms)) + '</td><td>' + (r ? '<b>' + esc(stateText(id, r.state, ms, r.uncertain)) + '</b>' : '—') + '</td><td>' + (r ? sinceCell(r.time) : '') + '</td></tr>';
      }).join('');
    };
    function digitalHTML() {
      digitalCur = -2;
      digitalNowLast = digitalNowBody(Math.floor(tNow() * 1000 + 0.0005));
      const changes = fu.digital_configs.length - 1;
      return (changes > 0 ? '<p class="warn">' + esc(tr('digital.configChanges', { count: changes })) + '</p>' : '')
        + (timeline.size ? '<h3>' + esc(tr('digital.now')) + '</h3><table class="streams digital now"><thead><tr><th>' + [tr('digital.col.input'), tr('digital.col.state'), tr('digital.col.since')].map(esc).join('</th><th>')
          + '</th></tr></thead><tbody id="digitalNow">' + digitalNowLast + '</tbody></table><h3>' + esc(tr('digital.changes')) + '</h3>' : '')
        + '<p class="note">' + esc(tr(timeline.size ? 'digital.summary' : 'digital.noRecords', { inputs: timeline.size, changed, changes: digitalRows.length })) + '</p>'
        + (errors.length ? '<p class="warn">' + esc(tr('digital.unreadable', { count: errors.length, message: errorText(errors[0].error) })) + '</p>' : '')
        + pageControls(offset, digitalRows.length)
        + (digitalRows.length ? '<table class="streams digital changes"><thead><tr><th>' + [tr('digital.col.time'), tr('digital.col.input'), tr('digital.col.change')].map(esc).join('</th><th>') + '</th></tr></thead><tbody>'
          + digitalRows.slice(offset, offset + PAGE_ROWS).map((r, i) => {
            const [label, , from, to] = digitalText(r);
            return '<tr data-i="' + (i + offset) + '"><td>' + sinceCell(r.time) + '</td><td>' + esc(label)
              + '</td><td>' + esc(from) + '<b>' + esc(to) + '</b></td></tr>';
          }).join('') + '</tbody></table>' : '')
        + infoNote(tr('digital.note'));
    }
    S.refreshDigitalWindow = (start, end) => {
      digitalNowLast = ''; // A clock change can invalidate a jump even if the state is unchanged.
      // The window end is included, as for the event sequence and the JRC event log.
      digitalRows = allRows.filter(r => r.time >= start && r.time <= end);
      S.digitalMarks = digitalRows.map(r => r.time);
      changed = new Set(digitalRows.map(r => r.id)).size;
      offset = 0;
      html('digitalCount', () => { $('digitalCount').title = tr('digital.count', { count: digitalRows.length }); return esc(String(digitalRows.length)); });
      html('digitalList', digitalHTML);
    };
    S.refreshDigitalWindow(W0, W1);
    $('digitalList').onclick = e => {
      const step = e.target.closest('[data-step]');
      if (step) {
        offset = pageStart(offset + +step.dataset.step * PAGE_ROWS, digitalRows.length);
        html('digitalList', digitalHTML); digitalTick(tNow()); return;
      }
      const b = e.target.closest('[data-t]');
      if (b) seekReport(+b.dataset.t);
    };
    $('digitalDetails').hidden = false;
  }
  return { tick: digitalTick,
    /** Changes in the review window. */
    rows: () => digitalRows,
    /** Cells of a change [input, '', from, to], or null without digital inputs. */
    text: () => digitalText };
}
return { create };
})();
