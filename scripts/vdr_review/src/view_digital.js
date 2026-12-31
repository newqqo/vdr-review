// @ts-check
// 數位與類比輸入（FURUNO sporadic、HLD-B 的 $VRXDR、Danelec 的接點、句子裡自帶名稱的開關）：目前各輸入的狀態與數值、載入時段內的每次開關變化，名稱、狀態文字與換算取自錄音內的設定。
// Digital and analog inputs recorded by FURUNO, HLD-B and Danelec VDRs: state and value now, and every on/off change in the review window.
const VDRDigitalView = (() => {
'use strict';
/**
 * Builds the inputs panel. S.refreshDigitalWindow(start, end) and S.digitalMarks are set here, as before the split.
 * @param {VDRViewContext} deps
 */
function create(deps) {
  const { $, tr, esc, html, errorText, infoNote, fmtDT, fmtClock, S, W0, W1, reviewStart, reviewEnd, tNow, queryMs, seekReport } = deps;
  const { PAGE_ROWS, pageStart, lastAtOrBefore, lastT, wholeSecond, signed, ago } = VDRViewUtil;
  const pageControls = (offset, count) => VDRViewUtil.pageControls(offset, count, tr, esc);
  // Changes in the window: all, those that count as events, and those listed now (the events, or every change of the chosen input).
  let windowRows = [], digitalRows = [], listed = [], digitalCur = -2, digitalNowBody = null, digitalNowLast = '', digitalText = null, analogBody = null, analogLast = '';
  const panel = $('digitalDetails');
  function digitalTick(t) {
    if (!digitalNowBody || panel.open === false) return;   // opening the panel shows the current moment
    const ms = queryMs(t), i = lastAtOrBefore(listed, ms);
    const h = digitalNowBody(ms);
    if (h !== digitalNowLast) { digitalNowLast = h; const b = $('digitalNow'); if (b) b.innerHTML = h; }
    const v = analogBody(ms);
    if (v !== analogLast) { analogLast = v; const b = $('analogNow'); if (b) b.innerHTML = v; }
    if (i === digitalCur) return;
    digitalCur = i;
    const list = $('digitalList');
    list.querySelector('tr.cur')?.classList.remove('cur');
    list.querySelector('tr[data-i="' + i + '"]')?.classList.add('cur');
  }
  // Contacts come from sentences (inputs.js). FURUNO states come from its own records, with the settings of each block, and
  // its recordings may have switches in sentences as well.
  const contacts = S.extras ? null : S.inputs, more = S.inputs?.switches, named = !!(contacts?.named || more);
  const sent = contacts && more ? { digital: [...contacts.digital, ...more.digital], timeline: new Map([...contacts.timeline, ...more.timeline]) } : contacts || more;
  const sentAt = id => sent?.digital.find(d => d.id === id);
  if (S.extras || contacts) {
    const timeline = new Map([...(contacts ? [] : VDRFuruno.digitalTimeline(S.extras.digital)), ...(sent?.timeline || [])]), fu = S.cls.furuno, analog = S.inputs?.analog || [];
    const allRows = [], errors = contacts ? [] : S.extras.errors.filter(e => e.kind === 'sporadic');
    const configs = new Map(), emptyInputs = [];
    function namesAt(ms) {
      const config = !contacts && fu.digital_configs.length ? VDRFuruno.digitalConfigAt(fu, ms) : emptyInputs;
      if (!configs.has(config)) {
        // Inputs to which the settings give one name are told apart by their numbers.
        const said = d => d.category + '\n' + d.name, names = config.map(said), alike = new Set(names.filter((name, i) => names.indexOf(name) !== i));
        configs.set(config, new Map([...config.map(d => alike.has(said(d)) ? { ...d, alike: true } : d), ...(sent?.digital || [])].map(d => [d.id, d])));
      }
      return configs.get(config);
    }
    const numbered = (d, name) => name + (d.alike ? ' (' + tr('digital.input', { id: d.id }) + ')' : '');
    for (const [id, seq] of timeline) seq.forEach((r, k) => { if (!r.quiet) allRows.push({
      id, time: r.time, from: k ? seq[k - 1].state : null, to: r.state, uncertain: !!r.uncertain, late: !!r.late
    }); });
    allRows.sort((a, b) => a.time - b.time || a.id - b.id);
    const stateText = (id, state, ms, uncertain) => {
      if (state == null) return '—';
      const d = namesAt(ms).get(id);
      return ((state ? d?.on : d?.off) || tr('digital.state', { state })) + (uncertain ? ' (' + tr('digital.uncertain') + ')' : '');
    };
    const inputText = (id, ms) => {
      const d = namesAt(ms).get(id);
      return d ? numbered(d, [d.category, d.name].filter(Boolean).join('｜')) : tr('digital.input', { id });
    };
    // Many recordings give an input the same text as category and as name: the panel writes it once.
    const inputLabel = (id, ms) => { const d = namesAt(ms).get(id); return d && d.category === d.name ? numbered(d, d.name) : inputText(id, ms); };
    digitalText = r => [inputText(r.id, r.time), '', stateText(r.id, r.from, r.time) + ' → ', stateText(r.id, r.to, r.time, r.uncertain) + (r.late ? ' (' + tr('digital.orEarlier') + ')' : '')];
    const sinceCell = ms => ms >= reviewStart() && ms < reviewEnd()
      ? '<button type="button" class="etime" data-t="' + ms + '">' + esc(fmtClock(wholeSecond(ms / 1000)).slice(0, 8)) + '</button>' : esc(fmtDT(ms).slice(0, 19));
    let lastIndex = '', lastNames = null, lastLanguage = '', offset = 0, only = /** @type {any} */ (null), counts = new Map();
    const inputs = [...timeline];
    let busy = /** @type {Set<any>} */ (new Set());   // those that change all the time in the period
    const choose = () => { offset = 0; listed = only == null ? digitalRows : windowRows.filter(r => r.id === only); };
    // A contact that stopped reporting has no known state; a state recorded on change (FURUNO) holds until the next one.
    const pauses = new Map((sent?.digital || []).map(d => [d.id, d.pause]));
    const stopped = (id, r, ms) => r.until != null && ms - r.until > (pauses.get(id) || VDRInputs.PAUSE);
    digitalNowBody = ms => {
      const now = inputs.map(([id, seq]) => { const i = lastAtOrBefore(seq, ms); return i >= 0 && stopped(id, seq[i], ms) ? -2 - i : i; });
      const index = now.join(), names = namesAt(ms), language = VDRI18n.getLocale();
      if (index === lastIndex && names === lastNames && language === lastLanguage && digitalNowLast) return digitalNowLast;
      lastIndex = index; lastNames = names; lastLanguage = language;
      return inputs.map(([id, seq], k) => {
        const r = seq[now[k]], gone = now[k] < -1 && seq[-2 - now[k]];
        return '<tr data-id="' + id + '"><td>' + esc(inputLabel(id, ms)) + '</td><td>' + (r ? '<b>' + esc(stateText(id, r.state, ms, r.uncertain)) + '</b>' : '—') + '</td><td>'
          + (r ? sinceCell(r.time) + (r.quiet || r.late ? ' <span class="note">' + esc(tr('digital.orEarlier')) + '</span>' : '')
            : gone ? '<span class="note">' + esc(tr('digital.stopped', { time: fmtClock(wholeSecond(gone.until / 1000)).slice(0, 8) })) + '</span>' : '') + '</td><td>'
          + (counts.has(id) ? '<button type="button" class="linkbtn" data-only="' + id + '" aria-pressed="' + (only === id) + '" title="' + esc(tr('digital.only')) + '">' + counts.get(id) + '</button>' : '') + '</td></tr>';
      }).join('');
    };
    // The latest reading of each analog input, with its age once that has to be said (the conning panel's 10 s).
    const minus = text => text.replace('-', '−');
    const analogValue = (a, x) => a.kind === 'rudder' || a.kind === 'order' ? signed(x.value, '°') : minus(x.value.toFixed(1)) + (a.unit ? ' ' + a.unit : '');
    analogBody = ms => analog.map(a => {
      const x = a.samples[lastT(a.samples, ms)], age = x ? Math.round((ms - x.t) / 1000) : 0;
      return '<tr' + (x ? ' title="' + esc(tr('digital.analogAt', { id: a.id, time: fmtClock(x.t / 1000) })) + '"' : '') + '><td>' + esc([a.category, a.name || tr('digital.analogInput', { id: a.id })].filter(Boolean).join('｜')) + '</td><td>' + (!x ? '—' : x.value != null ? '<b>' + esc(analogValue(a, x)) + '</b>'
        : '<span class="' + (a.scaled ? 'warn' : 'note') + '">' + esc(tr(a.scaled ? 'digital.outOfRange' : 'digital.noScale')) + '</span>') + '</td><td>'
        + (x ? esc(a.rawUnit ? minus(x.raw.toFixed(2)) + ' ' + a.rawUnit : String(x.raw)) + (age > 10 ? ' <span class="note">' + esc(ago(ms - x.t, tr)) + '</span>' : '') : '') + '</td></tr>';
    }).join('');
    function digitalHTML() {
      digitalCur = -2;
      digitalNowLast = digitalNowBody(queryMs(tNow()));
      analogLast = analogBody(queryMs(tNow()));
      const changes = contacts ? 0 : fu.digital_configs.length - 1;
      return (changes > 0 ? '<p class="warn">' + esc(tr('digital.configChanges', { count: changes })) + '</p>' : '')
        + '<div class="inputs"><div>' + (analog.length ? '<h3>' + esc(tr('digital.analog')) + '</h3><table class="streams digital now"><thead><tr><th>' + [tr('digital.col.name'), tr('digital.col.value'), tr('digital.col.raw')].map(esc).join('</th><th>')
          + '</th></tr></thead><tbody id="analogNow">' + analogLast + '</tbody></table>' + infoNote(tr('digital.analogNote')) : '')
        + (timeline.size ? '<h3>' + esc(tr('digital.now')) + '</h3><table class="streams digital now"><thead><tr><th>' + [tr('digital.col.input'), tr('digital.col.state'), tr('digital.col.since'), tr('digital.col.count')].map(esc).join('</th><th>')
          + '</th></tr></thead><tbody id="digitalNow">' + digitalNowLast + '</tbody></table>' : '') + '</div><div>'
        + (timeline.size ? '<h3 class="changes-of">' + esc(tr('digital.changes'))
          + (only == null ? '' : ' · ' + esc(inputLabel(only, tNow() * 1000)) + ' <button type="button" class="linkbtn" data-only="">' + esc(tr('digital.showAll')) + '</button>') + '</h3>' : '')
        + '<p class="note">' + esc(tr(timeline.size ? 'digital.summary' : 'digital.noRecords', { inputs: timeline.size, changed: counts.size, changes: windowRows.length })) + '</p>'
        + (digitalRows.length < windowRows.length ? '<p class="note">' + esc(tr('digital.busy', { count: [...counts.keys()].filter(id => busy.has(id)).length, changes: windowRows.length - digitalRows.length })) + '</p>' : '')
        + (errors.length ? '<p class="warn">' + esc(tr('digital.unreadable', { count: errors.length, message: errorText(errors[0].error) })) + '</p>' : '')
        + pageControls(offset, listed.length)
        + (listed.length ? '<table class="streams digital changes"><thead><tr><th>' + [tr('digital.col.time'), tr('digital.col.input'), tr('digital.col.change')].map(esc).join('</th><th>') + '</th></tr></thead><tbody>'
          + listed.slice(offset, offset + PAGE_ROWS).map((r, i) => {
            const [, , from, to] = digitalText(r), label = inputLabel(r.id, r.time);
            return '<tr data-i="' + (i + offset) + '"><td>' + sinceCell(r.time) + '</td><td>' + esc(label)
              + '</td><td>' + esc(from) + '<b>' + esc(to) + '</b></td></tr>';
          }).join('') + '</tbody></table>' : '') + '</div></div>'
        + infoNote([contacts?.named ? '' : tr(contacts ? contacts.layout ? 'digital.layoutNote' : 'digital.contactNote' : 'digital.note'), named ? tr('digital.namedNote') : ''].filter(Boolean).join(' '));
    }
    S.refreshDigitalWindow = (start, end) => {
      digitalNowLast = ''; // A clock change can invalidate a jump even if the state is unchanged.
      // The window end is included, as for the event sequence and the JRC event log.
      windowRows = allRows.filter(r => r.time >= start && r.time <= end);
      counts = new Map();
      for (const r of windowRows) counts.set(r.id, (counts.get(r.id) || 0) + 1);
      busy = new Set([...counts.keys()].filter(id => VDRInputs.often(counts.get(id), end - start)));
      digitalRows = busy.size ? windowRows.filter(r => !busy.has(r.id)) : windowRows;
      S.digitalMarks = digitalRows.map(r => r.time);
      S.digitalMarkText = (k) => { const [name, , from, to] = digitalText(digitalRows[k]); return name + tr('seq.markChange', { change: from + to }); };
      inputs.sort((a, b) => +counts.has(b[0]) - +counts.has(a[0]) || a[0] - b[0]);   // those that changed come first
      if (!counts.has(only)) only = null;
      choose();
      html('digitalCount', () => { $('digitalCount').title = tr('digital.count', { count: digitalRows.length }); return esc(String(digitalRows.length)); });
      html('digitalList', digitalHTML);
    };
    S.refreshDigitalWindow(W0, W1);
    $('digitalList').onclick = e => {
      const step = e.target.closest('[data-step]');
      if (step) {
        offset = pageStart(offset + +step.dataset.step * PAGE_ROWS, listed.length);
        html('digitalList', digitalHTML); digitalTick(tNow()); return;
      }
      const one = e.target.closest('[data-only]');
      if (one) {
        const id = one.dataset.only === '' ? null : +one.dataset.only, last = only, list = $('digitalList');
        only = id === only ? null : id; choose(); digitalNowLast = '';
        html('digitalList', digitalHTML); digitalTick(tNow());
        // The changes stand below a long list of inputs: show them, and keep the keyboard where it can go on.
        const heading = list.querySelector('.changes-of'), pane = list.closest('.tool-scroll');
        if (only != null && heading && pane) pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top;
        list.querySelector('[data-only="' + (only == null ? last : '') + '"]')?.focus({ preventScroll: only != null }); return;
      }
      const b = e.target.closest('[data-t]');
      if (b) seekReport(+b.dataset.t);
    };
    panel.hidden = false;
    panel.ontoggle = () => digitalTick(tNow());
  }
  return { tick: digitalTick,
    /** Changes in the review window that count as events. */
    rows: () => digitalRows,
    /** Cells of a change [input, '', from, to], or null without digital inputs. */
    text: () => digitalText,
    /** Where the event sequence says a change comes from. */
    origin: r => sentAt(r.id) ? 'contact' : 'digital',
    source: r => { const d = sentAt(r.id); return d ? d.source || 'XDR ' + d.input : 'Digital ' + r.id; } };
}
return { create };
})();
