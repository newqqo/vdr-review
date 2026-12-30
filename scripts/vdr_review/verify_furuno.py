"""Opt-in local Chrome/Edge check of FURUNO Live Player extracts (Furuno Format).

Developer-only; excluded from the colleague package. By default it builds a synthetic extract
(furuno_fixture.py) under output/playwright/vdr-furuno, opens it through the folder picker of the built
HTML and checks: the folder summary, channel names, sample-exact decoding against the whole continuous
Vorbis stream (every block after the first borrows its predecessor's last packet), the blank lead of a
block whose predecessor is absent, navigation from the NMEA, the radar images and their states at chosen
playback positions (enlarged view, Esc closes it without toggling playback), the digital-input changes with the
recorded state labels and jumping to one, every input's state at the playback position, the conning data, alerts
and events, the raw sentences per source (filter, context, jump), a project save and a whole-channel export. Then a synthetic per-stream export of an older FURUNO VDR (16-bit PCM files, PNG
radar): summary, mixed-microphone channel name, sample-exact PCM, radar receive times, alarms and the export receipt.

--real-zip reads an explicitly authorized local extract ZIP in memory: files are handed to the page from
Python memory (never unpacked to disk, never exported or saved) and only counts and pass/fail are printed.
Browser audio is muted; outgoing requests other than map tiles fail the check.
"""
from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path, PurePosixPath
import re
import sys
import zipfile
from urllib.parse import quote, unquote

import furuno_fixture as FX
from verify_longform import (BROWSERS, ROOT, assert_bounded, assert_map_only_network, diagnostic,
                             enable_virtual_project_file, open_page, press_tab, reveal_control, save_project, tick_channels)

MEMORY_HOST = "https://furuno-extract.invalid/"
READ_JS = """async ({ch, start, end}) => {
  const d = window.__vdrReview, r = await d.store.readRange(ch, start, end);
  let nonzero = 0; for (const v of r.pcm) if (v) nonzero++;
  return {samples: r.pcm.length, nonzero, gaps: r.qa.gaps, sources: r.sources.map(s => s.furuno),
          stats: d.store.stats()};
}"""
COMPARE_JS = """async ({cont, plan}) => {
  const d = window.__vdrReview, b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const q = v => { v = Math.max(-1, Math.min(1, v)); return Math.round(v * (v < 0 ? 32768 : 32767)); };
  const out = {};
  for (const [member, s] of Object.entries(cont)) {
    const whole = await new OfflineAudioContext(2, 1, 16000).decodeAudioData(b64(s).buffer);
    for (const p of plan.filter(p => p.member === member)) {
      const x = whole.getChannelData(p.side), r = await d.store.readRange(p.ch, 0, d.store.duration);
      const first = Math.round((p.start0 - d.W0) / 1000 * p.rate), lead = r.sources[0].furuno.undecodable_lead_samples;
      let maxdiff = 0, compared = 0, blank = 0;
      for (let j = 0; j < r.pcm.length; j++) {
        const k = j - first;                       // sample within the extract's first block
        if (k < 0 || k >= p.total) continue;
        if (k < lead) { if (r.pcm[j] === 0) blank++; continue; }
        maxdiff = Math.max(maxdiff, Math.abs(q(x[p.base0 + k]) - r.pcm[j])); compared++;
      }
      out[p.ch] = {maxdiff, compared, lead, blank, first, gaps: r.qa.gaps, sources: r.sources.map(s => s.furuno)};
    }
  }
  return out;
}"""


def emit(event: str, **values) -> None:
    print(json.dumps({"event": event, **values}, ensure_ascii=False), flush=True)


def wait_until(page, predicate, stage: str, timeout: float = 300) -> None:
    """Like verify_longform.wait_until, but never prints page text (a real source may show case details)."""
    import time
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        page.wait_for_timeout(100)
    raise TimeoutError(stage)


# Copies of the conning panel at several widths: its height, what sticks out of the panel or its column and the values under a picture.
CONNING_WIDTHS_JS = """widths => widths.map(width => {
  const copy = document.getElementById('conningDetails').cloneNode(true), box = n => n.getBoundingClientRect();
  copy.open = true; copy.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:300px;display:block`;
  document.body.append(copy);
  try {
    const all = box(copy.querySelector('.conning')), cells = [...copy.querySelectorAll('#conningList .row > div')].map(n => [n.innerText, box(n)]).filter(([, r]) => r.width);
    const pictures = [...copy.querySelectorAll('.gauge')].map(box), column = box(copy.querySelector('.conning-pics')), edge = column.width ? column.right : all.right;
    return { width, height: Math.round(all.height), rows: copy.querySelectorAll('#conningList .row').length,
      outside: [...cells.filter(([, r]) => r.left < all.left - 1 || r.right > all.right + 1).map(([text]) => text), ...pictures.filter(p => p.right > edge + 1).map(p => p.width)],
      covered: cells.filter(([, r]) => pictures.some(p => r.left < p.right - 1 && r.right > p.left + 1 && r.top < p.bottom - 1 && r.bottom > p.top + 1)).map(([text]) => text) };
  } finally { copy.remove(); }
})"""
SEEK_JS = """ms => { const d = window.__vdrReview; d.player.currentTime = (ms - d.W0) / 1000; }"""
RADAR_JS = """() => [...document.querySelectorAll('#radarGrid figure')].map(f => {
  const img = f.querySelector('img');
  return {member: f.dataset.member, shown: !img.hidden && img.complete, width: img.naturalWidth,
          caption: f.querySelector('figcaption').textContent, state: f.querySelector('.radar-state').textContent};
})"""  # textContent: a narrow thumbnail shows the name and the short time, but the rest is still there (#78, #238)


def seek(page, ms: int) -> None:
    page.evaluate(SEEK_JS, ms)
    page.wait_for_function("!__vdrReview.player.seeking", timeout=30000)
    page.wait_for_timeout(300)


def first_screens(page, order: list[str]) -> list[str]:
    """#78, #238: as many screens are shown as have room when the recording opens, in this order; ask before the panel changes its size. Returns those shown."""
    room = page.evaluate("""() => { const g = document.querySelector('#radarGrid'), columns = Math.max(1, Math.floor((g.clientWidth + 8) / 308));
      return columns * Math.max(1, Math.floor(g.clientHeight / (g.clientWidth / columns * 0.6 + 26))); }""")
    expect = sorted(order[:room])
    page.wait_for_function("""want => { const on = [...document.querySelectorAll('#radarGrid figure:not([hidden])')].map(f => f.dataset.member);
      return JSON.stringify(on) === JSON.stringify(want); }""", arg=expect)
    return expect


def screens_shown(page) -> dict:
    """The screens in the panel, and the room each picture has."""
    page.wait_for_function("[...document.querySelectorAll('#radarGrid figure:not([hidden]) img')].every(i => !i.hidden && i.naturalWidth)", timeout=60000)
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
    return page.evaluate("""() => { const on = [...document.querySelectorAll('#radarGrid figure:not([hidden])')];
      return {members: on.map(f => f.dataset.member), room: on.map(f => { const r = f.querySelector('img').getBoundingClientRect(); return Math.round(r.width * r.height); })}; }""")


def bar_fits_one_row(page) -> dict:
    """What stands under the enlarged picture has one row at 1366×768 in every language, and nothing of it scrolls."""
    usual, heights = page.viewport_size, {}
    language = lambda code: page.evaluate("code => { const s = document.getElementById('uiLanguage'); s.value = code; s.dispatchEvent(new Event('change', {bubbles: true})); }", code)
    page.set_viewport_size({"width": 1366, "height": 768})
    for code in ("en", "ja", "zh-CN", "zh-TW"):
        language(code)
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        v = page.evaluate("""() => { const d = document.getElementById('radarDialog'), bar = d.querySelector('.radar-bar'), r = bar.getBoundingClientRect(), parts = [...bar.children].filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect());
          return {bar: Math.round(r.height), inside: parts.every(p => p.left >= 0 && p.right <= innerWidth), scrolls: [d.scrollWidth - d.clientWidth, d.scrollHeight - d.clientHeight]}; }""")
        assert v["bar"] < 45 and v["inside"] and max(v["scrolls"]) <= 1, (code, v)
        heights[code] = v["bar"]
    page.set_viewport_size(usual)
    page.locator("#radarStage").focus()  # another language draws the names of the screens anew, and one of them had the focus
    return heights


def radar_ready(page, count: int) -> list[dict]:
    page.wait_for_function("n => { const i = [...document.querySelectorAll('#radarGrid img')];"
                           " return i.length === n && i.every(x => !x.hidden && x.complete && x.naturalWidth > 0); }",
                           arg=count, timeout=60000)
    return page.evaluate(RADAR_JS)


def finish_load(page) -> str:
    wait_until(page, lambda: page.locator("#dirsum").is_visible()
               and page.locator("#dirsum").get_attribute("aria-busy") is None, "source index", timeout=900)
    summary = page.locator("#dirsum").inner_text()
    assert not page.locator("#loadbtn").is_disabled(), "load button disabled"
    if page.locator("#allRecording").count():
        page.locator("#allRecording").click()
    page.locator("#loadbtn").click()
    wait_until(page, lambda: page.locator("#mainpane").is_visible()
               or "載入失敗" in page.locator("#loadmsg").inner_text(), "load", timeout=900)
    assert page.locator("#mainpane").is_visible(), "load failed"
    page.wait_for_function("window.__vdrReview && !__vdrReview.player.seeking && __vdrReview.player.readyState>0", timeout=120000)
    return summary


def tab_count(page, cid: str) -> tuple:
    """A tool tab shows its count as a number; the full wording is in the tooltip (#9)."""
    badge = page.locator("#" + cid)
    return badge.inner_text(), badge.get_attribute("title")


def radar_view(page, t0: int) -> dict:
    """#13: show one screen or several side by side; in the enlarged view go from picture to picture and to another screen."""
    seek(page, t0 + 37000)
    radar_ready(page, 2)
    tabs = page.locator("#radarTabs")
    state = lambda: page.evaluate("""() => ({shown: [...document.querySelectorAll('#radarGrid figure')].map(f => !f.hidden),
      pressed: [...document.querySelectorAll('#radarTabs [data-k]')].map(b => b.getAttribute('aria-pressed'))})""")
    tabs.locator("[data-k='0']").click()
    one = state()
    assert one == {"shown": [True, False], "pressed": ["true", "false", "false"]}, one
    tabs.locator("[data-k='1']").click()
    both = state()
    assert both == {"shown": [True, True], "pressed": ["false", "false", "true"]}, both
    tabs.locator("[data-k='1']").click()
    assert state()["shown"] == [False, True], state()
    tabs.locator("[data-k='1']").click()
    assert state()["shown"] == [False, True], "the last screen shown stays"
    tabs.locator("[data-k='all']").click()
    radar_ready(page, 2)
    tabs.locator("[data-k='0']").click()
    page.locator("#radarGrid figure[data-member=radar0_0] img").click()
    page.wait_for_function("document.querySelector('#radarDialog').open && document.querySelector('#radarBig').naturalWidth === 96", timeout=30000)
    names = page.locator("#radarSwitch button")
    assert names.all_inner_texts() == ["雷達 1", "雷達 2"] and names.first.get_attribute("aria-pressed") == "true", names.all_inner_texts()
    # Play and pause without leaving the enlarged view; the dialog shows the main clock.
    page.locator("#radarPlay").click()
    page.wait_for_function("!__vdrReview.player.paused && document.getElementById('radarPlay').textContent === '⏸'")
    page.locator("#radarStage").focus()
    page.keyboard.press("Space")
    page.wait_for_function("__vdrReview.player.paused && document.getElementById('radarPlay').textContent === '▶'")
    assert page.locator("#radarDialog").is_visible(), "Space closed the enlarged view"
    page.wait_for_timeout(150)
    clock = page.locator("#radarBigClock").inner_text()
    assert clock and clock == page.locator("#clock").inner_text(), (clock, page.locator("#clock").inner_text())
    # To the next picture of this screen and back: playback goes to the time of the picture, which stands by it, and the zoom stays.
    page.keyboard.press("=")
    for button, second in (("Next", 49.25), ("Next", 65.25), ("Prev", 49.25), ("Prev", 36.25), ("Prev", 20.25), ("Prev", 4.25)):
        page.locator("#radar" + button).click()
        page.wait_for_function("""([at, said]) => { const d = __vdrReview, own = document.querySelector('#radarBigCap .rs-time');
          return !d.player.seeking && Math.abs(d.W0 + d.player.currentTime * 1000 - at) < 20 && own?.textContent.endsWith(said) && !document.querySelector('#radarBig').hidden; }""",
                               arg=[t0 + second * 1000, f":{(20 + second) % 60:06.3f}"], timeout=30000)
        assert page.locator("#radarZoomFit").inner_text() == "150%", (button, second)
    assert page.locator("#radarPrev").is_disabled() and page.locator("#radarNext").is_enabled(), "this was the first picture"
    # Another screen at the same time begins at its whole picture.
    seek(page, t0 + 37000)
    page.locator("#radarSwitch [data-k='1']").click()
    page.wait_for_function("document.querySelector('#radarBigCap').innerText.startsWith('雷達 2') && document.querySelector('#radarBig').naturalWidth === 96", timeout=30000)
    assert page.locator("#radarZoomFit").inner_text() == "100%", "switching screens resets the zoom"
    assert names.nth(1).get_attribute("aria-pressed") == "true" and names.first.get_attribute("aria-pressed") == "false"
    bar = bar_fits_one_row(page)
    page.keyboard.press("Escape")
    page.wait_for_function("!document.querySelector('#radarDialog').open", timeout=10000)
    assert state() == one, "the enlarged view changes nothing in the panel"
    tabs.locator("[data-k='all']").click()
    radar_ready(page, 2)
    return {"one": one["shown"], "added": both["shown"], "clock": clock, "bar": bar}


def verify_radar_visibility(page, t0: int) -> dict:
    """Paused seeks should decode only visible thumbnails, including on reopening."""
    grid = page.locator("#radarGrid img")
    grid.evaluate_all("""images => images.forEach(img => {
      const decode = img.decode.bind(img);
      img.dataset.calls = '0';
      img.decode = () => { img.dataset.calls = String(+img.dataset.calls + 1); return decode(); };
    })""")
    page.locator("#radarTabs [data-k='0']").click()
    seek(page, t0 + 20000)
    page.wait_for_function("document.querySelector('#radarState_radar0_0').textContent.includes('24.250')")
    single = grid.evaluate_all("images => images.map(img => +img.dataset.calls)")
    page.locator(".area-full[data-area=map]").click()  # the enlarged map covers the screens
    seek(page, t0 + 54000)
    collapsed = grid.evaluate_all("images => images.map(img => +img.dataset.calls)")
    grid.evaluate_all("images => images.forEach(img => { delete img.decode; delete img.dataset.calls; })")
    page.locator(".area-full[data-area=map]").click()
    page.wait_for_function("document.querySelector('#radarState_radar0_0').textContent.includes('09.250')")
    page.locator("#radarTabs [data-k='all']").click()
    page.wait_for_function("document.querySelector('#radarState_radar1_1').textContent.includes('23:59:12')")
    assert [u["width"] for u in radar_ready(page, 2)] == [96, 96]
    return {"single_decodes": single, "collapsed_decodes": [a - b for a, b in zip(collapsed, single)]}


def verify_corrected_window(page, t0: int) -> dict:
    """The same source window can span midnight or move entirely to the next day."""
    def correct(seconds):
        page.locator("#tcbtn").click()
        page.locator("#tcofs").fill(str(seconds))
        page.locator("#tcbasis").fill("synthetic clock")
        page.locator("#tcok").click()

    def jump(value):
        page.locator("#go").fill(value)
        page.locator("#gobtn").click()
        page.wait_for_function("!__vdrReview.player.seeking")
        return round(page.evaluate("__vdrReview.W0 + __vdrReview.player.currentTime * 1000") - t0)

    # Two panels at once: the inputs in the area of the screens, the raw sentences as a tab.
    page.locator(".area-menu[data-area=radar] > summary").click()
    page.locator(".area-menu[data-area=radar] [data-i18n='layout.digital']").click()
    press_tab(page, "raw")
    assert page.locator("#digitalDetails .tool-window").is_visible() and page.locator("#rawDetails .tool-window").is_visible()
    seek(page, t0 + 65000)
    assert page.locator("#digitalNow button.etime").count() == 2
    assert page.locator("#rawBody button.etime").count() > 0
    correct(70)
    # The two changes are now outside the window, even though no new state arrived.
    assert tab_count(page, "digitalCount") == ("0", "（0 次）")
    buttons = page.locator("#digitalNow button.etime").count()
    # The corrected window spans two dates. A time alone goes to the one where it lies in the window; elsewhere nothing moves.
    before, after, outside = jump("23:59:50"), jump("00:00:10"), jump("12:00:00")
    assert "不在本次載入範圍內" in page.locator("#playstatus").inner_text(), page.locator("#playstatus").inner_text()
    correct(120)
    accepted = jump("00:00:32")  # The whole window now belongs to the next day.
    # Historical sentences remain visible with a date, but cannot jump to an unrelated recording edge.
    raw_buttons = page.locator("#rawBody button.etime").count()
    dated = bool(re.search(r"\d{4}-\d\d-\d\d 23:59:", page.locator("#rawBody").inner_text()))
    page.locator("#tcbtn").click()
    page.locator("#tcclr").click()
    page.locator("#layoutUndo").click()
    assert page.locator("#radarDetails").is_visible()
    return {"outside_buttons": buttons, "raw_outside_buttons": raw_buttons, "dated_raw": dated,
            "cross_day_position_ms": [before, after, outside], "next_day_position_ms": accepted}


def verify_charts_in_use(page, t0: int) -> list[str]:
    """A row for each change of charts on each ECDIS, also on the one whose screen is not recorded; a time within the period goes there."""
    page.locator("#streamDetails").evaluate("n => { n.open = true; }")
    rows = page.locator("#streamList li", has_text="SY30000")
    rows.evaluate_all("all => all.forEach(li => { li.closest('details').open = true; })")
    text, listed = page.locator("#streamList").inner_text(), rows.all_inner_texts()
    assert "E1 SYNTHETIC SYN-IMA2\n" in text and "E2 SYNTHETIC SYN-IMA6 沒有錄畫面\n" in text, text
    assert len(listed) == 3 and listed[0].endswith(" SY300001（第 2/20250101 版、更新 1/20250201）"), listed
    assert re.fullmatch(r"\d{4}-\d\d-\d\d 23:57:20 SY300002（第 5/20250101 版、更新 —）", listed[1]), listed
    assert listed[2] == "23:59:10 SY300003（第 1/20250301 版、更新 2/20250401）", listed
    rows.last.locator("button.etime").click()
    page.wait_for_function("!__vdrReview.player.seeking")
    assert abs(page.evaluate("__vdrReview.W0 + __vdrReview.player.currentTime * 1000") - (t0 + 50000)) < 2
    return listed


def synthetic(browser, html: Path, out: Path) -> dict:
    root = out / "fixture"
    made = FX.make_extract(root)
    # attachedinfo<n> goes with radar<k>_<n>: radar0_0's input sends no charts (NoInput), radar1_1's sends a chart list.
    # Input 5 has no screen: its charts were received before the recording and change 5 s into the fourth block.
    times = made["block_times_ms"]
    for i, (name, bid, t) in enumerate(zip(made["blocks"], made["block_ids"], times)):
        def change(m, i=i, bid=bid, t=t):
            m[f"attachedinfo0.{bid}"] = FX.attached(t, None)
            m[f"attachedinfo1.{bid}"] = FX.attached(t, [("SY300001", "2/20250101", "1/20250201")])
            m[f"attachedinfo5.{bid}"] = (FX.attached(times[0] - 60000, [("SY300002", "5/20250101", "")]) if i < 3
                                         else FX.attached(times[3] + 5000, [("SY300003", "1/20250301", "2/20250401")]))
        FX.rewrite_block(Path(made["folder"]), name, change)
    plan, cont = [], {}
    for cid, inputs, active, _, _ in FX.CHANNELS:
        if not active:
            continue
        member, chunks = f"audio{cid - 1}", made["chunks"][f"audio{cid - 1}"]
        start0 = FX.expected_layout([c["samples"] for c in chunks], made["block_times_ms"])[0]
        cont[member] = base64.b64encode(Path(made["continuous"][member]).read_bytes()).decode()
        for side, name in enumerate(inputs.split("/")):
            ch = ("V" if name.startswith("VHF") else "M") + name[3:]
            plan.append({"ch": ch, "member": member, "side": side, "start0": start0, "rate": FX.RATE,
                         "base0": chunks[0]["base"], "total": sum(c["samples"] for c in chunks)})
    context, page, evidence = open_page(browser, html, True)
    result = {"fixture_blocks": len(made["blocks"]), "ok": False}
    try:
        # Place the synthetic first block at 23:58:20 without changing its UTC timestamps.
        page.locator("#tz").evaluate("n => { n.value = '9.75'; n.dispatchEvent(new Event('change')); }")
        page.locator("#fdir").set_input_files(made["folder"])
        summary = finish_load(page)
        assert "FURUNO Live Player" in summary and "6 個 15 秒區塊" in summary, summary
        assert "抽取時的檢查檔相符：6 個區塊" in summary, summary
        labels = page.locator("#ch option").all_inner_texts()
        result["channels"] = labels
        assert len(labels) == 4
        assert any("MIC 1" in t and "Synthetic position 3" in t for t in labels), labels
        assert any("VHF 2" in t and "Synthetic position 2" in t for t in labels), labels
        compared = page.evaluate(COMPARE_JS, {"cont": cont, "plan": plan})
        for p in plan:
            c = compared[p["ch"]]
            # Same decoder, same samples: the stitched blocks equal the whole stream exactly.
            assert c["maxdiff"] == 0 and c["compared"] == p["total"] - c["lead"], (p["ch"], c["maxdiff"], c["compared"])
            # The first block has no predecessor here: its undecodable lead stays blank and is a gap, not silence.
            assert 0 < c["lead"] <= 1024 and c["blank"] == c["lead"], c
            assert any(abs(b - (c["first"] + c["lead"]) / FX.RATE) < 1e-6 for _, b in c["gaps"]), c["gaps"]
            assert [s["previous_block_packet"] for s in c["sources"]] == [False] + [True] * 5
            assert [s["undecodable_lead_samples"] for s in c["sources"]][1:] == [0] * 5
            assert [s["block_id"] for s in c["sources"]] == made["block_ids"]
        result["pcm"] = {ch: {k: v for k, v in c.items() if k in ("maxdiff", "compared", "lead")} for ch, c in compared.items()}
        page.wait_for_timeout(500)
        t0 = made["block_times_ms"][0]
        # Before the first sensor message the strip must not borrow a later value.
        seek(page, t0 + 50)
        before = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert all("—" in value for value in before), (before, page.evaluate("__vdrReview.W0"), t0, evidence["page_errors"])
        seek(page, t0 + 130)
        assert "8.0" in page.locator("#vsog").text_content() and "—" in page.locator("#vhdg").text_content()
        seek(page, t0 + 6000)
        result["navigation"] = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "8.0" in result["navigation"][0] and "45.0" in result["navigation"][1], result["navigation"]
        assert page.locator("#radarDetails").is_visible() and not page.locator("#digitalDetails").evaluate("e=>e.hidden")
        assert page.locator("#radarDetails").evaluate("e=>e.open"), "#48: the screens start open"
        page.locator("#radarTabs [data-k='all']").click()
        # 20 s in: radar 1 shows its first frame (4.25 s), radar 2 its "No Input" frame (block end, 15 s).
        seek(page, t0 + 20000)
        units = radar_ready(page, 2)
        assert [u["member"] for u in units] == ["radar0_0", "radar1_1"] and [u["width"] for u in units] == [96, 80], units
        # #183: side by side in a narrow area, a long source name takes no more than half the row and each picture keeps its room.
        rooms = page.evaluate("""() => [...document.querySelectorAll('#radarGrid figure:not([hidden])')].map(f => {
          const at = s => f.querySelector(s).getBoundingClientRect();
          return {width: f.clientWidth, image: at('img').height, caption: at('figcaption').width, state: at('.radar-state').width}; })""")
        assert all(r["image"] >= 60 and (r["caption"] <= r["width"] / 2 + 1 or r["width"] < 200) and r["state"] >= r["width"] / 3 for r in rooms), rooms
        assert units[0]["caption"].startswith("雷達 1") and "SYNTHETIC X-BAND · SYN-RADAR.1" in units[0]["caption"], units[0]
        # The radar's own image time and, as FURUNO Live Player labels it, the time the VDR received the image.
        assert re.search(r"畫面時間 \d{4}-\d\d-\d\d \d\d:\d\d:24\.250 · 前 16 秒 · 播放位置前 16 秒 · VDR 收到時間 \d\d:\d\d:25", units[0]["state"]) and "收到時間差 0.8 秒" in units[0]["state"] and "待機" not in units[0]["state"], units[0]
        assert re.search(r"VDR 收到時間 \d{4}-\d\d-\d\d \d\d:\d\d:35 · 前 5 秒 · 播放位置前 5 秒", units[1]["state"]) and "沒有影像輸入（No Input）" in units[1]["state"], units[1]
        # 37 s in: radar 1's frame from the third block (36.25 s) was taken on standby; radar 2 has a real frame.
        seek(page, t0 + 37000)
        page.wait_for_function("document.querySelector('#radarState_radar0_0').textContent.includes('待機')", timeout=30000)
        units = radar_ready(page, 2)
        assert [u["width"] for u in units] == [96, 96] and "播放位置前 1 秒" in units[0]["state"] and "No Input" not in units[1]["state"], units
        paused = page.evaluate("__vdrReview.player.paused")
        page.locator("#radarGrid figure[data-member=radar0_0] img").click()
        page.wait_for_function("document.querySelector('#radarDialog').open && document.querySelector('#radarBig').naturalWidth === 96", timeout=30000)
        assert page.locator("#radarBigCap").inner_text().startswith("雷達 1")
        # A decode failure must not leave the last frame visible with a new caption.
        page.locator("#radarGrid figure[data-member=radar0_0] img").dispatch_event("error")
        assert page.locator("#radarBig").get_attribute("src") is None
        assert page.locator("#radarBigCap .err").count() == 1
        seek(page, t0 + 20000)
        page.wait_for_function("document.querySelector('#radarBig').naturalWidth === 96")
        # A seek before the first image must clear both the modal and the thumbnail.
        seek(page, t0 + 1000)
        assert page.locator("#radarBig").is_hidden() and page.locator("#radarBig").get_attribute("src") is None
        assert page.locator("#radarGrid figure[data-member=radar0_0] img").is_hidden()
        page.keyboard.press("Escape")
        page.wait_for_function("!document.querySelector('#radarDialog').open", timeout=10000)
        assert page.evaluate("__vdrReview.player.paused") == paused, "Esc in the enlarged view toggled playback"
        result["radar_view"] = radar_view(page, t0)
        # Its image time is 36.25 s. The receive timestamp has one-second precision and reads 37 s.
        # The choice lies in the note, which covers the pictures without moving them.
        height = "[...document.querySelectorAll('#radarGrid figure:not([hidden]) img')].map(i => i.getBoundingClientRect().height)"
        before = page.evaluate(height)
        page.locator("#radarAbout > summary").click()
        assert page.evaluate(height) == before and len(before) == 2, before
        page.locator("#radarClock").select_option("recv")
        assert page.locator("#radarAbout > summary").inner_text() == "ⓘ 說明 · VDR 收到時間"
        seek(page, t0 + 36500)
        assert "待機" not in radar_ready(page, 2)[0]["state"]
        page.locator("#radarClock").select_option("time")
        page.locator("#radarAbout > summary").click()
        assert page.locator("#radarClock").is_hidden() and page.locator("#radarAbout > summary").inner_text() == "ⓘ 說明"
        assert "待機" in radar_ready(page, 2)[0]["state"]
        seek(page, t0 + 37000)
        result["radar"] = [{"member": u["member"], "width": u["width"]} for u in units]
        page.locator("#digitalDetails").evaluate("n => { n.open = true; }")
        digital = page.locator("#digitalList").inner_text()
        rows = page.locator("#digitalList table.changes tbody tr").all_inner_texts()
        assert tab_count(page, "digitalCount") == ("4", "（4 次）"), tab_count(page, "digitalCount")
        assert "錄音中有紀錄的數位輸入 3 個；載入時段內 2 個有變化，共 4 次" in digital, digital[:200]
        assert len(rows) == 4 and all("Safety: FIRE｜Synthetic fire zone 1" in r for r in rows[:3]), rows
        assert "Closed → Opened" in rows[0] and "Opened → Closed" in rows[1] and "Closed → Opened" in rows[2], rows
        assert "Safety: WATER-INGRESS｜Synthetic bilge" in rows[3] and "Normal → Alarm" in rows[3], rows
        assert "Synthetic fire zone 2" not in "\n".join(rows)
        # Analog inputs: the calibrated one has a value with its sign and no side, the other only its voltage.
        analog = page.locator("#analogNow tr").all_inner_texts()
        assert len(analog) == 2 and "+12.5°" in analog[0] and "2.50 V" in analog[0], analog
        assert "沒有換算設定" in analog[1] and "1.25 V" in analog[1], analog
        note = page.locator("#digitalList details.info", has_text="名稱與狀態文字取自")  # collapsed under ⓘ; the analog inputs have their own
        assert not note.evaluate("n => n.open") and "名稱與狀態文字取自錄音內的設定" in note.text_content()
        page.locator("#digitalList tbody tr[data-i='3'] button").click()
        page.wait_for_function("document.querySelector('#digitalList tr.cur')?.dataset.i === '3'", timeout=30000)
        page.wait_for_timeout(800)
        assert page.locator("#digitalList tr.cur").get_attribute("data-i") == "3", "highlight moved off the clicked change"
        assert abs(page.evaluate("(__vdrReview.W0 + __vdrReview.player.currentTime * 1000)") - (t0 + 64000)) < 2, "jump to the change"
        # Every input's state at the playback position. The one that never changed is last (its last change was a day
        # before the recording, so it shows a date and no jump button).
        page.wait_for_function("document.querySelector('#digitalNow').innerText.includes('Alarm')", timeout=30000)
        now_rows, now_buttons = page.locator("#digitalNow tr").all_inner_texts(), page.locator("#digitalNow tr").evaluate_all("rows => rows.map(r => r.querySelectorAll('button.etime').length)")
        assert len(now_rows) == 3 and "Synthetic fire zone 1" in now_rows[0] and "\tOpened\t" in now_rows[0], now_rows
        assert "Synthetic fire zone 2" in now_rows[2] and "\tClosed\t" in now_rows[2] and now_buttons == [1, 1, 0], (now_rows, now_buttons)
        assert "Synthetic bilge" in now_rows[1] and "\tAlarm\t" in now_rows[1], now_rows
        assert page.locator("#digitalNow [data-only]").all_inner_texts() == ["3", "1"], "changes of each input"
        result["digital_rows"] = len(rows)
        page.locator("#workbench").screenshot(path=str(out / "synthetic-radar-digital.png"))
        # Conning data follows playback: 20 s in, manual steering and half ahead answered; 50 s in, autopilot and full ahead.
        # The two telegraphs (two sources, as on twin-screw ships) get a row each.
        page.locator("#toolDock [data-tab=conning]").click()
        seek(page, t0 + 20000)
        page.wait_for_function("document.querySelector('#conningList').innerText.includes('手動')", timeout=30000)
        rows_at_20 = dict(zip(page.locator("#conningList .k").all_inner_texts(), page.locator("#conningList .k + div").all_inner_texts()))
        # Raw sentences: the latest one per source as received; a filter narrows each source to matching sentences.
        page.locator("#rawDetails").evaluate("n => { n.open = true; }")
        page.wait_for_function("document.querySelectorAll('#rawBody > tr[data-k]').length === 5", timeout=30000)
        assert tab_count(page, "rawCount") == ("5", "（5 個來源）"), tab_count(page, "rawCount")
        assert page.locator("#rawBody > tr[data-k]").first.inner_text().startswith("▸ 序列埠 1")
        page.locator("#rawFilter").fill("etl")
        page.wait_for_function("document.querySelectorAll('#rawBody > tr[data-k]').length === 2", timeout=30000)
        etl = page.locator("#rawBody > tr[data-k]").all_inner_texts()
        assert "$RCETL,,A,00,20,B,0*" in etl[0] and "$RCETL,,A,03,30,B,1*" in etl[1], etl
        # The sentences the filter shows, as a file: by time, as received (#196).
        with page.expect_download() as download:
            page.locator("#rawCsv").click()
        assert download.value.suggested_filename.endswith("_原始句子_篩選.csv"), download.value.suggested_filename
        saved = Path(download.value.path()).read_text(encoding="utf-8-sig").splitlines()
        body = [line.split(",", 3) for line in saved[1:]]
        assert saved[0].endswith(',"UTC","來源","句子（原文）"') and len(body) >= 13, saved[:3]
        assert all('"$RCETL,' in row[3] for row in body) and [row[1] for row in body] == sorted(row[1] for row in body), body
        # Both times are of the same moment; the zone of this fixture is not a whole hour, so from the seconds on.
        assert all(row[0].strip('"')[17:].split(" UTC")[0] == row[1][17:23].removesuffix(".000") for row in body), body
        assert page.locator("#rawCsvNote").inner_text() == f"已下載 {download.value.suggested_filename}（{len(body)} 列）"
        page.locator("#rawBody > tr[data-k='string:d9'] .rawtoggle").click()
        # d9 sends the order (O) and the answer-back (A) in every block: 12 ETL sentences, the current one is the second.
        lines = page.locator("#rawBody tr.rawctx li").all_inner_texts()
        assert len(lines) == 7 and page.locator("#rawBody tr.rawctx li.cur").inner_text() == lines[1] and "$RCETL,,A,04," in lines[5], lines
        page.locator("#rawBody tr.rawctx li").nth(5).locator("button").click()
        page.wait_for_function("document.querySelector('#rawBody tr.rawctx li.cur') === document.querySelectorAll('#rawBody tr.rawctx li')[5]", timeout=30000)
        assert abs(page.evaluate("(__vdrReview.W0 + __vdrReview.player.currentTime * 1000)") - (t0 + 44600)) < 2, "jump to a raw sentence"
        page.locator("#rawFilter").fill("zzz")
        page.wait_for_function("document.querySelector('#rawBody').innerText.includes('沒有含「zzz」的句子')", timeout=30000)
        page.locator("#rawFilter").fill("")
        page.wait_for_function("document.querySelectorAll('#rawBody > tr[data-k]').length === 5", timeout=30000)
        page.locator("#rawDetails .tool-window").screenshot(path=str(out / "synthetic-raw.png"))
        result["raw_sources"] = 5
        # The panels below the map are tabs: the raw sentences took the place of the conning panel, its tab brings it back.
        assert page.locator("#conningDetails").is_hidden() and page.locator("#rawDetails").is_visible()
        page.locator("#toolDock [data-tab=conning]").click()
        assert page.locator("#conningDetails").is_visible() and page.locator("#rawDetails").is_hidden()
        assert rows_at_20 == {"舵角": "右 5.0°", "舵令": "右 4.0°（駕駛台）", "操舵模式": "手動",
                              "俥鐘（d5）": "指令 尚無紀錄／回應 停俥・備俥（S/B）（駕駛台）",
                              "俥鐘（d9・主機 1）": "指令 海上全速前進（機側）／回應 半速前進・海上航行（F/A）（駕駛台）",
                              "轉向率": "左 12.0°/分", "風": "相對風 045°・12.0 m/s · 真風 來自 120°・8.0 m/s", "水深": "換能器下 23.4 m · 龍骨下 15.2 m",
                              "AGHTD 艏向（網路感測器 5）": "45.0° T"}, rows_at_20
        seek(page, t0 + 50000)
        page.wait_for_function("document.querySelector('#conningList').innerText.includes('自動（定向）')", timeout=30000)
        text_at_50 = page.locator("#conningList").inner_text()
        assert "自動（定向） · 設定航向 45.0°" in text_at_50 and "回應 全速前進・海上航行（F/A）" in text_at_50, text_at_50
        result["conning_rows"] = len(rows_at_20)
        # The pictures beside the text: relative wind on the ship, the rudder with its order, one telegraph per input.
        assert page.locator("#conningGauges .gauge.telegraph").count() == 2 and page.locator("#conningGauges .gauge.ship .wind").count() == 2
        assert "全速 FULL" in page.locator("#conningGauges .on + text").all_text_contents(), page.locator("#conningGauges").inner_text()
        assert "舵令 右 4.0°" in page.locator("#conningRudder").inner_text(), page.locator("#conningRudder").inner_text()
        page.locator("#conningDetails .tool-window").screenshot(path=str(out / "synthetic-conning.png"))
        result["conning_widths"] = widths = page.evaluate(CONNING_WIDTHS_JS, [340, 460, 620, 900, 1250, 1880])
        assert all(not w["outside"] and not w["covered"] for w in widths), widths
        heights = [w["height"] for w in widths]
        assert heights == sorted(heights, reverse=True) and heights[-1] < heights[2] * .6, widths  # more width, less to scroll (#256)
        # With two telegraphs, the strip takes us to the chosen instrument and keeps the current Find choice (#575).
        page.locator("#movePick").select_option("astern")
        bell = page.locator("#shipNow button.telegraph").last
        bell.click()
        assert page.locator("#movePick").input_value() == "astern" and page.locator("#movePick option[value=allSteps]").count() == 1
        assert page.locator("#conningList [data-k^=telegraph] > :last-child").last.inner_text() == bell.locator("b").inner_text()
        # Event sequence: alert and event changes in time order, with the VDR's own alert log, plus the 4 digital input changes.
        page.locator("#eventDetails").evaluate("n => { n.open = true; }")
        assert tab_count(page, "eventCount") == ("21", "（21 筆）"), tab_count(page, "eventCount")
        # The type stands in the page also where the area is too narrow to show it (#252).
        assert page.locator("#eventList tbody td:nth-child(2)").all_text_contents().count("數位輸入") == 4
        page.locator("#eventList input[data-g='digital']").uncheck()
        events = page.locator("#eventList tbody tr").all_inner_texts()
        # The first order and answer of each telegraph is a row of its own: a device that sends only when operated has no other sign of it (#316).
        expect = [("事件 RA (d9)", "RA0001 SYNTHETIC OPERATION", "6 次"),
                  ("俥鐘 RC (d9)", "指令・機側・主機 1", "首次收到 → 海上全速前進"), ("俥鐘 RC (d9)", "回應・駕駛台・主機 1", "首次收到 → 半速前進・海上航行（F/A）"),
                  ("俥鐘 RC (d5)", "回應・駕駛台", "首次收到 → 停俥・備俥（S/B）"), ("警報 VD (d9)", "011 SYNTHETIC SENSOR LOST", "— → 發生・未確認"),
                  ("警報 RA (d9)", "SYNTHETIC TARGET LOST [警告・類別 A・代碼 3001/1]", "— → 發生・未確認"), ("VDR 自身警報", "SYNTHETIC VDR INPUT（網路感測器 5・Synthetic steering", "[Indication]", "— → active (Indication)"),
                  ("俥鐘 RC (d9)", "回應・駕駛台・主機 1", "半速前進・海上航行（F/A） → 全速前進・海上航行（F/A）"), ("操舵模式", "(d5)", "手動 → 自動（定向）"),
                  ("警報 VD (d9)", "SYNTHETIC SENSOR LOST", "發生・未確認 → 發生・已確認"), ("警報 VD (d9)", "SYNTHETIC SENSOR LOST", "發生・已確認 → 正常・已確認"),
                  ("警報 RA (d9)", "SYNTHETIC TARGET LOST", "發生・未確認 → 發生・已確認"), ("VDR 自身警報", "SYNTHETIC VDR INPUT", "active (Indication) → normal"),
                  ("俥鐘 RC (d5)", "回應・駕駛台", "停俥・備俥（S/B） → 慢速後退・備俥（S/B）"),
                  ("警報 RA (d9)", "SYNTHETIC CAUTION [注意・類別 B・代碼 3002/1：與連接設備的通訊中斷] — Check the synthetic sensor", "— → 發生・未確認"),
                  ("警報 VR (d9)", "SYNTHETIC LOST LAN（網路感測器 5・Synthetic steering", "[注意・類別 B・代碼 3003/22", "— → 發生・未確認"),
                  ("警報清單 RA (d9)", "3002/1（SYNTHETIC CAUTION）・3022/1（警告：電源故障）・SYN 900001/1")]
        assert len(events) == len(expect), events
        for row, parts in zip(events, expect):
            assert all(x in row for x in parts), (row, parts)
        page.locator("#eventList tbody tr[data-i='7'] button[data-t]").click()
        page.wait_for_function("document.querySelector('#eventList tr.cur')?.dataset.i === '7'", timeout=30000)
        assert abs(page.evaluate("(__vdrReview.W0 + __vdrReview.player.currentTime * 1000)") - (t0 + 44600)) < 2, "jump to the telegraph change"
        result["event_rows"] = len(events)
        page.locator("#eventList input[data-g='digital']").check()
        page.locator("#eventDetails .tool-window").screenshot(path=str(out / "synthetic-events.png"))
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        for text in ("序列埠 1", "Synthetic GPS｜SYNTHETIC SYN-SER1", "GPRMC 90", "船位、對地航速／航向", "網路感測器 5", "AGRSA 90",
                     "僅列出，尚未解讀", "網路感測器 9", "設定中找不到這個來源", "序列埠 3", "已設定，但載入範圍內沒有收到資料",
                     "數位輸入（設定啟用 3 個）", "Safety: FIRE 2", "雷達／影像輸入（設定啟用 2 個）", "Radar1", "Radar2",
                     "類比輸入（設定啟用 2 個）", "radar0_0：6 個區塊", "radar1_1：6 個區塊", "已讀取：錄音", "已讀取：雷達畫面", "已讀取：數位輸入狀態", "尚未解讀",
                     "attachedinfo0：6 個區塊 已讀取：沒有使用中海圖", "attachedinfo1：6 個區塊 已讀取：使用中海圖", "attachedinfo5：6 個區塊 已讀取：使用中海圖"):
            assert text in streams, text
        assert FX.HIDDEN not in page.content(), "vessel identity shown"
        result["stream_rows"] = page.locator("#streamList table.streams tbody tr").count()
        assert result["stream_rows"] == 6, result["stream_rows"]   # c1, c2, d5, d7, d9 with data; c3 configured, silent
        page.locator("#streamDetails .tool-window").screenshot(path=str(out / "synthetic-stream-list.png"))
        page.locator("#uiLanguage").select_option("en")
        english = page.locator("#streamList").inner_text()
        assert "LAN sensor 5" in english and "Listed only, not decoded" in english and "Digital inputs (3 active" in english, english[:300]
        assert page.locator("#radarCap_radar0_0").text_content().startswith("Radar 1") and "VDR receive time" in page.locator("#radarState_radar0_0").text_content()
        press_tab(page, "digital")
        assert "3 digital inputs have records" in page.locator("#digitalList").inner_text()
        # The row is marked just after the panel opens. Kept after a language switch, and only one row.
        page.locator("#digitalList tr.cur").first.wait_for()
        assert page.locator("#digitalList tr.cur").count() == 1, "highlight kept after a language switch"
        assert "State at the playback position" in page.locator("#digitalList").inner_text()
        page.locator("#toolDock [data-tab=conning]").click()
        conning_en = page.locator("#conningList").inner_text()
        press_tab(page, "raw")
        # Still at the telegraph change clicked above (44.6 s): the answer-back already reads full ahead, steering still manual.
        assert page.locator("#toolDock [data-tab=raw]").evaluate("b => b.title || b.innerText").startswith("Raw sentences") and "Sentence (as received)" in page.locator("#rawList").inner_text()
        assert "Rudder angle" in conning_en and "Manual" in conning_en and "answer Full ahead, Full away (F/A) (bridge)" in conning_en, conning_en
        page.locator("#toolDock [data-tab=event]").click()
        assert "Events" in page.locator("#toolDock [data-tab=event]").inner_text() and "Manual → Autopilot (heading)" in page.locator("#eventList").inner_text()
        page.locator("#eventList tr.cur").first.wait_for()
        assert page.locator("#eventList tr.cur").count() == 1, "event highlight kept after a language switch"
        page.locator("#uiLanguage").select_option("zh-TW")
        visibility = result["radar_visibility"] = verify_radar_visibility(page, t0)
        window = result["corrected_window"] = verify_corrected_window(page, t0)
        assert visibility == {"single_decodes": [1, 0], "collapsed_decodes": [0, 0]}, (visibility, window)
        assert window["outside_buttons"] == 0, window
        assert window["raw_outside_buttons"] == 0 and window["dated_raw"], window
        assert all(abs(got - want) < 2 for got, want in zip(window["cross_day_position_ms"], (20000, 40000, 40000))), window
        assert abs(window["next_day_position_ms"] - 12000) < 2, window
        result["charts_in_use"] = verify_charts_in_use(page, t0)
        enable_virtual_project_file(page)
        project = save_project(page)
        assert re.fullmatch(r"[0-9a-f]{64}", project["recording_id"]), project.get("recording_id")
        assert project["extra"]["radar_clock"] == "time"
        result["project_saved"] = True
        reveal_control(page, "#exportWhole")
        with page.expect_download(timeout=120000) as download:
            tick_channels(page, "M1")
            page.locator("#exportWhole").click()
        saved = out / "synthetic-furuno-M1.zip"
        download.value.save_as(saved)
        with zipfile.ZipFile(saved) as archive:
            receipts = [json.loads(archive.read(n)) for n in archive.namelist() if n.lower().endswith(".json")]
        manifest = next(r for r in receipts if r.get("codec") == "vorbis")
        assert manifest["channel"] == "M1" and manifest["channel_config"]["input"] == "MIC1"
        assert manifest["furuno"]["check_list_md5"] == {"blocks": 6, "verified_now": 6, "reused_from_index": 0}
        assert len(manifest["decoder_records"]) == 6 and manifest["decoder_records"][1]["previous_block_packet"] is True
        assert manifest["covered_samples"] + manifest["zero_filled_samples"] == manifest["decoded_samples"]
        assert manifest["zero_filled_samples"] >= 512 and len(manifest["verified_blocks"]) == 6
        assert manifest["furuno"]["check_format"] == "64-byte"
        screens = manifest["screen_selection"]
        assert screens["clock"] == "image_utc" and screens["units"][0]["frames"][0]["delay_ms"] == 750
        result["export"] = {"entries": len(receipts) + 1, "decoder_records": len(manifest["decoder_records"])}
        # Even with a hot PCM cache a fresh export needs the current source.
        page.evaluate("""() => {
          const read = File.prototype.arrayBuffer;
          File.prototype.arrayBuffer = function() {
            if (this.name === 'block.1.5002') return Promise.reject(new Error('synthetic missing block'));
            return read.call(this);
          };
        }""")
        downloads = len(evidence["downloads"])
        page.locator("#exportWhole").click()
        page.wait_for_function("document.querySelector('#exportstatus').textContent.includes('block.1.5002')")
        assert len(evidence["downloads"]) == downloads
        result["failed_export_refused"] = True
        assert_bounded(diagnostic(page)["stats"], page=page)
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert_map_only_network(evidence)
        result["ok"] = True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


SPLIT_COMPARE_JS = """async ({files, plan}) => {
  const d = window.__vdrReview, b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)), out = {};
  for (const p of plan) {
    const parts = files[p.member].map(b64), total = parts.reduce((n, b) => n + b.length / 2, 0), want = new Int16Array(total);
    let o = 0;
    for (const b of parts) { const v = new DataView(b.buffer); for (let i = 0; i < b.length / 2; i++) want[o++] = v.getInt16(2 * i, true); }
    const r = await d.store.readRange(p.ch, 0, d.store.duration), first = Math.round((p.start0 - d.W0) / 1000 * p.rate);
    let maxdiff = 0, compared = 0;
    for (let k = 0; k < total; k++) { const j = first + k; if (j < 0 || j >= r.pcm.length) continue; maxdiff = Math.max(maxdiff, Math.abs(want[k] - r.pcm[j])); compared++; }
    out[p.ch] = {maxdiff, compared, total, first, sources: r.sources.map(s => s.furuno), codecs: [...new Set(r.sources.map(s => s.codec))]};
  }
  return out;
}"""


def synthetic_split(browser, html: Path, out: Path) -> dict:
    """A per-stream export of an older FURUNO VDR: PCM read sample-exactly, PNG radar, alarms, export receipt."""
    made = FX.make_split_extract(out / "fixture_split")
    folder, rate = Path(made["folder"]), FX.SPLIT_RATE
    start0 = FX.expected_layout(made["samples"], made["block_times_ms"], rate)[0]
    files = {m: [base64.b64encode((folder / n).read_bytes()).decode() for n in names] for m, names in made["audio"].items()}
    plan = [{"ch": ch, "member": m, "start0": start0, "rate": rate} for ch, m in (("V1", "audio0"), ("V2", "audio1"), ("M1", "audio2"))]
    context, page, evidence = open_page(browser, html, True)
    result = {"fixture_blocks": len(made["block_ids"]), "ok": False}
    try:
        page.locator("#fdir").set_input_files(made["folder"])
        summary = finish_load(page)
        assert "FURUNO 分檔匯出" in summary and "5 個區塊" in summary, summary
        assert "45 個檔的 MD5 與 VdrCheckList.dat 一致" in summary, summary
        # The coverage of the vendor's MD5 list is a detail, so it is under the folded details (#76, #131).
        assert "0x1A" not in summary and "20 個檔只算到第一個 0x1A" in page.locator("#dirsum details").text_content(), summary
        assert "1 個區塊有檔案但 Track.txt 沒有列出" in summary, summary
        labels = page.locator("#ch option").all_inner_texts()
        result["channels"] = labels
        assert len(labels) == 3 and any("MIC 1＋2 混音" in t and "Synthetic position 5" in t for t in labels), labels
        compared = page.evaluate(SPLIT_COMPARE_JS, {"files": files, "plan": plan})
        for p in plan:
            c = compared[p["ch"]]
            assert c["maxdiff"] == 0 and c["compared"] == c["total"] == sum(made["samples"]), (p["ch"], c)
            assert c["codecs"] == ["pcm"] and [x["block_id"] for x in c["sources"]] == made["block_ids"], c
        result["pcm"] = {ch: {k: c[k] for k in ("maxdiff", "compared")} for ch, c in compared.items()}
        t0 = made["block_times_ms"][0]
        seek(page, t0 + 6000)
        result["navigation"] = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "8.0" in result["navigation"][0] and "45.0" in result["navigation"][1], result["navigation"]
        assert page.locator("#radarDetails").evaluate("e=>e.open"), "#48: the screens start open"
        page.locator("#radarTabs [data-k='all']").click()
        seek(page, t0 + 30000)
        units = radar_ready(page, 2)
        assert [u["member"] for u in units] == ["radar0", "radar1"] and [u["width"] for u in units] == [48, 40], units
        assert units[0]["caption"].startswith("雷達 1") and units[1]["caption"].startswith("雷達 2"), units
        # Only the time the VDR received each image. 30 s in: radar 1's latest is the second block's (received 27 s in),
        # radar 2's is also the second block's (24 s in); the third block's images arrive at 42 s and 39 s.
        assert all("VDR 收到時間" in u["state"] and "畫面時間" not in u["state"] for u in units), units
        assert "播放位置前 3 秒" in units[0]["state"] and "播放位置前 6 秒" in units[1]["state"], units
        assert "沒有附帶畫面時間" in page.locator("#radarNote").text_content()
        result["radar"] = [{"member": u["member"], "width": u["width"]} for u in units]
        page.locator("#eventDetails").evaluate("n => { n.open = true; }")
        events = page.locator("#eventList").inner_text()
        assert "Alarm｜Serial 03CH No Connection — 303（序列埠 3・Synthetic echo sounder" in events and "Occurrence → Occurrence (ACK done)" in events, events[:600]
        assert "MIC｜MIC M1 Threshold 10 — Value 300" in events, events[:600]
        assert "Alarm ACK｜Alarm Ack — 303（序列埠 3・" in events, events[:600]
        result["alarm_rows"] = events.count("Serial 03CH No Connection")
        # The fixture writes main-board serial 1 and 2 as tags 65 and 66, as the real per-stream exports do.
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        assert "序列埠 1" in streams and "Synthetic GPS" in streams and "序列埠 65" not in streams, streams[:800]
        reveal_control(page, "#exportWhole")
        with page.expect_download(timeout=120000) as download:
            tick_channels(page, "M1")
            page.locator("#exportWhole").click()
        saved = out / "synthetic-furuno-split-M1.zip"
        download.value.save_as(saved)
        with zipfile.ZipFile(saved) as archive:
            receipts = [json.loads(archive.read(n)) for n in archive.namelist() if n.lower().endswith(".json")]
        manifest = next(r for r in receipts if r.get("codec") == "pcm")
        assert manifest["channel"] == "M1" and manifest["channel_config"]["input"] == "M1/M2" and manifest["channel_config"]["mixed"] is True
        assert "per-stream" in manifest["source_format"] and manifest["furuno"]["layout"] == "split"
        assert manifest["furuno"]["check_list_md5"]["files"] == 45 and manifest["furuno"]["check_list_md5"]["files_covered_in_part"] == 20
        assert "0x41-0x48 is main-board channel 1-8" in manifest["furuno"]["serial_port_rule"]
        assert len(manifest["decoder_records"]) == 5 and manifest["zero_filled_samples"] >= 0
        result["export"] = {"entries": len(receipts) + 1, "decoder_records": len(manifest["decoder_records"])}
        assert_bounded(diagnostic(page)["stats"])
        # The index kept at load: choosing the same folder again compares no file content, only the metadata files.
        page.reload()   # a page holds one recording: "Change folder" opens it anew
        page.locator("#fdir").set_input_files(made["folder"])
        wait_until(page, lambda: page.locator("#dirsum").get_attribute("aria-busy") is None
                   and "FURUNO" in page.locator("#dirsum").inner_text(), "index again", timeout=120)
        again = page.locator("#dirsum").inner_text()
        assert "45 個檔（本次比對 0 個，另 45 個沿用" in again, again
        result["kept_index_reused"] = 45
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert_map_only_network(evidence)
        result["ok"] = True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


def real(browser, html: Path, source: Path) -> dict:
    """Counts only. The ZIP is read in memory and its files handed to the page through an intercepted fake host."""
    archive = zipfile.ZipFile(source)
    files = {PurePosixPath(n).name: n for n in archive.namelist() if not n.endswith("/")}
    context, page, evidence = open_page(browser, html, False)
    page.route(MEMORY_HOST + "**", lambda route: route.fulfill(
        status=200, body=archive.read(files[unquote(route.request.url[len(MEMORY_HOST):])]),
        headers={"content-type": "application/octet-stream", "access-control-allow-origin": "*"}))
    result = {"files": len(files), "ok": False}
    try:
        page.evaluate("""async ({host, names}) => {
          const dt = new DataTransfer();
          for (const n of names) dt.items.add(new File([await (await fetch(host + encodeURIComponent(n))).blob()], n));
          const input = document.querySelector('#fdir'); input.files = dt.files; input.dispatchEvent(new Event('change'));
        }""", {"host": MEMORY_HOST, "names": sorted(files)})
        summary = finish_load(page)
        result["summary_furuno"] = "FURUNO Live Player" in summary
        result["summary_check_list_match"] = "抽取時的檢查檔相符" in summary
        d = diagnostic(page)
        result["channels"] = len(d["channels"])
        result["records_per_channel"] = sorted({c["records"] for c in d["channels"]})
        reads = {}
        for c in d["channels"]:
            for at in (0, d["duration"] / 2):
                r = page.evaluate(READ_JS, {"ch": c["name"], "start": at, "end": min(at + 120, d["duration"])})
                key = c["name"] + ("@start" if at == 0 else "@middle")
                reads[key] = {"samples": r["samples"], "nonzero_fraction": round(r["nonzero"] / r["samples"], 3),
                              "gaps": len(r["gaps"]), "records": len(r["sources"]),
                              "stitched": sum(1 for s in r["sources"] if s["previous_block_packet"]),
                              "lead_samples": [s["undecodable_lead_samples"] for s in r["sources"] if s["undecodable_lead_samples"]]}
                assert_bounded(r["stats"], page=page)
        result["reads"] = reads
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        result["stream_list"] = {"nmea_rows": page.locator("#streamList table.streams tbody tr").count(),
                                 "not_configured_rows": page.locator("#streamList td .warn").count(),
                                 "listed_only_rows": page.locator("#streamList td.note").count(),
                                 "sections": page.locator("#streamList h3").count()}
        assert result["stream_list"]["nmea_rows"] > 0 and result["stream_list"]["sections"] >= 5
        # Radar and digital inputs: counts and decoded image sizes only (the images may show case details).
        d = diagnostic(page)
        seek(page, page.evaluate("__vdrReview.W0") + d["duration"] * 500)
        page.wait_for_timeout(500)
        if page.locator("#radarDetails").is_visible():
            page.locator("#radarDetails").evaluate("e=>{e.open=true}")
        units = page.evaluate(RADAR_JS)
        if units:
            units = radar_ready(page, len(units))
        page.locator("#digitalDetails").evaluate("n => { n.open = true; }")
        result["radar"] = {"units": len(units), "widths_at_middle": sorted({u["width"] for u in units}),
                           "standby_or_no_input_at_middle": sum(("待機" in u["state"]) or ("No Input" in u["state"]) for u in units),
                           "receive_time_shown": sum("VDR 收到" in u["state"] for u in units),
                           "read_errors_shown": page.locator("#radarGrid .err").count() + page.locator("#streamList p.warn").count()}
        result["digital"] = {"rows": page.locator("#digitalList table.changes tbody tr").count(), "inputs_with_state": page.locator("#digitalNow tr").count(),
                             "unreadable_warning": page.locator("#digitalList p.warn").count(),
                             "labelled_from_configuration": page.locator("#digitalList table.changes tbody td:nth-child(3)").evaluate_all(
                                 "cells => cells.filter(c => !/狀態 \\d/.test(c.innerText)).length")}
        page.locator("#rawDetails").evaluate("n => { n.open = true; }")
        page.wait_for_timeout(500)
        result["raw"] = {"sources": page.locator("#rawBody > tr[data-k]").count(),
                         "with_sentence_at_middle": page.locator("#rawBody td.raw").evaluate_all("cells => cells.filter(c => c.innerText !== '—').length")}
        page.locator("#eventDetails").evaluate("n => { n.open = true; }")
        result["conning"] = {"rows": page.locator("#conningList .k").count(),
                             "rows_with_value_at_middle": page.locator("#conningList .k + div").evaluate_all("cells => cells.filter(c => c.innerText.trim() !== '—').length")}
        kinds = page.locator("#eventList tbody td:nth-child(2)").evaluate_all(
            "cells => cells.map(c => c.innerText.split(' ')[0])")
        result["events"] = {"rows": len(kinds), "by_item": {k: kinds.count(k) for k in sorted(set(kinds))},
                            "alarm_lines_skipped_warning": page.locator("#eventList p.warn").count()}
        page.wait_for_timeout(500)
        result["navigation_has_values"] = [not page.locator(s).text_content().endswith("—") for s in ("#vsog", "#vhdg")]
        assert result["summary_furuno"] and result["summary_check_list_match"]
        assert all(v["records"] and v["stitched"] >= v["records"] - 1 for v in reads.values()), reads
        assert not evidence["page_errors"], len(evidence["page_errors"])
        assert not evidence["console_errors"], len(evidence["console_errors"])
        evidence["network_details"] = [x for x in evidence["network_details"] if not x["url"].startswith(MEMORY_HOST)]
        evidence["network_requests"] = [x for x in evidence["network_requests"] if not x.startswith(MEMORY_HOST)]
        assert_map_only_network(evidence)
        assert not evidence["downloads"]
        result["ok"] = True
    finally:
        context.close()
    return result


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-furuno")
    parser.add_argument("--real-zip", type=Path, help="Explicitly authorized local extract ZIP; read in memory, counts only")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True,
                                             args=["--mute-audio"], timeout=30000)
        try:
            if args.real_zip:
                result = {"real": real(browser, args.html, args.real_zip)}
            else:
                result = {"synthetic": synthetic(browser, args.html, args.out),
                          "synthetic_split": synthetic_split(browser, args.html, args.out)}
        finally:
            browser.close()
    emit("done", **result)
    return 0 if all(v.get("ok") for v in result.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
