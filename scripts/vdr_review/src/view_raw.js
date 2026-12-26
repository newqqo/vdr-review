// @ts-check
// 原始句子：每個來源在播放位置當下或之前最近的一句，照 VDR 收到的原文；可展開前後幾句、可篩選。
// Raw NMEA sentences per source as received, with a case-insensitive filter.
const VDRRawView = (() => {
'use strict';
/**
 * The sentences of several sources as one CSV file in order of time; those of one moment in the order of the sources.
 * `rest` gives the page a turn between parts, because a window can hold millions of sentences.
 * @param {{ source: string, count: number, at: (k: number) => number, text: (k: number) => string }[]} groups each in order of time
 * @param {{ from: number, to: number, heads: string[], local: (ms: number) => string, cell: (v: string) => string, rest?: () => Promise<any> }} how
 */
async function csv(groups, { from, to, heads, local, cell, rest = async () => {} }) {
  const list = groups.map(g => {
    let lo = 0, hi = g.count;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (g.at(mid) < from) lo = mid + 1; else hi = mid; }
    return { g, k: lo, t: lo < g.count ? g.at(lo) : Infinity, source: cell(g.source) };
  });
  const parts = [new Blob(['\uFEFF' + heads.map(cell).join(',') + '\r\n'])];
  let lines = /** @type {string[]} */ ([]), rows = 0, due = Date.now() + 12, last = NaN, time = '';
  const flush = () => { if (lines.length) parts.push(new Blob([lines.join('\r\n') + '\r\n'])); lines = []; };
  for (;;) {
    let next = list[0];
    for (const row of list) if (row.t < next.t) next = row;
    if (!next || !(next.t < to)) break;
    const { g, t } = next;
    if (t !== last) { last = t; time = cell(local(t)) + ',' + new Date(t).toISOString(); }
    lines.push(time + ',' + next.source + ',' + cell(g.text(next.k)));
    next.t = ++next.k < g.count ? g.at(next.k) : Infinity;
    if (!(++rows & 255) && Date.now() >= due) { if (lines.length > 20000) flush(); await rest(); due = Date.now() + 12; }
  }
  flush();
  return { parts, rows };
}
/**
 * Builds the raw-sentence panel; timeLink() and clockMs() are shared with the event sequence.
 * @param {VDRViewContext} deps
 */
function create(deps) {
  const { $, tr, esc, html, infoNote, fmtDT, fmtClock, sourceLabel, confText, S, NAME, tz, errorText, reviewStart, reviewEnd, tNow, queryMs, seekReport } = deps;
  // ---- 原始句子：每個來源顯示播放位置當下或之前最近的一句，照 VDR 收到的原文，不解讀；點 ▸ 展開前 10 句與後 5 句 ----
  // 篩選不分大小寫、比對整句原文；有篩選時每個來源只看符合的句子。面板收起時不更新。
  const rawAll = S.raw || [], rawOpen = new Set(), rawConf = new Map((S.streams?.config?.nmea || []).map((c) => [c.key, c]));
  let rawView = rawAll, rawLast = '', rawTimer = 0;
  const rawKey = (p) => p == null ? '' : typeof p + ':' + p;
  const rawCount = g => (g.order || g.t).length;
  const rawIndex = (g, k) => g.order ? g.order[k] : k;
  function atOrBefore(g, ms) {
    let lo = 0, hi = rawCount(g);
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (g.t[rawIndex(g, mid)] <= ms) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }
  // Source groups are immutable after loading. Refining a literal search
  // only needs the previous hits, in their original order. Keep offsets
  // instead of copying millions of timestamps and sentence references.
  const rawAscii = new WeakMap(), nonAscii = /[^\x00-\x7f]/;
  let rawQuery = '', rawRevision = 0;
  async function searchRaw(revision) {
    const q = $('rawFilter').value.trim().toUpperCase();
    const groups = q.includes(rawQuery) ? rawView : rawAll;
    let result = rawAll;
    if (q && q !== rawQuery) {
      result = [];
      // Ignore-case matching agrees with uppercase substring matching for
      // ASCII. Keep the original operation for Unicode (e.g. ß -> SS).
      const literal = q.length <= 128 && !nonAscii.test(q) && RegExp.escape ? new RegExp(RegExp.escape(q), 'i') : null;
      let due = performance.now() + 8;
      for (const g of groups) {
        const size = rawCount(g), matches = new Uint32Array(size);
        const known = rawAscii.get(g.s), check = literal && known === undefined && !g.order;
        let ascii = check || known, count = 0;
        for (let k = 0; k < size; k++) {
          const j = rawIndex(g, k), s = g.s[j];
          if (check && ascii && nonAscii.test(s)) ascii = false;
          if (literal && ascii ? literal.test(s) : s.toUpperCase().includes(q)) matches[count++] = j;
          if (!(k & 4095) && performance.now() >= due) {
            await VDRProject.yieldTask();
            if (revision !== rawRevision) return;
            due = performance.now() + 8;
          }
        }
        if (check) rawAscii.set(g.s, ascii);
        if (count) result.push(count === size ? g : { port: g.port, s: g.s, t: g.t, order: matches.subarray(0, count) });
      }
    } else if (q) result = rawView;
    rawView = result; rawQuery = q;
    rawLast = ''; rawTick(tNow());
  }
  const clockMs = (ms) => fmtClock(Math.floor(ms / 1000)).slice(0, 8) + '.' + String(Math.floor(((ms % 1000) + 1000) % 1000)).padStart(3, '0');
  // Events can also be heard in context. Raw sentences keep just the exact time.
  const timeLink = (ms, label, withPlayback = false) => {
    if (!(ms >= reviewStart() && ms < reviewEnd())) return esc(fmtDT(ms));
    const link = '<button type="button" class="etime" data-t="' + ms + '">' + esc(label) + '</button>';
    if (!withPlayback) return link;
    const hint = esc(tr('playBefore', { time: clockMs(ms) }));
    return link + ' <button type="button" class="play-before" data-play-before="' + ms + '" title="' + hint + '" aria-label="' + hint + '">▶ −' + esc(tr('moves.seconds', { seconds: 10 })) + '</button>';
  };
  const rawLine = (g, j) => timeLink(g.t[j], clockMs(g.t[j]));
  function rawBody(ms) {
    if (!rawView.length) return '<tr><td colspan="3" class="note">' + esc(tr('raw.noMatch', { filter: $('rawFilter').value.trim() })) + '</td></tr>';
    return rawView.map((g) => {
      const k = rawKey(g.port), pos = atOrBefore(g, ms), open = rawOpen.has(k), c = rawConf.get(String(g.port));
      const i = pos < 0 ? -1 : rawIndex(g, pos), age = i >= 0 ? Math.round((ms - g.t[i]) / 1000) : 0;
      let h = '<tr data-k="' + esc(k) + '"><td><button type="button" class="rawtoggle" aria-expanded="' + open + '" title="' + esc(tr(open ? 'raw.collapse' : 'raw.expand')) + '" aria-label="' + esc(tr(open ? 'raw.collapse' : 'raw.expand')) + '">' + (open ? '▾' : '▸') + '</button> ' + esc(sourceLabel(g.port))
        + (c ? '<div class="note">' + esc(confText(c)) + '</div>' : '') + '</td><td>'
        + (i >= 0 ? rawLine(g, i) + (age > 10 ? '<div class="note">' + esc(tr('conn.age', { seconds: age })) + '</div>' : '') : '—') + '</td><td class="raw">' + (i >= 0 ? esc(g.s[i]) : '—') + '</td></tr>';
      if (open) {
        const items = [];
        for (let p = Math.max(0, pos - 10); p < Math.min(rawCount(g), pos + 6); p++) {
          const j = rawIndex(g, p);
          items.push('<li' + (j === i ? ' class="cur"' : '') + '>' + rawLine(g, j) + ' <span class="raw">' + esc(g.s[j]) + '</span></li>');
        }
        h += '<tr class="rawctx"><td></td><td colspan="2"><ul>' + items.join('') + '</ul></td></tr>';
      }
      return h;
    }).join('');
  }
  function rawTick(t) {
    if (!rawAll.length || !$('rawDetails').open) return;
    const h = rawBody(queryMs(t));
    if (h !== rawLast) { rawLast = h; const b = $('rawBody'); if (b) VDRViewUtil.patch(b, h); }
  }
  $('rawFilter').value = '';
  if (rawAll.length) {
    html('rawCount', () => { $('rawCount').title = tr('raw.count', { count: rawAll.length }); return esc(String(rawAll.length)); });
    html('rawList', () => { rawLast = rawBody(queryMs(tNow()));
      return '<table class="streams rawtable"><thead><tr><th>' + [tr('raw.col.source'), tr('digital.col.time'), tr('raw.col.sentence')].map(esc).join('</th><th>') + '</th></tr></thead><tbody id="rawBody">' + rawLast + '</tbody></table>'
        + infoNote(tr('raw.note')); });
    $('rawList').onclick = (e) => {
      const toggle = e.target.closest('.rawtoggle');
      if (toggle) { const k = toggle.closest('tr').dataset.k; if (!rawOpen.delete(k)) rawOpen.add(k); rawLast = ''; rawTick(tNow()); return; }
      const b = e.target.closest('[data-t]'); if (b) seekReport(+b.dataset.t);
    };
    $('rawFilter').oninput = () => {
      clearTimeout(rawTimer); $('rawCsvNote').textContent = '';
      const revision = ++rawRevision;
      rawTimer = setTimeout(() => { rawTimer = 0; return searching = searchRaw(revision); }, 200);
    };
    let searching = Promise.resolve();
    /** Until the list follows what the box says now. */
    const settled = async () => {
      do {
        if (rawTimer) { clearTimeout(rawTimer); rawTimer = 0; searching = searchRaw(rawRevision); }
        await searching;
      } while (rawTimer);
    };
    $('rawDetails').ontoggle = () => { rawLast = ''; rawTick(tNow()); };
    // What the filter shows now, as a file.
    const button = $('rawCsv'), note = $('rawCsvNote');
    note.textContent = '';
    button.onclick = () => VDRViewUtil.saveTable(button, note, { tr, errorText }, async () => {
      await settled();
      const groups = rawView.map((g) => ({ source: sourceLabel(g.port), count: rawCount(g), at: k => g.t[rawIndex(g, k)], text: k => g.s[rawIndex(g, k)] }));
      const zone = (tz() >= 0 ? '+' : '') + tz() / 3600, local = (/** @type {number} */ ms) => fmtDT(ms) + ' UTC' + zone;
      const heads = [tr('seq.col.dateTime', { zone }), 'UTC', tr('raw.col.source'), tr('raw.col.sentence')];
      const name = NAME + tr(rawQuery ? 'raw.fileFiltered' : 'raw.file');
      return { name, ...await csv(groups, { from: reviewStart(), to: reviewEnd(), heads, local, cell: VDRValues.cell, rest: () => VDRProject.yieldTask() }) };
    });
  }
  $('rawDetails').hidden = !rawAll.length;
  return { tick: rawTick, timeLink, clockMs };
}
return { create, csv };
})();
