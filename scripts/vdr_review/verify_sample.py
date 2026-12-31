"""Load the downloadable synthetic sample (sample_export.py) in the built tool, as a new user would.

Checks that the folder is read as a FURUNO per-stream export with both channels, that the voices are where the
sample puts them, that the ship state, the three AIS targets (in the list and on the map, #73), both screens, the
telegraph change and the alarm appear (named on the overview bar and reached by clicking their marks, #74), and that no request leaves the page except map tiles. A folder holding two copies of the sample lists
both, and either can be chosen and switched (#57); folders without a recording say why (#58). A copy without AIS targets
offers to add an AIS file on the map (#131). The manual opens from the page without a request (#133). With --zip it checks a published ZIP instead of a freshly
generated folder. Synthetic data only.
"""
from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import io
import json
import math
import re
import shutil
import sys
import tempfile
import wave
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sample_export as SAMPLE  # noqa: E402
from verify_furuno import finish_load, radar_ready, seek, wait_until  # noqa: E402
from verify_longform import (BROWSERS, ROOT, assert_map_only_network, diagnostic, enable_virtual_project_file, open_page,  # noqa: E402
                             open_part, press_tab, save_project, set_editmode, tick_channels, ticked_channels)

LEVEL_JS = """async ({ch, start, end}) => {
  const r = await window.__vdrReview.store.readRange(ch, start, end);
  let sum = 0; for (const v of r.pcm) sum += v * v;
  return {samples: r.pcm.length, rms: Math.sqrt(sum / Math.max(1, r.pcm.length)), gaps: r.qa.gaps.length};
}"""


def emit(event: str, **fields) -> None:
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


def verify(browser, html: Path, folder: Path) -> dict:
    context, page, evidence = open_page(browser, html, True)
    result = {"folder": folder.name, "ok": False}
    t0 = SAMPLE.T0 * 1000
    try:
        page.locator("#fdir").set_input_files(str(folder))
        summary = finish_load(page)
        assert "FURUNO 分檔匯出" in summary and f"{SAMPLE.BLOCKS} 個區塊" in summary, summary
        # The header shows the two-part own report, even though the track comes from GPS.
        title = page.locator("#sessionDetails > summary")
        for expected in (SAMPLE.OWN_NAME, f"MMSI {SAMPLE.OWN_MMSI}", f"IMO {SAMPLE.OWN_IMO}", "16:00:00", "16:02:00"):
            assert expected in title.inner_text(), title.inner_text()
        title.press("Enter")
        details = page.locator("#sessionDetails .layout-pop")
        assert details.is_visible() and "UTC+8" in details.inner_text()
        assert SAMPLE.OWN_NAME in page.locator("#sessionShip").inner_text()
        title.press("Escape")
        assert not details.is_visible() and page.evaluate("__vdrReview.player.paused")
        labels = page.eval_on_selector_all("#ch option", "o => o.map(x => x.textContent)")
        assert len(labels) == 2 and any("Synthetic wheelhouse center" in t for t in labels), labels
        result["channels"] = labels
        result["listening_time"] = check_listening_time(page)
        d = diagnostic(page)
        assert round(d["duration"]) == SAMPLE.BLOCKS * SAMPLE.BLOCK_S, d["duration"]
        # Speech where the sample puts it, near silence where it does not.
        levels = {}
        for c in d["channels"]:
            member = "audio0" if c["name"].startswith("V") else "audio1"
            start, length, _ = SAMPLE.SPEECH[member][0]
            talk = page.evaluate(LEVEL_JS, {"ch": c["name"], "start": start + 0.2, "end": start + length - 0.2})
            quiet = page.evaluate(LEVEL_JS, {"ch": c["name"], "start": 0.0, "end": 1.5})
            assert talk["samples"] and not talk["gaps"] and talk["rms"] > 5 * quiet["rms"] > 0, (c["name"], talk, quiet)
            levels[c["name"]] = {"speech_rms": round(talk["rms"], 4), "quiet_rms": round(quiet["rms"], 5)}
        result["levels"] = levels
        # Ship state on autopilot, then in the turn.
        seek(page, t0 + 20_000)
        steady = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "12.0" in steady[0] and "45.0" in steady[1], steady
        # Each step in the same audio chunk updates the map immediately, once per button press (#587).
        steps = page.evaluate("""() => {
          const {player, ship} = __vdrReview, moves = [], moved = () => moves.push(player.currentTime);
          ship.on('move', moved);
          try {
            document.querySelector('[data-j="3"]').click();
            document.querySelector('[data-j="-3"]').click();
          } finally { ship.off('move', moved); }
          return moves;
        }""")
        assert steps == [23, 20], steps
        seek(page, t0 + 70_000)
        turning = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        # The last heading sentence before 70 s is the one at 69.16 s.
        assert f"{SAMPLE.own_state(69)['heading']:.1f}" in turning[1] and f"{SAMPLE.own_state(69)['sog']:.1f}" in turning[0], turning
        result["ship_state"] = {"20 s": steady, "70 s": turning}
        others = page.eval_on_selector_all("#other option", "o => o.map(x => `${x.textContent} ${x.value}`)")
        for name in ("SYNTHETIC ALPHA", "SYNTHETIC BRAVO", "SYNTHETIC CHARLIE"):
            assert any(name in o for o in others), (name, others)
        result["ais_targets"] = len([o for o in others if "SYNTHETIC" in o])
        result["map_targets"] = check_map_targets(page, t0)
        result["event_marks"] = check_event_marks(page, t0)
        result["plot"] = check_plot_readout(page, t0)
        result["find"] = check_find(page, t0)
        result["coverage"] = check_coverage(page)
        result["mark_and_channel"] = check_mark_and_channel(page)
        result["fast_playback"] = check_fast_playback(page, t0)
        result["stretches"] = check_stretches(page, t0)
        result["sound"] = check_sound(page, t0)
        result["targets"] = check_targets(page, t0)
        result["many targets"] = check_many_targets(page)
        result["values"] = check_values_and_picture(page, t0)
        result["video"] = check_video(page, t0)
        result["search"] = check_event_search(page)
        result["measure"] = check_measure(page)
        result["map_picture"] = check_map_picture(page, t0)
        result["copied"] = check_copied_table(page)
        result["clip"] = check_clip(page)
        result["steady"] = check_steady(page, t0)
        result["night"] = check_night(page)
        result["layouts"] = check_layouts(page)
        result["second_window"] = check_second_window(page, t0)
        check_radar_window(page)
        assert page.locator("#radarDetails").evaluate("e=>e.open"), "the screens start open (#48)"
        page.locator("#radarTabs [data-k='all']").click()
        seek(page, t0 + 2_000)
        result["first_screens"] = check_first_screens(page)
        seek(page, t0 + 30_000)
        units = radar_ready(page, 2)
        assert sorted(u["width"] for u in units) == [480, 560], units
        result["screens"] = [{"member": u["member"], "width": u["width"]} for u in units]
        page.locator("#eventDetails").evaluate("n => { n.open = true; }")
        events = page.locator("#eventList").inner_text()
        for expected in ("AIS 安全訊息", SAMPLE.SAFETY_TEXT, "SYNTHETIC CPA TCPA ALARM", "MIC M1 Threshold 10", "俥鐘 RC (d6)", "半速前進", "操舵模式"):
            assert expected in events, (expected, events[:1200])
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        assert "Synthetic GPS" in streams and "Synthetic AIS" in streams, streams[:800]
        result["shore_time"] = check_shore_time(page, streams)
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert_map_only_network(evidence)
        result["ok"] = True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


PINS_JS = "() => [...document.querySelectorAll('.ais-pin')].map(p => p.dataset.mmsi).sort()"
INSIDE_JS = """() => { const m = document.querySelector('#map').getBoundingClientRect(), o = document.querySelector('.other-pin');
  if (!o) return false; const r = o.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  return x >= m.left && x <= m.right && y >= m.top && y <= m.bottom; }"""
TOGGLE_JS = """name => { const l = [...document.querySelectorAll('.leaflet-control-layers-overlays label')].find(x => x.textContent.trim() === name);
  l.querySelector('input').click(); }"""


def check_map_targets(page, t0: int) -> dict:
    """Every AIS target's last report is drawn on the map; a click selects it as the other vessel; the selected
    vessel has a labelled locator and, when it is off the map, an edge hint that fits both ships (#73)."""
    seek(page, t0 + 30_000)
    page.evaluate("() => __vdrReview.map.setZoom(13, {animate: false})")
    every = sorted(str(t[0]) for t in SAMPLE.TARGETS)
    page.wait_for_function(f"n => ({PINS_JS})().length === n", arg=len(every))
    assert page.evaluate(PINS_JS) == every, page.evaluate(PINS_JS)
    first, name = str(SAMPLE.TARGETS[0][0]), SAMPLE.TARGETS[0][1]
    tip = page.locator(f".ais-pin[data-mmsi='{first}']")
    tip.hover()
    page.wait_for_selector(".leaflet-tooltip-pane .leaflet-tooltip")
    tooltip = page.locator(".leaflet-tooltip-pane .leaflet-tooltip").last.inner_text()
    assert name in tooltip and first in tooltip and "SOG" in tooltip, tooltip
    tip.click()
    page.wait_for_function("v => document.querySelector('#other').value === v", arg=first)
    page.wait_for_function(f"n => ({PINS_JS})().length === n", arg=len(every) - 1)
    assert first not in page.evaluate(PINS_JS)
    label = page.locator(".leaflet-tooltip.other-label").inner_text()
    assert label == name, label
    # #240: the name is inside the map wherever the vessel is on it, and does not cover the own ship.
    for from_right in (20, 40, 120, 260):
        spot = page.evaluate("""gap => { const box = q => document.querySelector(q).getBoundingClientRect(), map = box('#map'), pin = box('.other-pin');
          __vdrReview.map.panBy([Math.round(pin.left + pin.width / 2 - map.right + gap), 0], {animate: false});
          const at = box('.other-pin'), name = box('.leaflet-tooltip.other-label');
          const own = document.querySelector('.ownship-pin').getBoundingClientRect(), x = own.left + own.width / 2, y = own.top + own.height / 2;
          return {near: Math.abs(name.top + name.height / 2 - at.top - at.height / 2) < 40, inside: name.left >= map.left - 1 && name.right <= map.right + 1,
            clear: x < name.left || x > name.right || y < name.top || y > name.bottom}; }""", from_right)
        assert spot == {"near": True, "inside": True, "clear": True}, (from_right, spot)
    # Following the own ship close in puts the other vessel off the map: the hint names it and fits both ships.
    assert page.locator("#follow").is_checked()
    page.evaluate("() => __vdrReview.map.setZoom(18, {animate: false})")
    page.wait_for_selector("#otherHint:not([hidden])")
    hint = page.locator("#otherHint").inner_text()
    assert name in hint and " km" in hint and " NM" in hint, hint
    assert page.evaluate("""() => { const a = document.querySelector('#otherHint').getBoundingClientRect(), b = document.querySelector('#map').getBoundingClientRect();
      return a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom; }"""), "the hint stays inside the map"
    assert not page.evaluate(INSIDE_JS)
    page.locator("#otherHint").click()
    page.wait_for_selector("#otherHint", state="hidden")
    assert not page.locator("#follow").is_checked() and page.evaluate(INSIDE_JS)
    # The layer can be switched off and on.
    page.evaluate(TOGGLE_JS, "AIS 目標")
    page.wait_for_function(f"() => ({PINS_JS})().length === 0")
    page.evaluate(TOGGLE_JS, "AIS 目標")
    page.wait_for_function(f"n => ({PINS_JS})().length === n", arg=len(every) - 1)
    page.locator("#follow").check()
    return {"pins": every, "selected": first, "hint": hint, "vectors": check_vectors(page), "stations": check_stations(page)}


def check_measure(page) -> dict:
    """The ruler on the map and on an enlarged screen (#213): two clicks, a length and an angle; a typed length sets the scale."""
    page.evaluate("() => __vdrReview.map.setZoom(15, {animate: false})")
    box = page.locator("#map").bounding_box()
    middle, side = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2), box["x"] + box["width"] / 2 + 60
    other = page.locator("#other").input_value()
    page.locator("#mapMeasure").click()
    page.mouse.move(*middle)
    assert page.locator(".measure-label").inner_text() == "點起點"
    page.mouse.click(*middle)
    page.mouse.click(side, middle[1])
    on_map = page.locator(".measure-label").inner_text()
    expected = page.evaluate("([a, b]) => { const m = __vdrReview.map, at = p => m.containerPointToLatLng(p), r = VDRMeasure.between(...[a, b].map(p => { const q = at(p); return [q.lat, q.lng]; })); return r.metres; }",
                             [[box["width"] / 2, box["height"] / 2], [box["width"] / 2 + 60, box["height"] / 2]])
    metres = int(re.search(r"([\d,]+) m", on_map).group(1).replace(",", ""))
    assert abs(metres - expected) <= max(3, expected * 0.03) and re.search(r"0(89|90)\.\d°", on_map), (on_map, expected)
    assert page.locator("#other").input_value() == other, "measuring does not choose a vessel"
    page.locator("#mapMeasure").click()
    page.wait_for_function("!document.querySelector('.measure-label')")
    assert page.locator("#mapMeasure").get_attribute("aria-pressed") == "false"

    page.locator("#radarGrid img:visible").first.click()
    page.wait_for_function("document.querySelector('#radarBig').naturalWidth > 0")
    page.locator("#radarMeasure").click()
    page.wait_for_timeout(200)
    big = page.locator("#radarBig").bounding_box()
    centre = (big["x"] + big["width"] / 2, big["y"] + big["height"] / 2)
    reach = min(big["width"], big["height"]) / 2 - 20
    page.mouse.click(*centre)
    page.mouse.click(centre[0] + reach, centre[1])
    assert page.evaluate("document.activeElement.id") == "radarLength", "the length can be typed at once"
    page.keyboard.type("3")
    page.keyboard.press("Enter")
    assert page.locator("#radarBig").bounding_box() == big, "the picture stays where it is"
    page.mouse.click(*centre)
    page.mouse.click(centre[0], centre[1] - reach / 2)
    on_screen = [page.locator("#radarLength").input_value(), page.locator("#radarReading").inner_text(), page.locator("#radarScaleFrom").inner_text()]
    assert abs(float(on_screen[0]) - 1.5) <= 0.03 and on_screen[1].endswith("000.0°") and "16:0" in on_screen[2], on_screen
    page.locator("#radarClose").click()
    page.wait_for_function("document.querySelector('#radarMeasure').getAttribute('aria-pressed') === 'false'")
    return {"map": on_map, "screen": on_screen}


# What the edge of the map cuts off is not counted.
ON_MAP_JS = """() => { const m = document.querySelector('#map').getBoundingClientRect();
  return Object.fromEntries(['.ownship-pin', '.other-pin', '.ais-pin', '.ais-station'].map(q => [q, [...document.querySelectorAll(q)].filter(e => {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return x > m.left + 12 && x < m.right - 12 && y > m.top + 12 && y < m.bottom - 12; }).length])); }"""
# The first and the last row of the map in the saved picture, and how much of it has each colour; the legend and the strip are white at the edge.
SAVED_MAP_JS = """async data => { const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
  const c = document.createElement('canvas'), w = c.width = image.naturalWidth, h = c.height = image.naturalHeight, g = c.getContext('2d'); g.drawImage(image, 0, 0);
  const px = g.getImageData(0, 0, w, h).data, colour = i => px[i] << 16 | px[i + 1] << 8 | px[i + 2], seen = new Map(), rows = [];
  for (let y = 0; y < h; y++) if (colour(4 * (y * w + 1)) !== 0xffffff) rows.push(y);
  for (let i = 4 * rows[0] * w; i < 4 * (rows.at(-1) + 1) * w; i += 4) seen.set(colour(i), (seen.get(colour(i)) || 0) + 1);
  return {width: w, height: h, from: rows[0], to: rows.at(-1) + 1, colours: Object.fromEntries([...seen].map(([k, n]) => ['#' + k.toString(16).padStart(6, '0'), n]))}; }"""


def check_map_picture(page, t0: int) -> dict:
    """The map saved as it is shown: the ships, the basemap with its source, and a legend of what is in view; the same by night. Basemap tiles that are missing on the screen or cannot be had again are left out, and that is said."""
    tile, refused = SAMPLE.Canvas(256, 256, (10, 120, 200)).png(), []  # refused: [1] every tile, [2] every second column
    page.route("https://wmts.nlsc.gov.tw/**", lambda route: route.abort() if refused and int(route.request.url.rsplit("/", 1)[1]) % refused[0] == 0 else route.fulfill(
        status=200, body=tile, headers={"content-type": "image/png", "access-control-allow-origin": "*"}))
    vessel, name = str(SAMPLE.TARGETS[0][0]), SAMPLE.TARGETS[0][1]
    choose, before = "(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", page.locator("#other").input_value()
    seek(page, t0 + 60_000)
    page.locator("#other").evaluate(choose, vessel)
    page.locator("#follow").check()
    zoom = "z => __vdrReview.map.setZoom(z, {animate: false})"
    base = """name => { const l = [...document.querySelectorAll('.leaflet-control-layers-base label')].find(x => x.textContent.trim() === name); l.querySelector('input').click(); }"""
    lines = """() => [document.querySelectorAll('#map .grat-label').length > 0,
      [...document.querySelectorAll('.leaflet-control-layers-overlays label')].find(x => x.textContent.trim() === '經緯線').querySelector('input').checked]"""

    def choose_base(name: str, grid: bool) -> None:
        page.evaluate(base, name)
        assert page.evaluate(lines) == [grid, grid], (name, "the grid is there without a basemap only, and its tick says so")

    page.evaluate(zoom, 13)
    page.evaluate("""() => { const real = CanvasRenderingContext2D.prototype.fillText; window.__written = [];
      window.__unwatch = () => { CanvasRenderingContext2D.prototype.fillText = real; };
      CanvasRenderingContext2D.prototype.fillText = function (text, ...at) { __written.push(text); return real.call(this, text, ...at); }; }""")

    def save() -> tuple:
        page.evaluate("__written.length = 0")
        with page.expect_download() as download:
            page.locator("#mapSave").click()
        assert re.fullmatch(r".+_AIS_與航跡_20300101-160100\.png", download.value.suggested_filename), download.value.suggested_filename
        said = page.locator("#mapSaved").inner_text()
        assert said.startswith("已下載 " + download.value.suggested_filename), said
        return Path(download.value.path()).read_bytes(), page.evaluate("__written"), said

    refused.append(2)
    choose_base("國土電子地圖（只涵蓋臺灣）", False)
    page.wait_for_function("() => { const t = [...document.querySelectorAll('#map .leaflet-tile')]; return t.length > 1 && t.every(x => x.complete); }")
    refused.clear()
    written, said = save()[1:]
    assert all("部分底圖未載入" in words for words in (said, "".join(written))) and "國土測繪中心" in "".join(written), (said, written)
    choose_base("不載入底圖（不連網）", True)
    choose_base("國土正射影像（只涵蓋臺灣）", False)
    page.wait_for_function("() => { const t = [...document.querySelectorAll('#map .leaflet-tile')]; return t.length > 0 && t.every(x => x.classList.contains('leaflet-tile-loaded')); }")
    there = page.evaluate(ON_MAP_JS)
    assert all(there.values()), there
    refused.append(1)
    bare, written, said = save()
    assert "底圖未載入" in said and "國土測繪中心" not in "".join(written), (said, written)
    refused.clear()
    picture, written, said = save()
    assert "底圖" not in said and "國土測繪中心" in "".join(written), (said, written)
    for words in ("本船", f"對方船 {name} · VDR AIS", "AIS 目標（最後報位）", "航標與岸台", name):
        assert words in written, (words, written)
    assert "2030-01-0116:01:00(UTC+8)" in "".join(written).replace(" ", "") and any(re.fullmatch(r"[\d.]+ NM", words) for words in written), written
    shown, without = (page.evaluate(SAVED_MAP_JS, base64.b64encode(data).decode()) for data in (picture, bare))
    size = page.evaluate("() => { const s = __vdrReview.map.getSize(); return [s.x, s.y]; }")
    for drawn in (shown, without):
        assert [drawn["width"], drawn["to"] - drawn["from"]] == [2 * size[0], 2 * size[1]] and 48 <= drawn["from"] < drawn["to"] < drawn["height"] - 60, (drawn["width"], drawn["from"], drawn["to"], drawn["height"], size)
        for ink in ("#007c80", "#c25e00", "#334155", "#86198f"):  # own ship, the other, the targets, the buoy
            assert drawn["colours"].get(ink, 0) > 20, (ink, drawn["colours"].get(ink))
    area = 4 * size[0] * size[1]
    assert shown["colours"].get("#0a78c8", 0) > area / 2 and "#dfeef3" not in shown["colours"], shown["colours"].get("#0a78c8")
    assert without["colours"].get("#dfeef3", 0) > area / 2 and "#0a78c8" not in without["colours"], without["colours"].get("#dfeef3")
    page.locator("#nightMode").click()
    assert save()[0] == picture, "the colours of the day at night too"
    page.locator("#nightMode").click()
    # Close in, the other ship is off the map: the legend does not name it. The reading of the ruler is saved with its line, the hint without one is not.
    page.evaluate(zoom, 18)
    box = page.locator("#map").bounding_box()
    spot = box["x"] + 0.4 * box["width"], box["y"] + 0.75 * box["height"]  # clear of the button that shows where the other ship is
    page.locator("#mapMeasure").click()
    page.mouse.move(*spot)
    hint = page.locator(".measure-label").inner_text()
    written = save()[1]
    assert "本船" in written and not any(name in words for words in written) and hint not in written, (hint, written)
    page.mouse.click(*spot)
    page.mouse.click(spot[0] + 60, spot[1])
    reading = page.locator(".measure-label").inner_text().split("\n")
    written = save()[1]
    assert len(reading) == 2 and all(line in written for line in reading), (reading, written)
    page.locator("#mapMeasure").click()
    page.evaluate(zoom, 13)  # close in there is no line in view
    # Without the page nobody sees that the other ships are switched off: the picture says it.
    assert not any("AIS 目標已隱藏" in words for words in written), written
    page.evaluate(TOGGLE_JS, "AIS 目標")
    written = save()[1]
    assert any("AIS 目標已隱藏" in words for words in written) and "AIS 目標（最後報位）" not in written, written
    page.evaluate(TOGGLE_JS, "AIS 目標")
    # From the own ship to the other: the reading does not cover the name.
    page.locator("#mapMeasure").click()
    for pin in (".ownship-pin", ".other-pin"):
        at = page.locator(pin).bounding_box()
        page.mouse.click(at["x"] + at["width"] / 2, at["y"] + at["height"] / 2)
    reading, label = (page.locator(".leaflet-tooltip" + q).bounding_box() for q in (".measure-label", ".other-label"))
    assert page.locator(".measure-label").inner_text() != "點起點" and (reading["x"] >= label["x"] + label["width"] or reading["x"] + reading["width"] <= label["x"]
        or reading["y"] >= label["y"] + label["height"] or reading["y"] + reading["height"] <= label["y"]), (reading, label)
    page.locator("#mapMeasure").click()
    choose_base("不載入底圖（不連網）", True)
    page.evaluate("__unwatch()")
    page.evaluate(zoom, 15)
    page.locator("#other").evaluate(choose, before)
    page.unroute("https://wmts.nlsc.gov.tw/**")
    return {"size": [shown["width"], shown["height"]], "on_map": there, "legend": shown["from"]}


VECTORS_JS = """() => { const m = __vdrReview.map, out = {own: [], other: [], targets: []}, kind = {'#10242f': 'own', '#e07b00': 'other', '#33434c': 'targets'};
  m.eachLayer(l => { const at = l.options.interactive === false && kind[l.options.color] && l.getLatLngs?.(); if (at?.length === 2 && at[0].lat != null) out[kind[l.options.color]].push(m.distance(...at) / 1852); });
  return out; }"""


def check_vectors(page) -> dict:
    """#178: a line from each ship to where it will be in so many minutes; chosen in the layers panel and remembered."""
    def choose(minutes: int) -> dict:
        page.locator("#map .leaflet-control-layers-toggle").click()
        page.locator(f"input[name=vector][value='{minutes}']").check()
        assert page.locator("input[name=vector]").first.is_visible(), "the panel stays open for the next choice"
        page.locator("#map .leaflet-control-layers-toggle").click()
        page.locator("#edcompose").hover()
        return page.evaluate(VECTORS_JS)
    sog = float(re.search(r"SOG\s*([\d.]+)", page.locator("#shipNow").inner_text()).group(1))
    first, long = page.evaluate(VECTORS_JS), choose(12)
    assert len(first["own"]) == 1 and abs(first["own"][0] - sog * 3 / 60) < 0.005 + sog * 0.01, (sog, first)
    assert abs(long["own"][0] - first["own"][0] * 4) < 0.01 and len(first["targets"]) and len(long["targets"]) == len(first["targets"]), (first, long)
    assert page.evaluate("localStorage.getItem('vdrreview:vector')") == "12"
    page.evaluate(TOGGLE_JS, "AIS 目標")
    assert page.evaluate(VECTORS_JS)["targets"] == [], "switched off with their layer"
    page.evaluate(TOGGLE_JS, "AIS 目標")
    assert choose(0) == {"own": [], "other": [], "targets": []}
    assert choose(3) == first
    return {"own_nm": first["own"][0], "targets": len(first["targets"])}


def check_shore_time(page, streams: str) -> str:
    """The base station broadcasts its UTC; Data streams lists VDR time minus that time, and the calibration panel names it."""
    station = f"{SAMPLE.BASE_STATION[0]:09d}"
    row = page.locator("#streamList table.streams tr", has_text=station)
    assert row.count() == 1 and "岸台時間" in streams, streams[:1200]
    cells = row.locator("td").all_inner_texts()
    assert cells[0] == station and cells[1] == "+0.70秒" and int(cells[3]) >= 6 and cells[4] == "直接取得 UTC", cells
    panel = page.locator("#tcgps div").all_text_contents()
    assert len(panel) == 2 and panel[0].startswith("岸台參考：") and station in panel[0] and "+0.70秒" in panel[0] and panel[1].startswith("GPS 參考："), panel
    return cells[1]


def check_stations(page) -> dict:
    """The buoy and the base station are drawn apart from the vessels, name themselves on hover and have their own layer."""
    buoy, station = str(SAMPLE.BUOY[0]), f"{SAMPLE.BASE_STATION[0]:09d}"
    drawn = page.evaluate("() => Object.fromEntries([...document.querySelectorAll('.ais-station')].map(e => [e.dataset.mmsi, e.getAttribute('aria-label')]))")
    assert set(drawn) == {buoy, station} and SAMPLE.BUOY[1] in drawn[buoy] and "岸台" in drawn[station], drawn
    assert not page.locator(f"#other option[value='{buoy}'], #other option[value='{station}']").count()
    page.evaluate("m => { __vdrReview.map.eachLayer(l => { if (l.getElement?.()?.dataset?.mmsi === m) l.openTooltip(); }); }", buoy)
    tip = page.locator(".leaflet-tooltip-pane .leaflet-tooltip", has_text=buoy).inner_text()
    assert SAMPLE.BUOY[1] in tip and "特殊標（浮標）" in tip and "偏離位置" not in tip, tip
    page.evaluate("m => { __vdrReview.map.eachLayer(l => { if (l.getElement?.()?.dataset?.mmsi === m) l.closeTooltip(); }); }", buoy)
    page.evaluate(TOGGLE_JS, "航標與岸台")
    page.wait_for_function("() => !document.querySelector('.ais-station')")
    page.evaluate(TOGGLE_JS, "航標與岸台")
    page.wait_for_function("() => document.querySelectorAll('.ais-station').length === 2")
    return drawn


MARK_X_JS = """t => { const c = document.querySelector('#seekmap'), r = c.getBoundingClientRect(), d = __vdrReview.player.duration;
  return {x: r.left + 8 + t / d * (r.width - 16), y: r.top + r.height / 2}; }"""
# The most opaque pixel within 3 px of a mark, across the rows where both shapes are wide (CSS y 7-9).
MARK_COLOUR_JS = """t => { const c = document.querySelector('#seekmap'), r = c.getBoundingClientRect(), k = c.width / r.width;
  const x = Math.round((8 + t / __vdrReview.player.duration * (r.width - 16)) * k), d = Math.ceil(3 * k);
  const px = c.getContext('2d').getImageData(x - d, Math.round(7 * k), 2 * d + 1, Math.round(2 * k) + 1).data;
  let best = [0, 0, 0, 0]; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > best[3]) best = [px[i], px[i + 1], px[i + 2], px[i + 3]];
  return best.slice(0, 3); }"""


def check_event_marks(page, t0: int) -> dict:
    """Event marks on the overview bar name their event on hover; alarms and telegraph/steering changes differ in
    colour and shape; a click on a mark goes to the event itself and records a line being typed first (#74, #166)."""
    alarm_s, order_s = 34.7, 46.55  # the sample's CPA alarm and the telegraph answering half ahead (sample_export.py)
    where = page.evaluate(MARK_X_JS, alarm_s)
    page.mouse.move(where["x"], where["y"])
    title = page.locator("#seekmap").get_attribute("title")
    assert "16:00:34" in title and "SYNTHETIC CPA TCPA ALARM" in title and "點選" not in title, title
    where = page.evaluate(MARK_X_JS, 20.5)  # the middle of a second: a pixel is a tenth of one, and the tip cuts the rest off
    page.mouse.move(where["x"], where["y"])
    quiet = page.locator("#seekmap").get_attribute("title")
    assert quiet.startswith("16:00:20") and "點選跳到該時間" in quiet and "ALARM" not in quiet, quiet
    red, purple = page.evaluate(MARK_COLOUR_JS, alarm_s), page.evaluate(MARK_COLOUR_JS, order_s)
    assert red[0] > 150 and red[1] < 90 and red[2] < 90, red          # alarm: red diamond
    assert purple[2] > 150 and purple[0] < 150, purple               # telegraph: purple triangle
    legend = page.locator("#seekLegend .legend-pop").text_content()  # a closed popover: its text, not what is shown
    assert "警報等事件" in legend and "俥鐘・操舵" in legend, legend
    # From the typing box: the line being typed is recorded, then the playhead moves to the next event.
    seek(page, t0 + 30_000)
    page.locator("#edcompose").click()
    page.keyboard.type("SYNTHETIC LINE BEFORE THE ALARM")
    click = lambda s: page.mouse.click(*page.evaluate("p => [p.x, p.y]", page.evaluate(MARK_X_JS, s)))
    click(alarm_s)
    page.wait_for_function("t => Math.abs(__vdrReview.player.currentTime - t) < 0.05", arg=alarm_s)
    page.wait_for_function("() => document.querySelector('#edcompose').value === ''")
    lines = page.eval_on_selector_all("#edlist .tx", "t => t.map(x => x.value)")
    assert "SYNTHETIC LINE BEFORE THE ALARM" in lines, lines
    stops = []
    for target in (order_s, 20.0, alarm_s):  # a mark, a quiet moment, and back to the first mark
        click(target)
        page.wait_for_timeout(250)
        stops.append(round(page.evaluate("__vdrReview.player.currentTime"), 2))
    assert abs(stops[0] - order_s) < 0.05 and abs(stops[1] - 20) < 0.5 and abs(stops[2] - alarm_s) < 0.05, stops
    # The list of events goes there as well.
    seek(page, t0 + 30_000)
    was_open = page.evaluate("() => { const d = document.querySelector('#eventDetails'), was = d.open; d.open = true; return was; }")
    page.locator("#eventList tr[data-i]").filter(has_text="16:00:34").first.locator("[data-t]").click()
    page.wait_for_function("t => Math.abs(__vdrReview.player.currentTime - t) < 0.5", arg=alarm_s)
    page.evaluate("open => { document.querySelector('#eventDetails').open = open; }", was_open)
    return {"alarm_title": title.split("\n")[0], "stops": stops}


def check_first_screens(page) -> list[dict]:
    """Before a source's first screen, its panel says when that screen arrives and goes there on request (#75)."""
    page.wait_for_function("() => document.querySelectorAll('#radarGrid .radar-state [data-jump]').length === 2")
    w0 = page.evaluate("__vdrReview.W0")
    states = page.eval_on_selector_all("#radarGrid figure", """f => f.map(x => ({member: x.dataset.member,
      text: x.querySelector('.radar-state').innerText, at: +x.querySelector('[data-jump]').dataset.jump}))""")
    for s in states:
        assert "第一張在" in s["text"] and "秒後" in s["text"] and "跳到那裡" in s["text"] and s["at"] > w0 + 2000, s
    # #238: the notice stands in the middle of the place for the picture, not beside the name.
    middles = page.eval_on_selector_all("#radarGrid figure", """f => f.map(x => { const a = x.getBoundingClientRect(), b = x.querySelector('.radar-state').getBoundingClientRect();
      return Math.abs(a.left + a.right - b.left - b.right) / 2; })""")
    assert all(m <= 2 for m in middles), middles
    first = min(states, key=lambda s: s["at"])
    page.locator(f"#radarGrid figure[data-member='{first['member']}'] [data-jump]").click()
    page.wait_for_function("t => Math.abs(__vdrReview.player.currentTime - t) < 0.01", arg=(first["at"] - w0) / 1000)
    page.wait_for_function("""m => { const f = document.querySelector(`#radarGrid figure[data-member='${m}']`), i = f.querySelector('img');
      return !i.hidden && i.naturalWidth > 0 && !f.querySelector('[data-jump]'); }""", arg=first["member"], timeout=60000)
    assert page.evaluate("document.activeElement?.classList.contains('radar-state')"), "the focus stays on the screen panel"
    return [{"member": s["member"], "first_s": round((s["at"] - w0) / 1000, 3)} for s in states]


def first_visit(browser, html: Path) -> dict:
    """A first visit starts in this computer's time zone, says what the tool is, and offers the sample (#76)."""
    result = {"ok": False}
    for zone, expected, sign in (("Asia/Taipei", "8", "+"), ("America/St_Johns", "-3.5", ""), ("UTC", "0", "+")):
        context = browser.new_context(timezone_id=zone, locale="zh-TW", viewport={"width": 1366, "height": 768})
        page = context.new_page()
        requests = []
        page.on("request", lambda req: requests.append(req.url) if not req.url.startswith("file:") else None)
        try:
            page.goto(html.resolve().as_uri())
            page.wait_for_function("() => document.querySelector('#tzSign') !== null")
            got = [page.locator("#tz").input_value(), page.locator("#tzSign").text_content()]
            assert got == [expected, sign], (zone, got)
            result[zone] = got
            if zone == "Asia/Taipei":
                assert "資料只在這台電腦處理" in page.locator(".start-tagline").inner_text()
                link = page.locator("#sampleLink")
                assert link.get_attribute("href").startswith("https://github.com/newqqo/vdr-review/releases/")
                assert "需連網" in link.inner_text() and link.get_attribute("rel") == "noopener noreferrer"
                # Typing a negative zone drops the "+".
                page.locator("#tz").evaluate("n => { n.closest('details').open = true; }")
                page.locator("#tz").fill("-5")
                assert page.locator("#tzSign").text_content() == ""
            assert not requests, requests  # nothing is fetched until the sample link is pressed
        finally:
            context.close()
    result["ok"] = True
    return result


def manual_opens_offline(browser, html: Path) -> dict:
    """"Manual" opens the page built into the tool: no request, the interface's language, one tab, working links (#133)."""
    context, page, evidence = open_page(browser, html, True)
    requests = []
    context.on("request", lambda req: requests.append(req.url) if not req.url.startswith(("file:", "blob:")) else None)
    try:
        page.locator("#uiLanguage").select_option("zh-TW")
        with page.expect_popup() as opened:
            page.locator("#openManual").click()
        manual = opened.value
        assert manual.locator("h1").inner_text() == "操作手冊"
        manual.get_by_role("link", name="一頁速查", exact=True).click()
        assert not manual.locator("nav").is_visible() and not manual.locator(".reference").is_visible()
        manual.locator(".start a", has_text="已有 SRT 字幕").click()
        assert manual.locator("h3:target").inner_text() == "確認匯入的句子"
        manual.locator("nav a", has_text="校時").first.click()
        assert manual.locator("h2:target").inner_text() == "校時"
        chapters = manual.locator("main h2").count()
        manual.set_viewport_size({"width": 390, "height": 844})
        for locale, lang, title, quick, full, contents, correction in (
            ("en", "en", "User manual", "Quick guide", "Full manual", "Contents", "Time correction"),
            ("ja", "ja", "操作マニュアル", "クイックガイド", "操作マニュアル", "目次", "録音時刻の補正"),
            ("zh-CN", "zh-Hans", "操作手册", "一页速查", "完整手册", "目录", "校时"),
            ("zh-TW", "zh-Hant", "操作手冊", "一頁速查", "完整手冊", "目錄", "校時"),
        ):
            page.locator("#uiLanguage").select_option(locale)
            assert page.locator("#openManual").get_attribute("title") == title
            page.locator("#openManual").click()
            manual.locator(f'html[lang="{lang}"] h1', has_text=title).wait_for()
            assert manual.locator("h1").inner_text() == title
            assert manual.locator("main h2").count() == chapters >= 14, chapters
            assert not manual.locator("nav").is_visible()
            manual.get_by_role("link", name=quick, exact=True).click()
            assert manual.locator(".start ol li").count() == 3 and not manual.locator(".reference").is_visible()
            # Chromium writes one /Type /Page dictionary per printed page, plus a /Pages tree.
            paper = manual.pdf(format="A4", margin=dict.fromkeys(("top", "bottom", "left", "right"), "15mm"))
            assert len(re.findall(rb"/Type\s*/Page\b", paper)) == 1, f"{locale}: quick guide must fit on one A4 page"
            # Both ways of opening another window must be discoverable from the one-page guide.
            second = page.locator("#layoutSecond").text_content()
            monitors = manual.locator(".start li", has_text=second)
            assert page.locator("#layoutMenu > summary").text_content().strip() in monitors.inner_text()
            quick_text = manual.locator(".start").inner_text()
            radar_labels = page.locator("#radarWindow span").all_text_contents()
            assert radar_labels and all(label in quick_text for label in radar_labels)
            monitors.get_by_role("link").click()
            assert manual.locator("h3:target").inner_text() == second
            manual.get_by_role("link", name=quick, exact=True).click()
            manual.get_by_role("link", name=full, exact=True).click()
            assert manual.locator(".reference").is_visible()
            manual.get_by_role("link", name=contents, exact=True).click()
            manual.get_by_role("link", name=correction, exact=True).first.click()
            assert manual.locator("h2:target").inner_text() == correction and not manual.locator("nav").is_visible()
            assert len(context.pages) == 2, "each click reuses the tab"
        assert not requests and not evidence["page_errors"] and not evidence["console_errors"], (requests, evidence)
    finally:
        context.close()
    return {"ok": True, "chapters": chapters}


def check_plot_readout(page, t0: int) -> dict:
    """The speed and heading plot: hull distance on its own scale, and the values at a second on hover (#77)."""
    alpha = next(v for v, t in page.eval_on_selector_all("#other option", "o => o.map(x => [x.value, x.textContent])")
                 if "SYNTHETIC ALPHA" in t)
    # The picker may be in a closed panel here; choose as the map click does, by value and a change event.
    page.eval_on_selector("#other", "(s, v) => { s.value = v; s.dispatchEvent(new Event('change', {bubbles: true})); }", alpha)
    # The hull distance needs the own ship's size, which a person types in (the sample sends none): synthetic values.
    page.evaluate("""() => { for (const [k, v] of [['A', 120], ['B', 30], ['C', 12], ['D', 12]]) {
      const f = document.getElementById('o' + k); f.value = String(v); f.dispatchEvent(new Event('change', {bubbles: true})); }
      document.getElementById('recalc').click(); }""")
    seek(page, t0 + 20_000)
    panel = page.locator("#dist").text_content()
    assert "約" in panel, panel
    page.locator("#navigationDetails").evaluate("n => { n.open = true; }")
    assert not page.locator("#plotRange").is_visible(), "two minutes are shown whole"
    box = page.locator("#cv").bounding_box()
    duration = page.evaluate("__vdrReview.player.duration")
    # About 20 s in: Lp = 50 px, and Rp is 40 or 84 px from the right edge.
    x = box["x"] + 50 + 20 / duration * (box["width"] - 112)
    page.mouse.move(x, box["y"] + 60)  # near the top: with the conning curves the canvas is taller than its panel
    page.wait_for_function("() => !document.querySelector('#cvRead').hidden")
    read = page.locator("#cvRead").text_content()
    # The right margin depends on whether a distance scale is drawn, so read the second back from the readout and
    # check the values against the sample's own ship at that second.
    second = float(read.split()[0].split(":")[2])
    state = SAMPLE.own_state(second)
    assert 15 <= second <= 25 and f"SOG {state['sog']:.1f} kn" in read and f"HDG {state['heading']:.1f}°" in read, read
    assert "船體距離 約" in read and " m" in read, (panel, read)
    # The conning curves under the plot (#97) read the same second, one line per instrument.
    lines = read.split("\n")
    assert lines[1] == f"舵角　實際 {state['rudder']:.1f}°　舵令（操舵系統） {state['rudder']:.1f}°", read
    assert "回應 全速前進" in lines[2] and lines[3] == f"軸轉速（rpm）　{state['rpm']:.1f} rpm" and lines[4].startswith("轉向率") and lines[5].startswith("水深（m）　換能器下 48"), read
    trend = page.evaluate("getComputedStyle(document.getElementById('cv')).getPropertyValue('--trend')")
    assert trend in ("340px", "378px"), trend  # five lanes, with or without a transcript
    # The legend names only what is drawn; the rest of the explanation is folded (#119).
    legend = page.locator("#plotLegend").inner_text()
    assert "SOG 對地航速" in legend and "兩船船體距離" in legend and not page.locator("#trendHint").is_visible(), legend
    # The distance has its own red scale at the right of the plot.
    red = page.evaluate("""() => { const c = document.querySelector('#cv'), g = c.getContext('2d'), w = c.width, h = c.height;
      const d = g.getImageData(Math.round(w * 0.88), 0, w - Math.round(w * 0.88), h).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 60 && d[i + 2] < 80 && d[i + 3] > 150) n++; return n; }""")
    assert red > 20, red
    line = page.locator("#cvHover").bounding_box()
    assert abs(line["x"] - x) <= 2 and line["height"] > 100, (line, x)
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] - 40)
    page.wait_for_function("() => document.querySelector('#cvRead').hidden && document.querySelector('#cvHover').hidden")
    page.locator("#navigationDetails").evaluate("n => { n.open = false; }")
    return {"readout": read, "panel": panel, "red_scale_pixels": red}


AREAS_JS = """() => { const w = document.getElementById('workbench').getBoundingClientRect();
  return Object.fromEntries([...document.querySelectorAll('#workbench > :is(section,aside,details,div):not(#areaTools,.tabbed)')].filter(e => e.checkVisibility())
    .map(e => { const r = e.getBoundingClientRect(); return [e.id, [r.left - w.left, r.top - w.top, r.width, r.height].map(Math.round)]; })); }"""


def check_layouts(page) -> dict:
    """#184: "Conning" and "Overview" show their panels side by side, none over another, on a laptop and a large screen."""
    before, found = page.viewport_size, {}

    def choose(name):
        page.locator("#layoutMenu > summary").click()
        page.locator(f"#layoutNames [data-layout={name}]").click()
        boxes = page.evaluate(AREAS_JS)
        # With no tab open the tools are one row of tabs.
        row = not page.locator("#toolDock [aria-expanded=true]").count()
        for i, (panel, (x, y, w, h)) in enumerate(boxes.items()):
            assert x >= 0 and y >= 0 and w >= 200 and h >= (40 if row and panel == "toolDock" else 119), (name, boxes)
            for X, Y, W, H in list(boxes.values())[i + 1:]:
                assert x + w <= X + 1 or X + W <= x + 1 or y + h <= Y + 1 or Y + H <= y + 1, (name, boxes)
        return boxes

    try:
        for width, height in ((1366, 768), (1920, 1080)):
            page.set_viewport_size({"width": width, "height": height})
            choose("typing")
            # A tab that came with the layout before, or opened only for lack of room, is closed again (#185).
            assert not found or not page.locator("#toolDock [aria-expanded=true]").count()
            if page.locator("#toolDock [aria-expanded=true]").count():
                page.locator("#toolDock [aria-expanded=true]").click()
            conning = choose("conning")
            assert set(conning) == {"mapPanel", "conningDetails", "toolDock", "edpanel"}, conning
            assert page.locator("#toolDock [data-tab=navigation]").get_attribute("aria-expanded") == "true"
            assert page.evaluate("document.getElementById('movePrev').getBoundingClientRect().top===document.getElementById('moveNext').getBoundingClientRect().top")
            overview = choose("overview")
            assert set(overview) == {"mapPanel", "radarDetails", "conningDetails", "navigationDetails", "waveDetails", "toolDock", "edpanel"}, overview
            # The events there: some of the list shows without scrolling, and nothing is cut off at the side (#317).
            assert page.locator("#toolDock [data-tab=event]").get_attribute("aria-expanded") == "true"
            page.locator("#eventList .seqwrap").wait_for()
            listed = page.evaluate(LIST_ROOM_JS)
            assert listed[0] >= 45 and listed[1] <= 0, (width, height, listed)
            found[f"{width}x{height}"] = {"conning": conning, "overview": overview, "event list": listed}
        choose("typing")
        page.locator("#resetLayout").evaluate("b=>b.click()")   # only shown when something was changed
    finally:
        page.set_viewport_size(before)
    return found


LIST_ROOM_JS = """() => { const wrap = document.querySelector('#eventList .seqwrap'), a = wrap.getBoundingClientRect(), b = wrap.closest('.tool-scroll').getBoundingClientRect();
  return [Math.round(Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)), wrap.scrollWidth - wrap.clientWidth]; }"""


SECOND_JS = """() => Object.fromEntries([...document.querySelectorAll('.second > :not(.splitter)')]
  .map(e => { const r = e.getBoundingClientRect(); return [e.id, [r.left, r.top, r.right, r.bottom].map(Math.round)]; }))"""


def check_second_window(page, t0: int) -> dict:
    """#185: one button moves the map, the screens and conning to a real second window. They follow playback, keys and
    the language there, the map can be dragged, and closing the window brings them back where they were."""
    trouble = []
    seek(page, t0 + 60_000)
    # The ship-state strip keeps the greatest height it has needed until the language changes, which happens again below.
    for locale in ("en", "zh-TW"):
        page.locator("#uiLanguage").select_option(locale)
    page.locator("#edcompose").fill("typed before")
    before = page.evaluate(AREAS_JS)

    def press():
        page.locator("#layoutMenu > summary").click()
        page.locator("#layoutSecond").click()

    def back_in_place(now):
        return list(now) == list(before) and all(abs(a - b) <= 3 for k in now for a, b in zip(now[k], before[k]))

    with page.expect_popup() as opened:
        press()
    second = opened.value
    second.on("pageerror", lambda error: trouble.append(str(error)))
    second.wait_for_function("document.querySelectorAll('.second > :not(.splitter)').length === 3")
    second.set_viewport_size({"width": 1400, "height": 900})
    assert second.evaluate("document.compatMode") == "CSS1Compat"
    second.wait_for_function("Math.abs(document.getElementById('map').clientWidth - 684) < 4")
    page.wait_for_function("() => __vdrReview.map.getSize().x > 670")
    boxes = second.evaluate(SECOND_JS)
    assert list(boxes) == ["mapPanel", "radarDetails", "conningDetails"], boxes
    for i, (left, top, right, bottom) in enumerate(boxes.values()):
        assert left >= 0 and top >= 0 and right <= 1400 and bottom <= 900 and right - left > 600 and bottom - top > 400, boxes
        for other in list(boxes.values())[i + 1:]:
            assert right <= other[0] or bottom <= other[1] or other[2] <= left, boxes
    left = page.evaluate(AREAS_JS)
    assert set(left) == {"toolDock", "edpanel"}, left
    # The same playback position and values, and the keys, also from there.
    assert "15" in second.locator("#conningDetails").inner_text()
    at = page.evaluate("__vdrReview.player.currentTime")
    second.locator("#conningDetails > summary").press("Alt+ArrowLeft")
    page.wait_for_function("at => Math.abs(__vdrReview.player.currentTime - (at - 3)) < 0.1", arg=at)
    # On top the time, its date, whether the clock was corrected, and the channel, as in the main window (#317).
    told = "() => [...document.querySelector('.second-clock').children].map(e => e.textContent)"
    shown = "() => ['clock', 'clockDate', 'tcbtn'].map(id => document.getElementById(id).textContent).concat(document.getElementById('ch').selectedOptions[0].textContent)"
    page.wait_for_function("() => document.getElementById('clock').textContent.startsWith('16:00:57')")
    second.wait_for_function("() => document.querySelector('.second-clock .clock').textContent.startsWith('16:00:57')")
    assert second.evaluate(told) == page.evaluate(shown) and all(page.evaluate(shown)), (second.evaluate(told), page.evaluate(shown))
    # The map follows the mouse.
    second.locator("#follow").uncheck()
    spot, here = second.locator("#map").bounding_box(), "() => { const p = __vdrReview.map.latLngToContainerPoint(window.dragFrom); return [p.x, p.y]; }"
    page.evaluate("() => { window.dragFrom = __vdrReview.map.getCenter(); }")
    start, (x, y) = page.evaluate(here), (spot["x"] + spot["width"] / 2, spot["y"] + spot["height"] * 0.75)
    second.mouse.move(x, y)
    second.mouse.down()
    second.mouse.move(x + 40, y + 20, steps=4)
    second.mouse.move(x + 80, y + 40, steps=4)
    second.wait_for_timeout(200)                               # no throw at the end
    second.mouse.up()
    page.wait_for_function("([x, y]) => { const p = __vdrReview.map.latLngToContainerPoint(window.dragFrom); return Math.abs(p.x - x - 80) < 4 && Math.abs(p.y - y - 40) < 4; }", arg=start)
    second.locator("#follow").check()
    # The dividers there: a drag, even sizes again, and the lock (#192).
    split = second.locator(".second > .splitter[aria-orientation=vertical]")
    bar = split.bounding_box()
    second.mouse.move(bar["x"] + 5, bar["y"] + 100)
    second.mouse.down()
    second.mouse.move(bar["x"] - 195, bar["y"] + 120, steps=5)
    second.mouse.up()
    dragged = second.evaluate(SECOND_JS)
    assert abs(dragged["mapPanel"][2] - boxes["mapPanel"][2] + 200) <= 2 and dragged["conningDetails"] == boxes["conningDetails"], (boxes, dragged)
    split.press("ArrowLeft")
    assert 8 <= dragged["mapPanel"][2] - second.evaluate(SECOND_JS)["mapPanel"][2] <= 40
    split.dblclick()
    assert second.evaluate(SECOND_JS) == boxes
    page.locator("#layoutMenu > summary").click()
    page.locator("#layoutLock").click()
    assert split.get_attribute("aria-disabled") == "true"
    page.locator("#layoutMenu > summary").click()
    page.locator("#layoutLock").click()
    assert split.get_attribute("aria-disabled") is None
    # An enlarged picture opens in the window it was pressed in.
    second.locator("#radarDetails img:visible").first.click()
    second.locator("#radarDialog").wait_for()
    second.keyboard.press("Escape")
    assert second.locator("#radarDialog:not([open])").count() == 1 and page.locator("#radarDialog").count() == 0
    for locale, title in (("en", "Conning"), ("zh-TW", "操船")):
        page.locator("#uiLanguage").select_option(locale)
        assert second.locator("#conningDetails > summary [data-i18n]").first.inner_text() == title
        assert second.evaluate("document.documentElement.lang") == page.evaluate("document.documentElement.lang")
        assert second.evaluate(told) == page.evaluate(shown), (locale, second.evaluate(told))
    # Ctrl+Z in a text field there is about that field; it used to undo the transcript (#325).
    second.evaluate("() => document.getElementById('conningDetails').append(Object.assign(document.createElement('textarea'), { id: 'trial' }))")
    second.locator("#trial").press_sequentially("note")
    second.locator("#trial").press("Control+z")
    assert page.locator("#edcompose").input_value() == "typed before"
    second.evaluate("() => document.getElementById('trial').remove()")
    # One panel back by its own button, the others with the window.
    second.locator("#conningDetails .second-back").click()
    assert page.locator("#workbench > #conningDetails").count() == 1 and set(second.evaluate(SECOND_JS)) == {"mapPanel", "radarDetails"}
    with second.expect_event("close"):
        page.evaluate("() => { document.getElementById('edcompose').focus(); }")
        second.evaluate("() => { setTimeout(() => window.close(), 0); }")
    page.wait_for_function("document.querySelectorAll('#workbench > :is(#mapPanel,#radarDetails)').length === 2")
    # Before the seek: a jump away writes the text down as a line.
    typed = page.evaluate("[document.activeElement.id, document.getElementById('edcompose').value]")
    assert typed == ["edcompose", "typed before"], typed
    page.locator("#edcompose").fill("")
    seek(page, t0 + 60_000)
    after = page.evaluate(AREAS_JS)
    assert back_in_place(after), (before, after)
    assert page.locator("#layoutSecond").get_attribute("aria-pressed") == "false" and page.locator(".second-back").count() == 0
    # It opens again with what was there last, and the same button closes it.
    with page.expect_popup() as opened:
        press()
    again = opened.value
    again.wait_for_function("document.querySelectorAll('.second > :not(.splitter)').length === 2")
    # The channel on top follows the main window. Not while a line is being typed: another channel writes it down.
    heard = page.locator("#ch").input_value()
    for channel in ("V1" if heard != "V1" else "M1", heard):
        page.locator("#ch").select_option(channel)
        again.wait_for_function("name => document.querySelector('.second-clock').lastElementChild.textContent === name", arg=page.evaluate(shown)[3])
    # Channels heard together are all named there, and with two or three of them the buttons of the typing box stay in place (#322).
    places = "() => ['edcRepeat', 'edcSpeaker', 'edcReadback', 'edcomposeAdd'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.top].map(Math.round); })"
    alone, name = page.evaluate(places), page.evaluate(shown)[3]
    extra = page.locator("#soundChannels .sound-row:not(.main)")
    for i in range(extra.count()):
        extra.nth(i).locator("input").evaluate("e => e.click()")
        also = [extra.nth(k).get_attribute("data-ch") for k in range(i + 1)]
        again.wait_for_function("name => document.querySelector('.second-clock').lastElementChild.textContent === name", arg=name + "".join("＋" + ch for ch in also))
        assert page.evaluate(places) == alone, (also, page.evaluate(places), alone)
    for i in range(extra.count()):
        extra.nth(i).locator("input").evaluate("e => e.click()")
    again.wait_for_function("name => document.querySelector('.second-clock').lastElementChild.textContent === name", arg=name)
    # Every panel but the transcript works there, the waveforms sent by the menu of their area: they stopped at their
    # last picture, and playback with them.
    again.on("pageerror", lambda error: trouble.append(str(error)))
    if not page.locator("#waveDetails").evaluate("e => e.open"):
        page.locator("#toolDock [data-tab=wave]").click()
    page.locator(".area-menu[data-area=tools] > summary").click()
    page.locator(".area-menu[open] button[data-i18n='layout.toSecond']").click()
    again.locator("#waveDetails .second-back").wait_for()
    page.evaluate("""() => { for (const [id, name] of Object.entries({ event: 'eventDetails', conning: 'conningDetails', targets: 'targetDetails', navigation: 'navigationDetails',
      digital: 'digitalDetails', raw: 'rawDetails', stream: 'streamDetails' })) VDRSecond.send(id, document.getElementById(name)); }""")
    again.wait_for_function("document.querySelectorAll('.second > :not(.splitter)').length === 10")
    cursor = "at => { const all = [...document.querySelectorAll('.wave-canvas')]; return all.length > 1 && all.every(c => Math.abs(c.dataset.cursor - at) < 0.1); }"
    seek(page, t0 + 40_000)
    again.wait_for_function(cursor, arg=40)
    page.locator("#playbtn").click()
    page.wait_for_function("__vdrReview.player.currentTime > 40.5")
    page.locator("#playbtn").click()
    again.wait_for_function(cursor, arg=page.evaluate("__vdrReview.player.currentTime"))
    assert page.locator("#playstatus").get_attribute("data-i18n") != "playback.fault"
    # The curves go on there while the main window lies under another program, which the browser calls hidden.
    page.evaluate("() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })")
    earlier = again.evaluate("() => document.getElementById('cv').toDataURL()")
    seek(page, t0 + 80_000)
    again.wait_for_function("earlier => document.getElementById('cv').toDataURL() !== earlier", arg=earlier)
    page.evaluate("() => { delete document.hidden; }")
    with again.expect_event("close"):
        press()
    assert back_in_place(page.evaluate(AREAS_JS))
    # A window the browser does not allow leaves everything in place and says what to do.
    page.evaluate("() => { window.realOpen = window.open; window.open = () => null; }")
    press()
    assert page.locator("[data-i18n='layout.popupBlocked']").is_visible() and back_in_place(page.evaluate(AREAS_JS))
    page.evaluate("() => { window.open = window.realOpen; }")
    page.locator("#resetLayout").evaluate("b=>b.click()")   # only shown when something was changed
    assert not trouble, trouble
    return {"second": boxes, "main": left}


def check_radar_window(page):
    """#574: the radar panel moves on its own, even when enlarged or too narrow for area menus."""
    before, button = page.viewport_size, page.locator("#radarWindow")
    try:
        for width in (1366, 1024, 901, 810):
            page.set_viewport_size({"width": width, "height": 768})
            for locale in ("en", "ja", "zh-CN", "zh-TW"):
                page.locator("#uiLanguage").select_option(locale)
                assert button.is_visible() and button.inner_text().strip(), (width, locale)
                if width in (901, 1024):
                    heading = page.locator("#radarDetails > summary > [data-i18n]:visible")
                    assert "ECDIS" in heading.inner_text() and heading.evaluate("h => h.scrollWidth <= h.clientWidth + 1 && h.clientHeight <= h.parentElement.clientHeight"), (width, locale)
                assert button.get_attribute("aria-label") == button.get_attribute("title") == page.evaluate("VDRI18n.t('layout.radarWindowHint')")
                assert button.evaluate("""b => {
                  const box = s => document.querySelector(s).getBoundingClientRect(), r = b.getBoundingClientRect();
                  const side = box('.area-full[data-area=radar]');
                  return box('#radarCount').right < r.left && r.right < (side.width ? side.left : box('#radarDetails').right)
                    && b.scrollWidth <= b.clientWidth + 1 && parseFloat(getComputedStyle(b).fontSize) >= 12;
                }"""), (width, locale)
        with page.expect_popup() as opened:
            button.click()
        second = opened.value
        assert list(second.evaluate(SECOND_JS)) == ["radarDetails"] and second.locator("#radarWindow").is_hidden()
        assert page.locator("#edpanel").is_visible() and page.locator("#mapPanel").is_visible()
        with second.expect_event("close"):
            # The last panel closes its own window before a click acknowledgement can arrive.
            second.locator(".second-back").evaluate("b => setTimeout(() => b.click(), 0)")
        page.set_viewport_size({"width": 1366, "height": 768})
        enlarge = page.locator(".area-full[data-area=radar]")
        enlarge.click()
        assert enlarge.get_attribute("aria-pressed") == "true"
        page.locator("#radarDetails > summary").focus()
        page.keyboard.press("Tab")
        assert button.evaluate("b => document.activeElement === b")
        with page.expect_popup() as opened:
            page.keyboard.press("Enter")
        second = opened.value
        assert list(second.evaluate(SECOND_JS)) == ["radarDetails"]
        second.close()
        button.wait_for()
        assert enlarge.get_attribute("aria-pressed") == "true"
        enlarge.click()
        page.evaluate("() => { window.realOpen = window.open; window.open = () => null; }")
        try:
            button.click()
            assert page.locator("[data-i18n='layout.popupBlocked']").is_visible() and button.is_visible()
        finally:
            page.evaluate("() => { window.open = window.realOpen; }")
        page.locator("#layoutMenu > summary").click()
        page.locator("[data-layout=conning]").click()
        page.locator("#toolDock [data-tab=radar]").click()
        assert page.locator(".radar-top #radarWindow").is_visible()
        with page.expect_popup() as opened:
            button.click()
        second = opened.value
        assert list(second.evaluate(SECOND_JS)) == ["radarDetails"]
        second.close()
        page.locator("#layoutMenu > summary").click()
        page.locator("[data-layout=typing]").click()
        page.locator("#resetLayout").click()
        assert button.is_visible() and not page.locator(".radar-top #radarWindow").count()
    finally:
        page.set_viewport_size(before)


def check_coverage(page) -> list:
    """#180: one row per source in "Data check", in every language; a click on a row goes to that time."""
    press_tab(page, "stream")
    rows = page.locator("#coverage .cov-row:not(.cov-axis)")
    rows.first.wait_for()
    names = rows.evaluate_all("rs=>rs.map(r=>[r.children[0].textContent,r.children[2].textContent])")
    assert len(names) == 13 and names[2] == ["船位", "100%"] and names[-1] == ["雷達 2", "100%"], names
    assert all(share == "100%" for _, share in names) and page.locator("#coverage button").count() == 0, "the sample has no gap"
    bar = rows.first.locator(".cov-bar").bounding_box()
    page.mouse.click(bar["x"] + bar["width"] / 2, bar["y"] + bar["height"] / 2)
    page.wait_for_function("!__vdrReview.player.seeking")
    middle = page.evaluate("[__vdrReview.player.currentTime, +document.getElementById('seek').max]")
    assert abs(middle[0] - middle[1] / 2) < 2, middle
    # The playback position is a line on every row, where the click was (#221).
    line = "getComputedStyle(document.querySelector('#coverage .cov-bar'), '::after').left"
    page.wait_for_function(f"w => Math.abs(parseFloat({line}) - w / 2) < 3", arg=bar["width"])
    page.locator("#uiLanguage").select_option("en")
    assert rows.nth(2).locator(".cov-name").inner_text() == "Position"
    # English shows no Chinese and no full-width punctuation on any tab, apart from names in the recording and speakers.
    for tab in page.locator("#toolDock [data-tab]:not([hidden])").all():
        tab.click()
        page.wait_for_timeout(200)
        left = page.evaluate(FULL_WIDTH_JS)
        assert not left, (tab.get_attribute("data-tab"), left[:10])
    page.locator("#uiLanguage").select_option("zh-TW")
    page.locator("#toolDock [data-tab=stream]").click()
    return names


# Texts and tooltips with Chinese characters or full-width punctuation. "source｜equipment" joins names of the recording.
FULL_WIDTH_JS = r"""() => {
  const bad = /[\u3000-\u303f\uff01-\uff5e\u4e00-\u9fff]/, skip = '#about, #spkbar, #edlist, #uiLanguage, script, style, template', out = new Set();
  const look = (el, s) => { const t = (s || '').trim().replace(/｜|^＋/g, ' '); if (bad.test(t) && !el.closest(skip)) out.add((el.closest('[id]')?.id || '') + ': ' + t.slice(0, 80)); };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) look(walk.currentNode.parentElement, walk.currentNode.data);
  for (const el of document.querySelectorAll('[title], [aria-label], [placeholder]')) for (const k of ['title', 'aria-label', 'placeholder']) look(el, el.getAttribute(k));
  return [...out];
}"""


def check_play_before(page, button, seconds: float) -> None:
    """#599: record the requested start before playback advances, then wait for the actual audio element."""
    assert "前 10 秒" in button.get_attribute("aria-label")
    page.evaluate("""() => {
      const a = __vdrReview.player;
      window.__playedAt = null;
      a.addEventListener('play', () => { window.__playedAt = a.currentTime; }, {once:true});
    }""")
    button.click()
    page.wait_for_function("() => !__vdrReview.player.paused && !document.querySelector('#au').paused")
    page.evaluate("__vdrReview.player.pause()")
    start = page.evaluate("window.__playedAt")
    assert start is not None and abs(start - seconds) < 0.002, (start, seconds)
    assert page.locator("#playMode").input_value() == "all" and not page.locator("#skipSilence").is_checked()


def check_find(page, t0: int) -> list:
    """"Find" in the conning panel: the telegraph order and its answer are one place, and a click goes there (#121)."""
    page.locator("#toolDock [data-tab=conning]").click()
    page.locator("#movePick option[value=step3]").wait_for(state="attached")  # filled when the panel opens
    options = page.locator("#movePick option").all_text_contents()
    assert options[1] == "全部俥鐘檔位（2 處）", options
    assert "任何倒俥（0 處）" in options and "半速前進 HALF AHEAD（1 處）" in options and "右舵 15° 以上（1 處）" in options and "左舵 10° 以上（0 處）" in options, options
    page.locator("#movePick").select_option("step3")
    assert "指令，1.5 秒後回應" in page.locator("#moveList li").inner_text() and not page.locator("#movesMissing").is_visible()
    # To the millisecond: typed as it stands, the time shows the same report as a click on it.
    assert re.fullmatch(r"16:00:45\.\d{3}", page.locator("#moveList .etime").inner_text())
    page.locator("#moveList .etime").click()
    page.wait_for_function("document.querySelector('#clock').innerText.startsWith('16:00:45') && document.querySelector('#moveList li.cur')")
    assert page.evaluate("__vdrReview.player.paused")
    page.locator("#playMode").select_option("parts")
    check_play_before(page, page.locator("#moveList [data-play-before]"), 35.05)
    # A condition of one's own (#179): the value, a number and the side; remembered for the next recording.
    page.locator("#movePick").select_option("own")
    values = page.locator("#ownValue option").all_text_contents()
    assert values[0] == "SOG 對地航速（kn）" and "舵角（°）" in values and not any("俥鐘" in v for v in values), values
    assert page.locator("#moveList li").count(), "the first look finds something"
    page.locator("#ownValue").select_option("rudder")
    assert page.locator("#ownSide option").all_text_contents() == ["以上（右）", "以上（左）", "以上（左右）"]
    page.locator("#ownLimit").fill("5")
    page.locator("#ownSide").select_option("either")
    places = page.locator("#moveList li").all_inner_texts()
    assert places and all("最大" in p and "持續" in p for p in places) and page.locator("#moveStatus").inner_text() == f"{len(places)} 處", places
    page.locator("#ownLimit").fill("80")
    assert page.locator("#moveList").is_hidden() and page.locator("#moveStatus").inner_text() == "這段時間沒有・最大 右 15.0°"
    assert json.loads(page.evaluate("localStorage.getItem('vdrreview:find')")) == {"value": "rudder", "at": {"rudder": ["either", 80]}}
    # The sample slows down from 12 to 9 kn within a minute: the largest losses of speed are listed (#202).
    page.locator("#movePick").select_option("slowing")
    slowing = page.locator("#moveList li").all_inner_texts()
    assert len(slowing) == 1 and "16:00:47" in slowing[0] and "11.9 → 11.1 kn" in slowing[0] and page.locator("#moveOwn").is_hidden(), slowing
    # The same list is asked for beside the curves.
    page.locator("#movePick").select_option("own")
    page.locator("#toolDock [data-tab=navigation]").click()
    page.locator("#plotFalls").click()
    assert page.locator("#movePick").input_value() == "slowing" and page.locator("#moveList li").all_inner_texts() == slowing
    page.locator("#movePick").select_option("step3")
    assert page.locator("#moveOwn").is_hidden()
    seek(page, t0 + 20_000)
    page.locator("#conningDetails").evaluate("n => { n.open = false; }")
    return options


def check_mark_and_channel(page) -> dict:
    """"Mark" opens a field next to the button and gives the focus back; the channel list switches channels (#79)."""
    notes = lambda: page.locator("#events").input_value()
    opened = lambda: page.locator("#navigationDetails").evaluate("n => n.open")
    was_open, paused = opened(), page.evaluate("__vdrReview.player.paused")
    page.locator("#edcompose").click()
    before = notes()
    page.locator("#mark").click()
    page.wait_for_function("() => !document.querySelector('#markPop').hidden && document.activeElement?.id === 'markText'")
    clock = page.locator("#markAt").text_content()
    page.keyboard.type("SYNTHETIC MARKED MOMENT")
    page.keyboard.press("Enter")
    page.wait_for_function("() => document.querySelector('#markPop').hidden && document.activeElement?.id === 'edcompose'")
    added = notes()[len(before):]
    assert added.lstrip("\n").startswith("@") and added.rstrip().endswith("SYNTHETIC MARKED MOMENT"), added
    assert opened() == was_open, "Mark does not open another panel"
    assert clock and clock in page.locator("#playstatus").text_content()
    # Esc cancels: nothing written, playback not toggled, focus back on the button.
    page.locator("#mark").focus()
    page.keyboard.press("Enter")
    page.wait_for_function("() => document.activeElement?.id === 'markText'")
    page.keyboard.type("NOT KEPT")
    page.keyboard.press("Escape")
    page.wait_for_function("() => document.querySelector('#markPop').hidden && document.activeElement?.id === 'mark'")
    assert "NOT KEPT" not in notes() and page.evaluate("__vdrReview.player.paused") == paused
    # The other channel and back, from the channel list.
    first = page.locator("#ch").input_value()
    second = next(c for c in page.locator("#ch option").evaluate_all("o => o.map(x => x.value)") if c != first)
    for wanted in (second, first):
        page.locator("#ch").select_option(wanted)
        page.wait_for_function("c => __vdrReview.player.channel === c && !__vdrReview.player.seeking", arg=wanted)
    return {"note": added.strip()[-40:], "channels": [first, second]}


def check_fast_playback(page, t0: int) -> dict:
    """The speed list reaches 8x; the playhead keeps that pace and the speed across a buffer change (#145)."""
    rate = lambda: page.evaluate("__vdrReview.player.playbackRate")
    page.evaluate("__vdrReview.player.pause()")
    seek(page, t0 + 30_000)
    page.locator("#edrate").select_option("8")
    assert page.locator("#edrate option").last.get_attribute("value") == "8" and rate() == 8, rate()
    page.locator("#playbtn").click()
    page.wait_for_function("!__vdrReview.player.paused && !__vdrReview.player.seeking && __vdrReview.player.currentTime > 31")
    pace = page.evaluate("""async () => { const a = __vdrReview.player, t = a.currentTime, w = performance.now();
      await new Promise(done => setTimeout(done, 1500)); return (a.currentTime - t) / ((performance.now() - w) / 1000); }""")
    assert pace > 4, f"8x played at {pace:.1f}x, no faster than the next step down"
    # Playback reads the recording in 60 s pieces; a new piece must not fall back to 1x.
    page.wait_for_function("__vdrReview.player.currentTime > 62 && !__vdrReview.player.seeking")
    assert rate() == 8, rate()
    page.locator("#playbtn").click()
    page.wait_for_function("__vdrReview.player.paused")
    page.locator("#edrate").select_option("1")
    assert rate() == 1, rate()
    return {"pace": round(pace, 1)}


def check_listening_time(page) -> dict:
    """#598: the initial estimate covers just the first decoded minute and follows the speed without starting playback."""
    mode, toggle, time = page.locator("#playMode"), page.locator("#skipSilence"), page.locator("#skipTime")
    assert mode.input_value() == "all" and not toggle.is_checked()
    page.wait_for_function("document.querySelector('#skipTime').textContent.includes('接下來 01:00')")
    assert toggle.is_visible() and time.is_visible()
    initial = time.inner_text()
    assert initial.endswith("約聽 00:24"), initial
    page.locator("#edrate").select_option("2")
    faster = time.inner_text()
    assert faster.endswith("約聽 00:12"), faster
    toggle.check()
    assert mode.input_value() == "skip" and page.evaluate("__vdrReview.player.paused")
    mode.select_option("all")
    assert not toggle.is_checked() and page.evaluate("__vdrReview.player.currentTime") == 0
    page.locator("#edrate").select_option("1")
    return {"initial": initial, "double_speed": faster}


def check_stretches(page, t0: int) -> dict:
    """#200: silence is skipped, or playing stops after each stretch of speech and goes on from the typing box."""
    now = lambda: page.evaluate("__vdrReview.player.currentTime")
    box = page.locator("#edcompose")
    stopped = lambda: page.wait_for_function("__vdrReview.player.paused && !__vdrReview.player.seeking")
    speech = SAMPLE.SPEECH["audio1"]  # the bridge microphone, the first channel
    page.locator("#ch").select_option(page.locator("#ch option").first.get_attribute("value"))
    assert page.locator("#playMode").input_value() == "all"
    seek(page, t0 + 9_000)
    page.locator("#playMode").select_option("skip")
    assert page.locator("#skipSilence").is_checked()
    # From the silence at 9 s to just before the speech at 18.5 s, then on to the one at 31 s, without stopping.
    seen = page.evaluate("""async () => { const a = __vdrReview.player, at = [], start = performance.now();
      a.addEventListener('seeked', e => { if (!e.repeat) at.push(a.currentTime); });
      document.querySelector('#playbtn').click();
      while (a.currentTime < 31 && performance.now() - start < 20000) await new Promise(done => setTimeout(done, 50));
      return {at, paused: a.paused, seconds: (performance.now() - start) / 1000}; }""")
    assert len(seen["at"]) == 2 and 18 <= seen["at"][0] < 18.5 and 30.5 <= seen["at"][1] < 31, seen
    assert not seen["paused"] and seen["seconds"] < 12, seen
    page.locator("#playbtn").click()
    # One stretch at a time, with the hands on the typing box.
    page.locator("#playMode").select_option("parts")
    seek(page, t0 + 60)
    box.focus()
    ends = []
    for start, length, _ in speech[:2]:
        page.keyboard.press("Space")
        page.wait_for_function("t => __vdrReview.player.currentTime > t", arg=start)
        stopped()
        ends.append(now())
        assert start + length <= ends[-1] <= start + length + 0.8, (start, length, ends)
        assert "空白鍵" in box.get_attribute("placeholder"), box.get_attribute("placeholder")
    # Playing again while a line is typed repeats the stretch and leaves the line open.
    box.press_sequentially("synthetic")
    shown = page.locator("#edcomposeTime").inner_text()
    page.keyboard.press("Escape")
    page.wait_for_function("t => __vdrReview.player.currentTime < t", arg=speech[1][0] + 0.5)
    stopped()
    assert abs(now() - ends[-1]) < 0.3 and box.input_value() == "synthetic", (now(), ends, box.input_value())
    assert page.locator("#edcomposeTime").inner_text() == shown, shown
    # Enter finishes the line; Enter in the empty box plays the next stretch.
    page.keyboard.press("Enter")
    assert box.input_value() == "" and page.evaluate("__vdrReview.player.paused")
    page.keyboard.press("Enter")
    page.wait_for_function("t => __vdrReview.player.currentTime > t", arg=speech[2][0])
    stopped()
    assert speech[2][0] + speech[2][1] <= now() <= speech[2][0] + speech[2][1] + 0.8, now()
    line = page.evaluate("[...document.querySelectorAll('#edlist .er .tx')].filter(x => x.value === 'synthetic').length")
    assert line == 1, line
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("Control+z")
    page.wait_for_function("![...document.querySelectorAll('#edlist .er .tx')].some(x => x.value === 'synthetic')")
    page.locator("#playMode").select_option("all")
    assert "空白鍵" not in box.get_attribute("placeholder")
    return {"skipped to": [round(t, 2) for t in seen["at"]], "ends": [round(t, 2) for t in ends]}


def check_sound(page, t0: int) -> dict:
    """The sound settings: volume kept, mute, two channels in separate ears, enhanced sound (#149)."""
    state = lambda: page.locator("#soundState").inner_text()
    seek(page, t0 + 30_000)
    first, second = page.locator("#ch option").evaluate_all("options => options.slice(0, 2).map(o => o.value)")
    page.locator("#ch").select_option(first)
    page.wait_for_function("!__vdrReview.player.seeking")
    assert state() == "", state()
    page.locator("#soundBox > summary").click()
    mute = page.locator("#soundMute")
    mute.click()
    assert page.evaluate("__vdrReview.player.muted") and mute.get_attribute("aria-pressed") == "true" and state(), state()
    mute.click()
    assert not page.evaluate("__vdrReview.player.muted") and mute.get_attribute("aria-pressed") == "false" and state() == "", state()
    page.locator("#soundVolume").evaluate("e => { e.value = 60; e.dispatchEvent(new Event('input', { bubbles: true })); }")
    kept = page.evaluate("[__vdrReview.player.volume, localStorage.getItem('vdrreview:volume'), document.querySelector('#au').volume]")
    assert kept == [0.6, "0.6", 0.6], kept
    rows = page.locator("#soundChannels .sound-row")
    assert rows.nth(0).locator("input").is_disabled() and rows.nth(0).locator("input").is_checked()
    rows.nth(1).locator("input").check()
    rows.nth(0).locator("select").select_option("left")
    rows.nth(1).locator("select").select_option("right")
    page.locator("#soundEnhance").check()
    # What the audio element was given: a stereo file that Chrome decodes, one channel in each ear, at the same position.
    heard = page.evaluate("""async () => { const a = __vdrReview.player; await a.setMix({}); 
      while (a.seeking) await new Promise(done => setTimeout(done, 20));
      const bytes = await (await fetch(document.querySelector('#au').src)).arrayBuffer(), header = new DataView(bytes);
      // Verify the declared lengths before decoding detaches the buffer. Some browsers tolerate zero lengths.
      const sizes = [bytes.byteLength, header.getUint32(4, true), header.getUint32(40, true)];
      const sound = await new OfflineAudioContext(2, 8, 48000).decodeAudioData(bytes);
      const level = n => { const x = sound.getChannelData(n); let sum = 0; for (const v of x) sum += v * v; return Math.sqrt(sum / x.length); };
      return { sizes, channels: sound.numberOfChannels, differ: sound.getChannelData(0).some((v, i) => Math.abs(v - sound.getChannelData(1)[i]) > .01), levels: [level(0), level(1)], mix: a.mix, at: a.currentTime }; }""")
    total, riff, data = heard["sizes"]
    assert total == riff + 8 == data + 44 and data > 0, heard
    assert heard["channels"] == 2 and heard["differ"] and heard["mix"] == {"extra": [second], "sides": {first: "left", second: "right"}, "enhanced": True}, heard
    assert abs(heard["at"] - 30) < 0.01, heard
    text = state()
    page.locator("#soundEnhance").uncheck()
    # Another channel chosen by hand: the two change places in the list as well. select_option() runs in a script, where
    # the browser handles what listeners put off in another order.
    page.locator("#ch").focus()
    for key, main, other in (("ArrowDown", 1, 0), ("ArrowUp", 0, 1)):
        page.keyboard.press(key)
        page.wait_for_function("ch => __vdrReview.player.channel === ch && !__vdrReview.player.seeking", arg=(first, second)[main])
        ticks = [rows.nth(n).locator("input") for n in (main, other)]
        assert all(t.is_checked() for t in ticks) and ticks[0].is_disabled() and ticks[1].is_enabled(), key
        assert ticked_channels(page) == [first, second], ticked_channels(page)
    rows.nth(1).locator("input").uncheck()
    rows.nth(0).locator("select").select_option("both")
    page.locator("#soundVolume").evaluate("e => { e.value = 100; e.dispatchEvent(new Event('input', { bubbles: true })); }")
    page.keyboard.press("Escape")
    assert not page.locator("#soundBox").evaluate("d => d.open") and state() == ""
    page.wait_for_function("!__vdrReview.player.seeking")
    return {"state": text, "levels": [round(v, 3) for v in heard["levels"]]}


# The parts of the horizon from the bow round to starboard, as the table names them.
SIDES = ("船艏方向", "右舷前方", "右舷正橫", "右舷後方", "船艉方向", "左舷後方", "左舷正橫", "左舷前方")


def on_side(text: str, bearing: float, heading: float) -> bool:
    """Whether the side of the ship and the angle from her bow fit, to a degree."""
    name, *hand, angle = text.rstrip("°").split(" ")
    round_from_bow = [(bearing - heading + d) % 360 for d in (-1, 0, 1)]
    said = lambda r: ["右" if r < 180 else "左"] if name in ("船艏方向", "船艉方向") and angle not in ("0", "180") else []
    return any(SIDES[round(r / 45) % 8] == name and abs(min(r, 360 - r) - int(angle)) <= 1 and hand == said(r) for r in round_from_bow)


def check_targets(page, t0: int) -> dict:
    """The AIS target table: range against the generator's own geometry, sorting, the CPA limits and choosing a vessel (#150). None is within a mile, so there is no distance between hulls."""
    seek(page, t0 + 30_000)
    page.locator("#toolDock [data-tab=targets]").click()
    lines = page.locator("table.targets tbody tr")
    page.wait_for_function("document.querySelectorAll('table.targets tbody tr').length === 3")
    page.wait_for_timeout(200)  # opened before: the rows of that moment stay until the panel's toggle event
    table = lambda: lines.evaluate_all("""rows => { const keys = [...document.querySelectorAll('table.targets thead th')].map(h => h.dataset.k);
      return rows.map(r => Object.fromEntries([...r.cells].map((c, i) => [keys[i], c.textContent]))); }""")
    shown, own, heading = {row["mmsi"]: row for row in table()}, SAMPLE._own_position(30), SAMPLE.own_state(30)["heading"]
    for target in SAMPLE.TARGETS:
        row, there = shown[str(target[0])], SAMPLE.target_state(target, 30)
        y = (there[0] - own[0]) * 60
        x = (there[1] - own[1]) * 60 * math.cos(math.radians(own[0]))
        bearing = math.degrees(math.atan2(x, y)) % 360
        assert row["name"] == target[1] and row["hull"] == "—" and abs(float(row["range"]) - math.hypot(x, y)) < 0.02, (row, math.hypot(x, y))
        assert abs(float(row["bearing"].rstrip("°")) - bearing) < 1 and on_side(row["side"], bearing, heading), (row, bearing, heading)
        assert float(row["sog"]) == target[6] and row["type"] == "貨船" and row["destination"] == "SYNTHETIC PORT", row
    ranges = lambda: [float(row["range"]) for row in table()]
    assert ranges() == sorted(ranges()) and page.locator("table.targets th[data-k=hull]").get_attribute("aria-sort") == "ascending", ranges()
    page.locator("table.targets th[data-k=range] button").click()
    assert ranges() == sorted(ranges()) and page.locator("table.targets th[data-k=range]").get_attribute("aria-sort") == "ascending", ranges()
    page.locator("table.targets th[data-k=range] button").click()
    assert ranges() == sorted(ranges(), reverse=True) and page.locator("table.targets th[data-k=range]").get_attribute("aria-sort") == "descending"
    red = lambda: page.locator("table.targets tr.close").count()
    before = red()
    page.locator("#limit_cpa").fill("9")
    page.locator("#limit_cpa").press("Enter")
    assert before == 2 and red() == 3, (before, red())
    page.locator("#limit_cpa").fill("0.5")
    page.locator("#limit_cpa").press("Enter")
    other = page.locator("#other").input_value()
    pick = next(str(t[0]) for t in SAMPLE.TARGETS if str(t[0]) != other)
    page.locator(f"table.targets tr[data-mmsi='{pick}'] button").click()
    assert page.locator("#other").input_value() == pick and page.locator("table.targets tr.chosen").get_attribute("data-mmsi") == pick
    page.locator("#other").evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", other)
    closest = check_closest(page, t0)
    page.locator("#toolDock [data-tab=event]").click()
    return {**{mmsi: [row[k] for k in ("side", "range", "bearing", "cpa", "tcpa")] for mmsi, row in shown.items()}, "closest": closest}


# 400 invented vessels in a table of their own: only the rows in sight are written every second (#231). Those within a mile have the distance between the hulls.
MANY_TARGETS = r"""async () => {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:320px;z-index:9999;background:#fff';
  host.innerHTML = '<details id="targetDetails" open><summary></summary><div class="tool-scroll" style="height:280px"><div id="targetList"></div></div></details>';
  document.body.append(host);
  const COUNT = 400, vdr = {}, names = {}, details = {}, statics = {}, own = [], other = { value: '' }, source = { value: '' };
  for (let s = 0; s <= 200; s += 1) own.push([s * 1000, 23, 120]);
  for (let i = 0; i < COUNT; i += 1) {
    const mmsi = String(100000001 + i), away = 0.004 + i * 0.0005, drift = (i % 7 - 3) * 0.00001;
    names[mmsi] = 'TARGET ' + i; statics[mmsi] = { A: 40, B: 10, C: 5, D: 5 };
    vdr[mmsi] = Array.from({ length: 40 }, (_, k) => [k * 5000 + i, 23 + away + drift * k * 5, 120, 5 + i % 9, i % 2 ? 180 : 0, i % 2 ? 180 : 0]);
  }
  let now = 100;
  const view = VDRTargets.create({
    $: id => id === 'aisSource' ? source : host.querySelector('#' + id), tr: key => key, esc: text => text, fmtClock: String, fmtDT: String, S: { csv: null }, tz: () => 0,
    queryMs: t => t * 1000, tNow: () => now, reviewStart: () => 0, reviewEnd: () => 200000, seekReport() {}, au: { paused: true }, ais: { statics, details }, ownValue: () => null, own, ownReports: own.map(([t, lat, lon]) => ({ t, lat, lon })),
    ownAge: 60000, ownHdgAt: () => 0, dims: () => ({ A: 60, B: 20, C: 8, D: 8 }), names, aisSources: { vdr, gatehouse: {} }, osel: other, chooseOther() {},
  });
  const pane = host.querySelector('.tool-scroll'), rows = () => [...host.querySelectorAll('tbody tr')], frame = () => new Promise(requestAnimationFrame);
  const text = row => [...row.cells].map(c => c.textContent).join('|') + '#' + row.className;
  const inSight = () => { const p = pane.getBoundingClientRect(); return rows().map((row, i) => [row.getBoundingClientRect(), i]).filter(([b]) => b.bottom > p.top && b.top < p.bottom).map(([, i]) => i); };
  // What a whole drawing of this second gives.
  const whole = () => { const top = pane.scrollTop, by = host.querySelector('th[data-k=hull] button'); by.click(); by.click(); pane.scrollTop = top; return rows().map(text); };
  const differ = (a, b, where) => where.filter(i => a[i] !== b[i]).length;
  view.tick(now);
  const head = [...host.querySelectorAll('th')].map(c => Math.round(c.getBoundingClientRect().left)), first = [...rows()[0].cells].map(c => Math.round(c.getBoundingClientRect().left));
  const hulls = rows().map(r => r.cells[1].textContent).filter(text => text !== '—').map(Number);
  const out = { rows: rows().length, hulls: hulls.length, nearest: hulls[0], sorted: hulls.every((v, i) => !i || v >= hulls[i - 1]), columns: head.join() === first.join(), cut: rows().slice(0, 8).flatMap(r => [...r.cells]).filter(c => c.scrollWidth > c.clientWidth).length, places: [] };
  for (const top of [0, 3000, 1e6]) {
    pane.scrollTop = top; await frame(); await frame();
    for (let i = 0; i < 4; i += 1) { now += 7; view.tick(now); }
    const seen = inSight(), drawn = rows().map(text), ids = rows().map(r => r.dataset.mmsi).join(), all = whole();
    out.places.push({ seen: seen.length, wrong: differ(drawn, all, seen), later: differ(drawn, all, all.map((_, i) => i)), order: ids === rows().map(r => r.dataset.mmsi).join() });
  }
  // Scrolled to rows not yet written: they are written at once.
  now += 7; view.tick(now); pane.scrollTop = 5000; await frame(); await frame(); await frame();
  const drawn = rows().map(text), seen = inSight(); out.scrolled = differ(drawn, whole(), seen);
  // Left alone, the rest follow.
  now += 7; view.tick(now); const before = rows().map(text); await new Promise(r => setTimeout(r, 5600));
  const after = rows().map(text), all = whole(); out.waiting = differ(before, all, all.map((_, i) => i)); out.settled = differ(after, all, all.map((_, i) => i));
  host.remove();
  return out;
}"""


def check_many_targets(page) -> dict:
    """With hundreds of vessels the rows in sight are always right, and the others are brought up to date when they are looked at or shortly after (#231)."""
    out = page.evaluate(MANY_TARGETS)
    assert out["rows"] == 400 and out["columns"] and not out["cut"], out
    # The first one lies ahead, 0.001° (111 m) from antenna to antenna: 60 m to the own bow and 10 m to her stern are between them.
    assert out["hulls"] == 26 and out["nearest"] == 41 and out["sorted"], out
    assert all(place["seen"] >= 6 and place["wrong"] == 0 and place["later"] > 300 and place["order"] for place in out["places"]), out
    assert out["scrolled"] == 0 and out["waiting"] > 300 and out["settled"] == 0, out
    return out


def check_closest(page, t0: int) -> dict:
    """Every vessel at the moment it was closest in the period, against the generator's own geometry; a row goes there (#224)."""
    page.locator("#targetList [data-mode=period]").click()
    lines = page.locator("table.targets tbody tr")
    assert lines.count() == 3 and page.locator("#limit_cpa").count() == 0
    keys = page.locator("table.targets thead th").evaluate_all("heads => heads.map(h => h.dataset.k)")
    first, length = page.evaluate("t0 => [(__vdrReview.W0 - t0) / 1000, __vdrReview.player.duration]", t0)
    rows, before = {}, page.locator("#other").input_value()
    for target in SAMPLE.TARGETS:
        def miles(s: float) -> float:
            own, there = SAMPLE._own_position(s), SAMPLE.target_state(target, s)
            return math.hypot((there[0] - own[0]) * 60, (there[1] - own[1]) * 60 * math.cos(math.radians(own[0])))
        mmsi = str(target[0])
        line = page.locator(f"table.targets tr[data-mmsi='{mmsi}']")
        cells, at = dict(zip(keys, line.locator("td").all_text_contents())), (float(line.get_attribute("data-at")) - t0) / 1000
        # A vessel is heard from every 6 or 30 s, so there may be no position in the last seconds of the period.
        every = 30 if target[7] == 1 else 6
        least = [min(miles(first + s / 2) for s in range(2 * int(length - cut))) for cut in (0, every + 2)]
        # The hulls are nearer than the antennas by at most both lengths; only within a mile of the antenna are they laid out.
        hull, away = None if cells["hull"] == "—" else float(cells["hull"]), float(cells["range"])
        assert cells["name"] == target[1] and least[0] - 0.02 < away < least[1] + 0.05 and abs(miles(at) - away) < 0.02, (cells, least, at)
        assert hull is None or away * 1852 - 500 < hull < away * 1852, cells
        assert cells["side"].split(" ")[0] in SIDES, cells
        # Still coming nearer when the period ends: said beside the time.
        closing = miles(first + length - 60) - miles(first + length) > 0.5 / 60 and at > first + length - every - 2
        assert ("仍在接近" in cells["at"]) == closing, (cells, at, first + length)
        rows[mmsi] = [cells[k] for k in ("hull", "range", "at")]
    shown = [float(v) for v in lines.locator(f"td:nth-child({keys.index('range') + 1})").all_text_contents()]
    assert shown == sorted(shown)
    pick = next(m for m in rows if m != before)
    line = page.locator(f"table.targets tr[data-mmsi='{pick}']")
    at = float(line.get_attribute("data-at"))
    line.locator("button").click()
    page.wait_for_function("ms => Math.abs(__vdrReview.W0 + __vdrReview.player.currentTime * 1000 - ms) < 700", arg=at)
    assert page.locator("#other").input_value() == pick and "chosen" in line.get_attribute("class")
    page.locator("#targetList [data-mode=now]").click()
    page.wait_for_function("document.querySelector('#limit_cpa') && document.querySelectorAll('table.targets tbody tr').length === 3")
    page.locator("#other").evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", before)
    return rows


def check_values_and_picture(page, t0: int) -> dict:
    """The values table against the generator's own numbers, the curves as a picture, and a saved radar picture against the one shown (#151)."""
    seek(page, t0 + 60_000)
    page.locator("#toolDock [data-tab=navigation]").click()
    page.locator("#valuesStep").select_option("5")
    with page.expect_download() as download:
        page.locator("#valuesCsv").click()
    rows = list(csv.DictReader(io.StringIO(Path(download.value.path()).read_text(encoding="utf-8-sig"))))
    assert download.value.suggested_filename.endswith("_數值_每5秒.csv") and len(rows) == SAMPLE.BLOCKS * SAMPLE.BLOCK_S // 5 + 1, (download.value.suggested_filename, len(rows))
    at = rows[12]
    own = SAMPLE.own_state(60)
    assert at["播放位置（秒）"] == "60" and at["UTC"] == "2030-01-01T08:01:00.000Z", at
    assert abs(float(at["緯度"]) - own["lat"]) < 1e-3 and abs(float(at["SOG (kn)"]) - own["sog"]) < 0.2 and abs(float(at["HDG (°)"]) - own["heading"]) < 1.5, (at, own)
    assert float(next(v for k, v in at.items() if k.startswith("舵角 (°) 實際"))) == own["rudder"], at
    assert "半速前進" in next(v for k, v in at.items() if k.startswith("俥鐘")), at
    # The curves shown now: two pixels to one of the page, the legend above and three lines below.
    size = page.locator("#cv").evaluate("c => { const r = c.getBoundingClientRect(); return [Math.round(r.width * 2), Math.round(r.height * 2)]; }")
    with page.expect_download() as download:
        page.locator("#plotSave").click()
    curves, name = Path(download.value.path()).read_bytes(), download.value.suggested_filename
    width, height = (int.from_bytes(curves[i:i + 4], "big") for i in (16, 20))
    assert curves[1:4] == b"PNG" and width == size[0] and height > size[1] + 100 and "_航行曲線_20300101-16" in name and name.endswith(".png"), (name, width, height, size)
    assert page.locator("#valuesNote").inner_text() == "已下載 " + name, page.locator("#valuesNote").inner_text()
    page.locator("#radarTabs [data-k='all']").click()
    radar_ready(page, 2)
    with page.expect_download() as download:
        page.locator(".radar-unit .radar-save").first.click()
    assert page.locator(".radar-unit .radar-saved").first.inner_text() == "已下載 " + download.value.suggested_filename, "the file is named on the picture"
    picture = base64.b64encode(Path(download.value.path()).read_bytes()).decode()
    same = page.evaluate("""async data => { const shown = document.querySelector('.radar-unit img'), saved = new Image(); saved.src = 'data:image/png;base64,' + data; await saved.decode();
      const w = shown.naturalWidth, h = shown.naturalHeight, pixels = image => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(image, 0, 0); return x.getImageData(0, 0, w, h).data; };
      const a = pixels(shown), b = pixels(saved); return { width: saved.naturalWidth === w, strip: saved.naturalHeight - h, differ: a.reduce((n, v, i) => n + (v !== b[i]), 0) }; }""", picture)
    assert same["width"] and same["strip"] > 40 and same["differ"] == 0, same
    assert download.value.suggested_filename.endswith(".png") and "20300101-1600" in download.value.suggested_filename, download.value.suggested_filename
    page.locator("#toolDock [data-tab=event]").click()
    return {"rows": len(rows), "columns": len(at), "curves": [width, height], "picture": download.value.suggested_filename}


def check_video(page, t0: int) -> dict:
    """Eight seconds saved as a video, played back: its length, the sound in its place, the clock and the radar (#204)."""
    page.locator("#ch").select_option(page.locator("#ch option").first.get_attribute("value"))
    page.wait_for_function("!__vdrReview.player.seeking")
    page.locator("#radarTabs [data-k='0']").click()
    open_part(page)
    for field, second in (("exportStart", 24), ("exportEnd", 16)):
        seek(page, t0 + second * 1000)
        page.locator(f"[data-playhead={field}]").click()
        assert page.locator("#" + field).input_value() == f"2030-01-01 16:00:{second}", page.locator("#" + field).input_value()
    page.locator("#exportVideo").click()
    page.wait_for_function("document.querySelector('#exportstatus').textContent.includes('結束晚於開始')")
    assert page.locator("#exportCancel").is_hidden() and page.locator("#exportVideo").is_enabled()
    page.locator("#exportStart").fill("2030-01-01 16:00:16")
    page.locator("#exportEnd").fill("2030-01-01 16:00:24")
    with page.expect_download() as download:
        page.locator("#exportVideo").click()
    assert download.value.suggested_filename.endswith("_20300101-160016-160024.mp4"), download.value.suggested_filename
    told = page.evaluate("() => ({ top: document.querySelector('.workbench').getBoundingClientRect().top, over: getComputedStyle(document.querySelector('#exportJob')).position, text: document.querySelector('#exportstatus').textContent })")
    data = base64.b64encode(Path(download.value.path()).read_bytes()).decode()
    # The first channel is silent up to 18.5 s, 2.5 s into the video, and speaks for 2.8 s.
    seen = page.evaluate("""async data => {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)), video = document.createElement('video');
      const sound = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.slice().buffer), pcm = sound.getChannelData(0);
      const level = (a, b) => { let s = 0; for (let i = a * 48000 | 0; i < (b * 48000 | 0); i++) s += pcm[i] ** 2; return Math.sqrt(s / ((b - a) * 48000)); };
      video.muted = true; video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
      await new Promise((done, fail) => { video.onloadeddata = done; video.onerror = () => fail(Error(video.error.message)); });
      const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight), context = canvas.getContext('2d', { willReadFrequently: true });
      // "seeked" can come before the picture does: wait for the picture itself, at most two seconds.
      const frame = async t => { const shown = new Promise(done => { video.requestVideoFrameCallback(done); setTimeout(done, 2000); });
        await new Promise(done => { video.onseeked = done; video.currentTime = t; }); await shown; context.drawImage(video, 0, 0); return (x, y, w, h) => context.getImageData(x, y, w, h).data; };
      const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) n += Math.abs(a[i] - b[i]) > 60; return n; };
      const first = await frame(0.1), clock = [first(24, 10, 210, 60)], radar = first(24, 90, 700, 600);
      for (const t of [0.6, 3.1]) clock.push((await frame(t))(24, 10, 210, 60));
      let bright = 0; for (let i = 0; i < radar.length; i += 4) bright += radar[i + 1] > 90;
      return { size: [video.videoWidth, video.videoHeight], seconds: [video.duration, sound.duration], quiet: level(0.2, 2.2), speech: level(2.8, 5), clock: [differ(clock[0], clock[1]), differ(clock[0], clock[2])], bright };
    }""", data)
    assert seen["size"] == [1920, 1080] and all(abs(s - 8) < 0.1 for s in seen["seconds"]), seen
    assert seen["speech"] > 5 * seen["quiet"], seen
    assert seen["clock"][0] < 20 < seen["clock"][1] and seen["bright"] > 1000, seen
    page.locator("#exportOptions > summary").click()
    page.locator("#radarTabs [data-k='all']").click()
    # The message gives its row back by itself (#210).
    page.wait_for_function("document.querySelector('#exportstatus').textContent === '' && !document.querySelector('#exportJob').checkVisibility()", timeout=30000)
    # The message lay over the panels: nothing below it moved, neither when it came nor when it went.
    assert told["top"] == page.evaluate("document.querySelector('.workbench').getBoundingClientRect().top") and told["over"] == "absolute", told
    return {**seen, "bytes": len(data) * 3 // 4}


def pasted(page) -> tuple:
    """What a real paste carries: the cells of the table and the same as text."""
    page.evaluate("""() => { window.__pasted = null; document.addEventListener('paste', e => {
      e.preventDefault(); e.stopImmediatePropagation(); window.__pasted = ['text/html', 'text/plain'].map(t => e.clipboardData.getData(t)); }, { capture: true, once: true }); }""")
    page.locator("#edcompose").focus()
    page.keyboard.press("Control+V")
    page.wait_for_function("() => window.__pasted")
    cells = page.evaluate("() => [...new DOMParser().parseFromString(window.__pasted[0], 'text/html').querySelectorAll('tr')].map(r => [...r.cells].map(c => c.innerText))")
    plain = [line.split("\t") for line in page.evaluate("window.__pasted[1]").replace("\r\n", "\n").rstrip("\n").split("\n")]
    return cells, plain


def check_event_search(page) -> dict:
    """The search box of the Events tab: only matching rows, marked, and the export holds the same rows (#154)."""
    if not page.locator("#eventDetails").evaluate("n => n.open"):
        page.locator("#toolDock [data-tab=event]").click()
    everything = page.locator("#eventList tbody tr").count()
    page.locator("#seqSearch").fill("車鐘 半速")
    page.wait_for_function("n => { const r = document.querySelectorAll('#eventList tbody tr').length; return r > 0 && r < n; }", arg=everything)
    rows = page.locator("#eventList tbody tr").all_inner_texts()
    assert all("俥鐘" in row and "半速" in row for row in rows) and page.locator("#eventList mark").count() >= 2 * len(rows), rows
    with page.expect_download() as download:
        page.locator("#seqCsv").click()
    exported = list(csv.reader(io.StringIO(Path(download.value.path()).read_text(encoding="utf-8-sig"))))
    assert len(exported) == len(rows) + 1, (len(exported), len(rows))
    # Copy table: the rows listed now, each with the ship's state at that time as the strip under the player shows it (#307).
    page.locator("#seqCopy").click()
    page.wait_for_function("() => document.querySelector('#playstatus').textContent.startsWith('已複製 ')")
    cells, plain = pasted(page)
    assert cells == plain and len(cells) == len(rows) + 1, (cells, plain)
    assert cells[0][0].startswith("時間（") and cells[0][1:] == ["項目", "內容", "HDG", "COG", "SOG", "舵角", "俥鐘（主機 1）"], cells[0]
    page.locator("#eventList tbody tr [data-t]").first.click()
    # The table keeps its original wording. The strip marks the answer that predates this order.
    assert "指令 半速前進" in cells[1][-1] and "／回應 全速前進" in cells[1][-1], cells[1]
    expected = cells[1][3:-1] + [cells[1][-1].replace("／回應 ", "／先前回應 ")]
    page.wait_for_function("vs => { const now = [...document.querySelectorAll('#shipNow .sn b')].map(e => e.textContent); return vs.every(v => now.includes(v)); }", arg=expected)
    strip = page.locator("#shipNow .sn b").all_inner_texts()
    assert "半速前進" in cells[1][2] and all(value in strip for value in expected), (cells[1], strip)
    page.locator("#eventList tbody tr [data-t]").nth(1).click()
    page.wait_for_function("() => document.querySelector('#shipNow .telegraph b').textContent.startsWith('指令＝回應 半速前進')")
    assert cells[2][-1] == page.locator("#shipNow .telegraph b").inner_text()
    # The first order received is a row; a telegraph sent only when operated would otherwise lose it (#316).
    assert len(rows) == 2 and "指令" in rows[0] and "首次收到" in rows[0] and "首次收到" not in rows[1], rows
    # Opening this telegraph while typing keeps the unfinished line, playback position and event search (#575).
    seek(page, page.evaluate("__vdrReview.W0") + 20_000)
    bell, draft = page.locator("#shipNow button.telegraph"), page.locator("#edcompose")
    assert "指令 尚無紀錄／回應 全速前進" in bell.inner_text()
    draft.fill("SYNTHETIC DRAFT")
    draft.evaluate("e => e.setSelectionRange(1, 5)")
    # Both the checkbox and its label can switch modes without finishing the line.
    page.locator("#skipSilence").check()
    assert page.locator("#playMode").input_value() == "skip"
    page.locator("#skipTime").click()
    assert page.locator("#playMode").input_value() == "all"
    assert draft.evaluate("e => [document.activeElement === e, e.value, e.selectionStart, e.selectionEnd]") == [True, "SYNTHETIC DRAFT", 1, 5]
    # The click must show the current reading before the deferred toggle event can replace a previous one.
    page.evaluate("""() => document.addEventListener('click', () => {
        window.__readingOnOpen = document.querySelector('#conningList [data-k^=telegraph] > :last-child')?.textContent;
    }, {once: true})""")
    bell.click()
    assert page.evaluate("window.__readingOnOpen") == bell.locator("b").text_content()
    reading = page.locator("#conningList [data-k^=telegraph] > :last-child")
    reading.wait_for()
    assert reading.inner_text() == bell.locator("b").inner_text()
    assert page.locator("#movePick").input_value() == "allSteps"
    full, half = page.locator("#moveList li").all_inner_texts()
    assert "全速前進" in full and "回應" in full and page.locator("#moveList li.cur").inner_text() == full
    assert "16:00:45." in half and "半速前進" in half and "指令，1.5 秒後回應" in half
    assert draft.evaluate("e => [document.activeElement === e, e.value, e.selectionStart, e.selectionEnd]") == [True, "SYNTHETIC DRAFT", 1, 5]
    assert page.evaluate("__vdrReview.player.currentTime") == 20 and page.locator("#seqSearch").input_value() == "車鐘 半速"
    draft.fill("")
    check_play_before(page, page.locator("#moveList [data-play-before]").first, 0)
    page.locator("#toolDock [data-tab=event]").click()
    page.locator("#playMode").select_option("skip")
    check_play_before(page, page.locator("#eventList [data-play-before]").first, 35.05)
    # A line of the transcript is heard on its own channel (#317).
    page.locator("#seqSearch").fill("SYNTHETIC LINE BEFORE")
    page.wait_for_function("() => document.querySelectorAll('#eventList tbody tr').length === 1")
    assert page.locator("#ch").input_value() == "M1"
    page.locator("#ch").select_option("V1")
    page.locator("#eventList tbody tr [data-t]").click()
    page.wait_for_function("() => document.querySelector('#ch').value === 'M1'")
    page.locator("#seqSearch").fill("")
    page.wait_for_function("n => document.querySelectorAll('#eventList tbody tr').length === n", arg=everything)
    return {"all": everything, "found": len(rows), "alarms": check_alarm_table(page)}


def check_alarm_table(page) -> dict:
    """By alarm: one row with its count, times and the wait for an acknowledgment; the count lists it by time (#250)."""
    page.locator("#eventBy [data-by=alarm]").click()
    row = page.locator("#alarmList tbody tr")
    assert not page.locator("#eventList").is_visible() and row.count() == 1, row.count()
    cells = row.locator("td").all_inner_texts()
    # Received from 34.7 s on (in the first minute, so it may have begun earlier), acknowledged at 41.7 s, cleared at 104.7 s.
    first = row.locator("td").nth(3).locator("[data-t]").inner_text()
    assert "SYNTHETIC CPA TCPA ALARM" in cells[0] and cells[1:3] == ["1", "1"] and cells[3].startswith("≤") and first.endswith(":34") and cells[4:] == ["", "0:01:10", "0:00:07"], cells
    check_play_before(page, row.locator("[data-play-before]"), 24.7)
    marked = {}
    for second in (20, 110, 60):
        page.evaluate("t => { __vdrReview.player.currentTime = t; }", second)
        page.wait_for_function("t => Math.abs(__vdrReview.player.currentTime - t) < 0.5 && !__vdrReview.player.seeking", arg=second)
        page.wait_for_function("() => document.querySelector('#alarmNowCount').textContent === (document.querySelector('#shipNow .alerts b').textContent.match(/\\d+/) || [''])[0]")
        marked[second] = [page.locator("#alarmNowCount").inner_text(), page.locator("#alarmList tr.on").count()]
    assert marked == {20: ["0", 0], 60: ["1", 1], 110: ["0", 0]}, marked
    # From the ship-state strip: just the alarms that are active now, and the list follows the playback position.
    page.locator("#eventBy [data-by=time]").click()
    page.locator("#shipNow .alerts").click()
    assert page.locator("#alarmNow").is_checked() and page.locator("#alarmList tr.on").count() == 1 == row.count()
    page.evaluate("__vdrReview.player.currentTime = 110")
    page.wait_for_function("() => !document.querySelector('#alarmList tbody tr')")
    page.locator("#alarmNow").uncheck()
    assert row.count() == 1
    with page.expect_download() as download:
        page.locator("#seqCsv").click()
    exported = list(csv.reader(io.StringIO(Path(download.value.path()).read_text(encoding="utf-8-sig"))))
    assert len(exported) == 2 and exported[1][2:5] == ["1", "1", "1"] and exported[1][9:] == ["70.000", "7.000", "0"], exported
    page.locator("#seqCopy").click()
    page.wait_for_function("() => document.querySelector('#playstatus').textContent.startsWith('已複製 1 ')")
    cells, plain = pasted(page)
    assert cells == plain and len(cells) == 2 and cells[1][0] == "031 SYNTHETIC CPA TCPA ALARM" and cells[1][2:4] == ["1", "1"], cells
    assert re.fullmatch(r"≤ \d{4}-\d\d-\d\d \d\d:\d\d:34", cells[1][4]) and cells[1][6:] == ["0:01:10", "0:00:07"], cells
    row.locator("[data-find]").click()
    listed = page.locator("#eventList tbody tr").all_inner_texts()
    assert len(listed) == 3 and all("SYNTHETIC CPA TCPA ALARM" in text for text in listed), listed
    # Back at the table all alarms are listed again.
    page.locator("#eventBy [data-by=alarm]").click()
    assert page.locator("#seqSearch").input_value() == "" and row.count() == 1
    page.locator("#eventBy [data-by=time]").click()
    return {"changes": len(listed)}


CONTRAST_JS = """() => {
  const px = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = c => { px.clearRect(0, 0, 1, 1); px.fillStyle = c; px.fillRect(0, 0, 1, 1); const d = px.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const light = c => { const f = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const behind = n => { const all = []; for (let e = n; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3]) all.push(c); if (c[3] === 1) break; } return all.reverse().reduce((b, c) => over(c, b), [255, 255, 255, 1]); };
  const low = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let texts = 0;
  while (walk.nextNode()) {
    const node = walk.currentNode, e = node.parentElement;
    if (!node.data.trim() || e.closest('script,option,.leaflet-container,:disabled') || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const b = behind(e), a = light(over(rgba(getComputedStyle(e).color), b)), z = light(b), ratio = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
    texts++; if (ratio < 4.5) low.push(ratio.toFixed(2) + ' ' + node.data.trim().slice(0, 20));
  }
  return { texts, low, page: light(rgba(getComputedStyle(document.body).backgroundColor)) };
}"""


def check_copied_table(page) -> dict:
    """Copy table: a real copy and a real paste carry the lines as a table and as text (#226)."""
    for text in ("Synthetic order", "Synthetic order, sir"):
        page.locator("#edcompose").fill(text)
        page.locator("#edcomposeAdd").click()
        page.wait_for_function("() => document.querySelector('#edcompose').value === ''")
    page.locator("#exportOptions > summary").click()
    page.locator("#exCopy").click()
    page.wait_for_function("() => document.querySelector('#edsave').textContent.startsWith('已複製 ')")
    count = int(re.search(r"\d+", page.locator("#edsave").inner_text()).group())
    cells, plain = pasted(page)
    assert len(cells) == len(plain) == count + 1 and all(len(row) == 3 for row in cells) and cells == plain, (count, cells, plain)
    said = [row[1] for row in cells]
    assert any(v.endswith("Synthetic order") for v in said) and any(v.endswith("Synthetic order, sir") for v in said), said
    assert [row[0] for row in cells[1:]] == sorted(row[0] for row in cells[1:]) and page.locator("#edcompose").input_value() == "", cells
    page.locator("#exportOptions > summary").click()
    return {"lines": count, "head": cells[0]}


def check_clip(page) -> dict:
    """Part of the recording on several channels: one ZIP, and the transcript of that part as a table (#311)."""
    names = page.locator("#ch option").evaluate_all("list => list.map(e => e.value)")
    current = page.locator("#ch").input_value()
    pair = [n for n in names if n in (current, next(n for n in names if n != current))]
    open_part(page)
    assert ticked_channels(page) == [current], ticked_channels(page)
    page.locator("#exportStart").fill("2030-01-01 16:00:10")
    page.locator("#exportEnd").fill("2030-01-01 16:00:13")
    tick_channels(page, *pair)
    with page.expect_download() as download:
        page.locator("#exportRange").click()
    with zipfile.ZipFile(download.value.path()) as archive:
        members = archive.namelist()
        audio = [archive.getinfo(n).file_size for n in members if n.endswith(".wav")]
        assert archive.testzip() is None and len([n for n in members if not n.endswith(".srt")]) == 6 and len(audio) == 2, members
        manifests = [json.loads(archive.read(n)) for n in members if n.endswith("_來源清單.json")]
    assert [m["channel"] for m in manifests] == pair, [m["channel"] for m in manifests]
    assert audio == [44 + 3 * 2 * m["sample_rate"] for m in manifests], audio
    # Nothing ticked: both exports say so, and nothing is sent.
    tick_channels(page)
    page.locator("#exportRange").click()
    page.wait_for_function("document.querySelector('#exportstatus').textContent.includes('請勾選聲道')")
    page.locator("#exportCopy").click()
    page.wait_for_function("document.querySelector('#edsave').textContent.includes('請勾選聲道')")
    # The whole range on every channel is the table of the whole period; up to the first line there is nothing.
    tick_channels(page, *names)
    page.locator("#exportStart").fill("2030-01-01 16:00:00")
    page.locator("#exportEnd").fill("2030-01-01 16:02:00")
    page.locator("#exportCopy").click()
    page.wait_for_function("document.querySelector('#edsave').textContent.startsWith('已複製 ')")
    cells, _ = pasted(page)
    first = re.search(r"\d\d:\d\d:\d\d", cells[1][0]).group()
    assert len(cells) > 2 and first > "16:00:00", cells
    page.locator("#exportEnd").fill("2030-01-01 " + first)
    page.locator("#exportCopy").click()
    page.wait_for_function("document.querySelector('#edsave').textContent.includes('尚無逐字稿')")
    # From the first line on: its channel has subtitles beside the sound, named like it and beginning with the part.
    page.locator("#exportStart").fill("2030-01-01 " + first)
    page.locator("#exportEnd").fill("2030-01-01 " + (datetime.strptime(first, "%H:%M:%S") + timedelta(seconds=5)).strftime("%H:%M:%S"))
    with page.expect_download() as download:
        page.locator("#exportRange").click()
    with zipfile.ZipFile(download.value.path()) as archive:
        there = archive.namelist()
        subtitles = {n: archive.read(n).decode("utf-8-sig") for n in there if n.endswith(".srt")}
    assert subtitles and all(n[:-4] + ".wav" in there for n in subtitles), there
    assert any(cells[1][1] in text and re.match(r"1\n00:00:0[01],\d{3} --> 00:00:0[0-5],\d{3}\n", text) for text in subtitles.values()), (cells[1], subtitles)
    tick_channels(page, current)
    page.locator("#exCopy").click()
    page.wait_for_function("document.querySelector('#edsave').textContent.startsWith('已複製 ')")
    assert pasted(page)[0] == cells
    page.locator("#exportOptions > summary").click()
    return {"members": members, "lines": len(cells) - 1}


def check_asr(page) -> dict:
    """#601: the shorter WAV is made of the advertised samples, and its subtitles return to recording time."""
    def export(button, *channels):
        compact = button == "exportAsr"
        with page.expect_download() as download:
            page.locator("#exportOptions #exportMore #" + button).click()
        if compact:
            assert re.fullmatch(r"VDR-ASR_.*\.zip", download.value.suggested_filename), download.value.suggested_filename
        tracks = {}
        with zipfile.ZipFile(download.value.path()) as archive:
            members = archive.namelist()
            assert len([n for n in members if compact or not n.endswith(".srt")]) == (2 if compact else 3) * len(channels), members
            for name in members:
                if not name.endswith(".json"):
                    continue
                receipt = json.loads(archive.read(name))
                if receipt.get("kind") != "vdr-transcription-export":
                    continue  # source manifest of a regular WAV
                ch, audio = receipt["channel"], receipt["audio_file"]
                assert receipt["version"] == (2 if compact else 1), receipt
                if compact:
                    assert re.fullmatch(rf"VDR-ASR_{ch}_[0-9a-f]{{16}}\.wav", audio) and name.startswith(audio[:-4]), members
                data = archive.read(audio)
                assert hashlib.sha256(data).hexdigest() == receipt["audio_sha256"], audio
                with wave.open(io.BytesIO(data), "rb") as wav:
                    assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) == (1, 2, SAMPLE.RATE)
                    tracks[ch] = receipt, wav.readframes(wav.getnframes())
        assert sorted(tracks) == sorted(channels), members
        return tracks

    viewport = page.viewport_size
    page.set_viewport_size({"width": 1093, "height": 614})
    page.locator("#exportOptions > summary").click()
    entry = page.locator("#exportMore > summary")
    assert entry.is_visible() and "轉錄用 WAV" in entry.inner_text()
    entry.click()
    assert page.locator("#exportRange").is_visible()
    page.wait_for_function("""() => {
        const button = document.querySelector('#exportAsr'), r = button.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button;
    }""")
    assert ticked_channels(page) == ["M1"]
    default, _ = export("exportAsr", "M1")["M1"]
    page.wait_for_function("""() => {
        const text = document.querySelector('#exportSaid').textContent;
        return ['VDR-ASR_', 'Ctrl+S', '儲存案件', '同名 SRT'].every(x => text.includes(x));
    }""")
    assert page.evaluate("""() => {
        const rect = sel => document.querySelector(sel).getBoundingClientRect();
        const message = rect('#exportSaid'), status = rect('#exportJob'), body = rect('.sheet-body'), button = rect('#exportAsr');
        return (status.right <= message.left || status.bottom <= message.top) &&
            button.top >= body.top - 1 && button.bottom <= body.bottom + 1;
    }"""), "The download hint, duration and export button must all stay readable"
    page.set_viewport_size(viewport)
    assert default["source_start_utc"] == "2030-01-01T08:00:00.000Z" and default["source_end_utc"] == "2030-01-01T08:02:00.000Z"
    tick_channels(page, "M1", "V1")
    page.locator("#exportEnd").fill("2030-01-01 16:00:08")
    export("exportAsr", "M1")  # V1 is quiet until the tenth second.
    page.locator("#exportStart").fill("2030-01-01 16:00:20")
    page.locator("#exportEnd").fill("2030-01-01 16:00:53")
    compact = export("exportAsr", "M1", "V1")
    plain = export("exportRange", "M1", "V1")
    assert "同名 SRT" not in page.locator("#exportSaid").inner_text()
    page.locator("#exportOptions > summary").click()
    for ch, (receipt, pcm) in compact.items():
        original, source = plain[ch]
        assert receipt["recording_id"] == original["recording_id"] and receipt["content_id"] == original["content_id"]
        assert receipt["source_start_utc"] == "2030-01-01T08:00:20.000Z" and receipt["source_end_utc"] == "2030-01-01T08:00:53.000Z"
        mapping = receipt["time_map"]
        assert mapping["sample_rate"] == SAMPLE.RATE and 0 < 2 * mapping["output_samples"] == len(pcm) < len(source), mapping
        assert pcm == b"".join(source[2 * a:2 * b] for a, b in mapping["intervals"]), mapping

    # V1 speaks at 24 and 50 s. The name chooses V1 and its map even though M1 is selected and a newer WAV exists.
    radio = compact["V1"][0]
    spans = [(20 + a / SAMPLE.RATE, 20 + b / SAMPLE.RATE) for a, b in radio["time_map"]["intervals"]]
    (first, cut), (resume, last) = spans
    assert 20 < first < 24 and 27 < cut < resume < 50 and last == 53, spans
    second = resume - (cut - first)  # offset after the join
    srt = (b"1\n00:00:01,000 --> 00:00:02,000\nFirst\n\n"
           b"2\n00:00:03,000 --> 00:00:06,000\nAcross\n\n"
           b"3\n00:00:06,500 --> 00:00:07,500\nSecond\n\n"
           b"4\n00:00:09,000 --> 00:00:10,000\nPast the WAV\n")
    page.locator("#importOptions > summary").click()
    page.locator("#imSrt").set_input_files({"name": radio["audio_file"][:-4] + ".srt", "mimeType": "text/plain", "buffer": srt})
    page.locator("#srtImportPanel").wait_for(state="visible")
    assert page.locator("#srtImportChannel").input_value() == "V1"
    assert radio["audio_file"] in page.locator("#srtImportOrigin option:checked").inner_text()
    assert page.locator("#srtImportApply").is_disabled() and not page.locator("#srtWithin").is_checked()
    page.locator("#srtWithin").check()
    page.locator("#srtImportApply").click()
    page.locator("#srtImportPanel").wait_for(state="hidden")
    enable_virtual_project_file(page)
    saved = save_project(page)
    assert radio in saved["extra"]["transcription_exports"]
    lines = saved["state"]["V1"]
    assert [line["text"] for line in lines] == ["First", "Across", "Second"], lines
    expected = [(first + 1, first + 2), (first + 3, second + 6), (second + 6.5, second + 7.5)]
    for line, (start, end) in zip(lines, expected):
        assert abs(line["start"] - start) < 0.001 and abs(line["end"] - end) < 0.001, line
    assert [line.get("timing_review", {}).get("reason") for line in lines] == [None, "srt_join", None], lines
    # #603: review just the two pieces, including the shortened first and last, from the original recording.
    listen = page.locator("#edJoin")
    page.locator(f"#edlist .er[data-id='{lines[0]['id']}'] .tx").click()
    assert listen.is_hidden()
    page.locator("#nextReview").click()
    assert listen.is_visible() and "連聽 2 段" in listen.inner_text()
    page.evaluate("""() => {
        const player = __vdrReview.player;
        window.__asrSeeks = [];
        player.addEventListener('timeupdate', e => {
            if (e.reason === 'jump') __asrSeeks.push(player.currentTime);
        });
    }""")
    listen.click()
    page.wait_for_function("() => __asrSeeks.length >= 2 && __vdrReview.player.paused", timeout=20000)
    jumps, stop = page.evaluate("[__asrSeeks, __vdrReview.player.currentTime]")
    assert len(jumps) == 2 and abs(jumps[0] - expected[1][0]) < .12 and abs(jumps[1] - resume) < .12, jumps
    assert abs(stop - expected[1][1]) < .5, stop
    assert listen.is_visible() and "連聽 2 段" in listen.inner_text()
    assert save_project(page, previous=1)["state"] == saved["state"]
    # A review can legitimately keep both endpoints. Confirm explicitly without inventing a timing change.
    page.locator(f"#edlist .er[data-id='{lines[1]['id']}'] .tx").click()
    page.locator("#edConfirm").click()
    assert listen.is_hidden()
    confirmed = save_project(page, previous=2)["state"]["V1"][1]
    assert "timing_review" not in confirmed and confirmed["st"] == 1
    assert confirmed["timing_origin"]["resolution"] == "time_confirmed_in_editor"
    assert (confirmed["start"], confirmed["end"]) == (lines[1]["start"], lines[1]["end"])
    page.locator("#edundo").click()
    check_review_play(page, lines, resume)
    return {"source_seconds": spans, "lines": [[c["start"], c["end"]] for c in lines]}


def check_review_play(page, lines: list, resume: float) -> None:
    """#605: one start, one decision per line. A cut needs both pieces and explicit timing approval."""
    def stopped(index, seeks):
        page.wait_for_function("n => __asrSeeks.length >= n && __vdrReview.player.paused", arg=seeks, timeout=20000)
        jumps, stop = page.evaluate("[__asrSeeks, __vdrReview.player.currentTime]")
        assert len(jumps) == seeks and abs(stop - lines[index]["end"]) < .5, (jumps, stop)
        assert page.locator(".er.act .tx").input_value() == lines[index]["text"]
        assert page.evaluate("document.activeElement === document.querySelector('.er.act .tx')")
        assert page.locator("#edlist .est.new").count() == len(lines) - index
        return jumps

    page.locator(f"#edlist .er[data-id='{lines[0]['id']}'] .tx").click()
    page.evaluate("__asrSeeks.length = 0")
    review = page.locator("#reviewPlay")
    review.click()
    stopped(0, 1)
    page.locator(".er.act .tx").fill("Edited")
    assert page.locator(".er.act .est.new").is_visible()
    page.keyboard.down("Enter")
    page.keyboard.down("Enter")  # auto-repeat cannot accept a second line
    page.keyboard.up("Enter")
    jumps = stopped(1, 3)
    assert abs(jumps[1] - lines[1]["start"]) < .12 and abs(jumps[2] - resume) < .12, jumps
    assert page.locator("#edJoin").is_visible()
    page.locator("#edConfirm").click()
    stopped(2, 4)
    page.keyboard.press("Enter")
    assert review.is_hidden() and page.locator("#nextReview").is_hidden()
    assert page.evaluate("__vdrReview.player.paused && document.activeElement === document.querySelector('#edcompose')")
    saved = save_project(page, previous=3)["state"]["V1"]
    assert [c["text"] for c in saved] == ["Edited", "Across", "Second"]
    assert all(c["st"] == 1 and "timing_review" not in c for c in saved)
    assert [(c["start"], c["end"]) for c in saved] == [(c["start"], c["end"]) for c in lines]


def check_steady(page, t0: int) -> dict:
    """What is redrawn while playing keeps its elements: a press that spans a change is still a click (#217)."""
    seek(page, t0 + 20_000)
    if page.locator("#eventDetails").evaluate("n => n.open"):
        page.locator("#toolDock [data-tab=event]").click()
    assert not page.locator("#eventDetails").evaluate("n => n.open")
    page.evaluate("window.__kept = [...document.querySelectorAll('#shipNow > *')]")
    alerts = page.locator("#shipNow .alerts")
    before, place = page.locator("#shipNow").inner_text(), alerts.bounding_box()
    alerts.hover()
    page.mouse.down()
    page.evaluate("t => { __vdrReview.player.currentTime = t; }", 28)
    page.wait_for_function("b => document.getElementById('shipNow').innerText !== b", arg=before)
    assert alerts.bounding_box() == place, (place, alerts.bounding_box())  # only the position changes in this stretch
    page.mouse.up()
    page.wait_for_function("document.getElementById('eventDetails').open")
    # No alarm is active at this moment: the count opens the table with all of them.
    assert page.locator("#alarmList").is_visible() and not page.locator("#alarmNow").is_checked() and page.locator("#alarmList tbody tr").count() == 1
    page.locator("#eventBy [data-by=time]").click()
    kept = page.evaluate("[__kept.filter(e => e.isConnected).length, __kept.length]")
    assert kept[0] == kept[1] > 3, kept
    page.locator("#toolDock [data-tab=event]").click()
    # The alert button keeps its place while the values before it get longer and shorter (#227).
    shown, places, heights = set(), set(), set()
    for second in (1, 8, 20, 34, 50, 70, 100):
        seek(page, t0 + second * 1000)
        page.wait_for_timeout(120)
        shown.add(page.locator("#shipNow").inner_text())
        heights.add(page.locator("#shipNow").evaluate("e => e.offsetHeight"))
        # From the right end of the row, so that it does not matter where the values wrap with the fonts at hand.
        places.add(page.evaluate("() => { const e = document.querySelector('#shipNow'); return Math.round(e.getBoundingClientRect().right - e.querySelector('.alerts').getBoundingClientRect().right); }"))
    # And what lies below the row does not move.
    assert len(shown) > 1 and places == {0} and len(heights) == 1, (len(shown), places, heights)
    return {"kept": kept[0], "states": len(shown)}


def check_night(page) -> dict:
    """Night colours: a dark page whose texts stay readable, untouched radar pictures, and the same page again by day (#157)."""
    sheets = "[...document.querySelectorAll('head > style')].map(s => s.textContent).join('')"
    settled = "document.getAnimations().every(a => a.playState !== 'running')"  # a row's background fades for 0.15 s
    page.wait_for_function(settled)
    before, day = page.evaluate(sheets), page.evaluate(CONTRAST_JS)
    page.locator("#nightMode").click()
    page.wait_for_function(settled)
    night = page.evaluate(CONTRAST_JS)
    assert day["page"] > 0.7 and night["page"] < 0.03 and night["texts"] > 60 and not day["low"] and not night["low"], (day, night)
    assert page.locator("#nightMode").get_attribute("aria-pressed") == "true" and page.evaluate("localStorage.getItem('vdrreview:night')") == "1"
    assert page.evaluate("(() => { for (let e = document.querySelector('.radar-unit img'); e; e = e.parentElement) if (getComputedStyle(e).filter !== 'none') return false; return true; })()")
    page.locator("#nightMode").click()
    assert page.evaluate(sheets) == before and page.evaluate("localStorage.getItem('vdrreview:night')") is None
    return {"texts": night["texts"], "background": round(night["page"], 4)}


def choose_among_two(browser, html: Path, folder: Path, scratch: Path) -> dict:
    """A folder with two copies of the sample: both are listed, either opens, and the choice can be changed (#57)."""
    case = scratch / "Case"
    for name in ("SampleA", "SampleB"):
        shutil.copytree(folder, case / name)
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    listed = "document.querySelectorAll('#dirsum [data-source]').length===2"
    try:
        page.locator("#fdir").set_input_files(str(case))
        page.wait_for_function(listed, timeout=120000)
        result["listed"] = page.locator("#dirsum [data-source]").all_inner_texts()
        assert result["listed"] == ["FURUNO · Case/SampleA", "FURUNO · Case/SampleB"], result["listed"]
        assert page.locator("#loadbtn").is_disabled(), "nothing to load before a recording is chosen"
        page.locator("#dirsum [data-source='1']").click()
        wait_until(page, lambda: page.locator("#sourceSwitch").is_visible()
                   and page.locator("#dirsum").get_attribute("aria-busy") is None, "second copy indexed", timeout=600)
        assert "Case/SampleB" in page.locator("#dirsum").inner_text()
        assert not page.locator("#loadbtn").is_disabled()
        page.locator("#sourceSwitch").click()
        page.wait_for_function(listed, timeout=30000)
        assert page.locator("#loadbtn").is_disabled(), "choosing again starts over"
        page.locator("#dirsum [data-source='0']").click()
        wait_until(page, lambda: page.locator("#sourceSwitch").is_visible(), "first copy chosen", timeout=600)
        summary = finish_load(page)
        assert "Case/SampleA" in summary and "FURUNO" in summary, summary[:400]
        result["channels"] = [c["name"] for c in diagnostic(page)["channels"]]
        assert len(result["channels"]) == 2, result["channels"]
        result["asr"] = check_asr(page)
        assert len(evidence["downloads"]) == 4, evidence["downloads"]
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert_map_only_network(evidence)
        result["ok"] = True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


CASE_FILE_JS = """text => {
  window.asked = 0; window.written = [];
  const file = {name: 'SYNTHETIC.vdr.json', getFile: async () => new File([text], 'SYNTHETIC.vdr.json'),
    createWritable: async () => ({write: async blob => { written.push(await blob.text()); }, close: async () => {}})};
  window.showOpenFilePicker = async () => [file];
  window.showSaveFilePicker = async () => { asked++; return file; };
}"""


def carry_on(browser, html: Path, folder: Path) -> dict:
    """#330: typing goes on after a jump, lines of a channel not heard are announced, a line on a second channel can be
    split on its waveform, a clip takes times without a date, and after a reload the case file is simply gone on with."""
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    rows, others = page.locator("#edlist .tx"), page.locator("#edOthers")
    texts = lambda: rows.evaluate_all("list => list.map(e => e.value)")
    focused = "document.activeElement?.id"

    def line(channel, clock, words):
        page.locator("#ch").select_option(channel)
        page.locator("#go").fill(clock)
        page.locator("#go").press("Enter")
        page.wait_for_function("t => document.getElementById('clock').textContent.startsWith(t)", arg=clock)
        assert page.evaluate(focused) == "edcompose", page.evaluate(focused)
        page.keyboard.type(words)
        page.keyboard.press("Enter")

    try:
        page.set_viewport_size({"width": 1366, "height": 768})
        page.locator("#fdir").set_input_files(str(folder))
        page.locator("#loadbtn:enabled").wait_for()
        page.locator("#cname").evaluate("n => { n.closest('details').open = true; }")
        page.locator("#cname").fill("SYNTHETIC CASE")
        finish_load(page)
        page.locator("#sessionDetails > summary").click()
        assert page.locator("#sessionName").inner_text() == "匯出名稱 · SYNTHETIC CASE"
        assert SAMPLE.OWN_NAME in page.locator("#sessionShip").inner_text()
        page.keyboard.press("Escape")
        enable_virtual_project_file(page)
        line("M1", "16:00:17", "Midships")
        line("V1", "16:00:51", "Pushing full holding there")
        assert texts() == ["Pushing full holding there"] and others.inner_text() == "一起聽 M1 駕駛台（1 句）", (texts(), others.inner_text())
        page.locator("#ch").select_option("M1")
        others.click()
        page.wait_for_function("document.querySelectorAll('#edlist .tx').length === 2")
        assert others.is_hidden() and texts() == ["Midships", "Pushing full holding there"], texts()
        assert page.locator("#soundState").inner_text() == "＋1 聲道" and page.locator("#soundChannels input:checked").count() == 2

        # The line belongs to V1 while M1 is the channel chosen; a click on the waveform of V1 says where to split.
        set_editmode(page, True)
        page.locator("#toolDock [data-tab=wave]").click()
        rows.nth(1).click()
        rows.nth(1).evaluate("e => e.setSelectionRange(12, 12)")
        page.locator("#edtool [data-a=split]").click()
        page.wait_for_function("document.getElementById('edsave').textContent.includes('建議切點')")
        start, end = (float(m) * 60 + float(s) for m, s in (page.locator(i).input_value().split(":") for i in ("#ts", "#te")))
        shown = [int(m) * 60 + float(s) for m, s in re.findall(r"16:(\d\d):(\d\d\.\d+)", page.locator("#edwaveRange").inner_text())]
        assert len(shown) == 2 and shown[0] <= start < end <= shown[1], (start, end, shown)
        wave = page.locator(".wave-canvas[data-channel=V1]")
        cut = start + (end - start) * 0.7
        wave.click(position={"x": wave.bounding_box()["width"] * (cut - shown[0]) / (shown[1] - shown[0]), "y": 20})
        page.wait_for_function("document.getElementById('ch').value === 'V1'")
        page.locator("#edtool [data-a=split]").click()
        page.wait_for_function("document.querySelectorAll('#edlist .tx').length === 3")
        assert texts() == ["Midships", "Pushing full", "holding there"], texts()

        # A clip: times without a date, and the reason when they will not do.
        open_part(page)
        told = "text => document.getElementById('exportstatus').textContent.includes(text)"
        for begin, reason in (("16:00:40", "結束晚於開始"), ("soon", "看不懂這個時間")):
            page.locator("#exportStart").fill(begin)
            page.locator("#exportEnd").fill("16:00:30")
            page.locator("#exportRange").click()
            page.wait_for_function(told, arg=reason)
        assert page.evaluate(focused) == "exportStart", page.evaluate(focused)
        page.locator("#exportOptions > summary").click()

        # After a reload the lines come from the browser's own copy. Opening the case file asks nothing, and saving goes to it.
        saved = save_project(page)
        # It opens on the channel and at the time where the last visit stopped, and does not play by itself.
        page.locator("#ch").select_option("V1")
        page.locator("#go").fill("16:00:51")
        page.locator("#go").press("Enter")
        page.wait_for_function("document.getElementById('clock').textContent.startsWith('16:00:51')")
        page.reload()
        page.locator("#fdir").set_input_files(str(folder))
        finish_load(page)
        page.wait_for_function("document.getElementById('clock').textContent.startsWith('16:00:51')")
        assert page.evaluate("[document.getElementById('ch').value, __vdrReview.player.channel, __vdrReview.player.paused]") == ["V1", "V1", True]
        page.locator("#ch").select_option("M1")
        assert others.is_visible() and texts() + [others.inner_text()] == ["Midships", "一起聽 V1 無線電（2 句）"], (texts(), others.inner_text())
        page.evaluate(CASE_FILE_JS, json.dumps(saved, ensure_ascii=False))
        page.locator("#loadP").click()
        page.wait_for_function("document.getElementById('edsave').textContent.includes('已開啟主檔')")
        dirty = "document.getElementById('saveP').classList.contains('dirty')"
        assert page.locator("#projectImportPanel").is_hidden() and not page.evaluate(dirty)
        line("M1", "16:01:00", "Stop engine")
        assert page.evaluate(dirty)
        page.locator("#saveP").click()
        page.wait_for_function("written.length === 1")
        assert page.evaluate("asked") == 0 and page.evaluate("JSON.parse(written[0]).state.M1.map(c => c.text)") == ["Midships", "Stop engine"]
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        result["lines"], result["ok"] = texts(), True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


def add_ais_on_the_map(browser, html: Path, scratch: Path) -> dict:
    """A recording without other ships says so on the map and takes an AIS file there, without loading again (#131)."""
    # The generator keeps the files it made, so it needs an empty store as well as no targets.
    with mock.patch.multiple(SAMPLE, TARGETS=(), _FILES={}):
        folder = SAMPLE.write_folder(scratch / "no-ais")
    # Position and static reports (types 1, 3 and 5) are gone; the buoy and the base station stay, and are not ships.
    assert not any(re.search(rb"!AIVDM,\d,1,\d*,A,[135]", file.read_bytes()) for file in folder.glob("serial*")), "the folder still has other ships"
    rows = ["timestamp_utc,mmsi,name,latitude,longitude,sog,cog,heading"]
    rows += [f"2030-01-01T08:{s // 60:02d}:{s % 60:02d}Z,200000199,SYNTHETIC CSV ONE,{20.507 + s * 2e-5:.5f},{135.508 - s * 2e-5:.5f},9.5,300,301"
             for s in range(0, SAMPLE.BLOCKS * SAMPLE.BLOCK_S + 1, 10)]
    good, bad = scratch / "ais.csv", scratch / "not-ais.csv"
    good.write_text("\n".join(rows) + "\n", encoding="utf-8")
    bad.write_text("nothing,here\n1,2\n", encoding="utf-8")
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        assert not page.locator("#extraData").evaluate("n => n.open"), "optional data starts folded"
        page.locator("#fdir").set_input_files(str(folder))
        finish_load(page)
        seek(page, SAMPLE.T0 * 1000 + 60_000)
        note, ships = page.locator("#aisNote"), page.locator("#other option")
        assert note.is_visible() and "載入時段沒有他船 AIS" in note.inner_text() and ships.count() == 1, note.inner_text()
        # The map saved as a picture says it as well.
        page.evaluate("() => { const real = CanvasRenderingContext2D.prototype.fillText; window.__written = ''; CanvasRenderingContext2D.prototype.fillText = function (text, ...at) { __written += text; return real.call(this, text, ...at); }; }")
        with page.expect_download():
            page.locator("#mapSave").click()
        assert "載入時段沒有他船AIS" in page.evaluate("__written.replace(/ /g, '')"), page.evaluate("__written")
        with page.expect_file_chooser() as chooser:
            note.get_by_role("button", name="加入 AIS 檔").click()
        chooser.value.set_files(str(bad))
        page.wait_for_function("document.getElementById('aisNote').innerText.includes('讀不出船位資料')", timeout=20000)
        page.locator("#fcsvAdd").set_input_files(str(good))
        page.wait_for_function("document.getElementById('aisNote').hidden", timeout=20000)
        names = ships.all_text_contents()
        assert len(names) == 2 and "SYNTHETIC CSV ONE" in names[1] and "GateHouse" in names[1], names
        page.wait_for_function("document.querySelectorAll('.ais-pin').length === 1", timeout=20000)
        result.update(ships=names[1:], ok=not evidence["page_errors"])
        assert_map_only_network(evidence)
    finally:
        context.close()
    return result


def explain_no_recording(browser, html: Path, scratch: Path) -> dict:
    """Folders with no recording say what they hold and list the layouts read (#58). Placeholder bytes only."""
    cases = {
        "archive": {"export.zip": b"PK", "notes.txt": b"x"},
        "audio": {"mic1.wav": b"RIFF", "mic2.wav": b"RIFF", "vhf.mp3": b"ID3"},
        "logs": {f"Ship{k}/Log/202601010800/L0000000.log": b"\0" * 64 for k in "AB"},
    }
    expected = {"archive": "壓縮檔", "audio": "一般音檔", "logs": "航行 Log"}
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        for name, files in cases.items():
            folder = scratch / "why" / name
            for rel, data in files.items():
                (folder / rel).parent.mkdir(parents=True, exist_ok=True)
                (folder / rel).write_bytes(data)
            page.locator("#fdir").set_input_files(str(folder))
            wait_until(page, lambda: page.locator("#dirsum").is_visible() and page.locator("#dirsum").get_attribute("aria-busy") is None
                       and "JCY-1900" in page.locator("#dirsum").inner_text(), name, timeout=120)
            text = page.locator("#dirsum").inner_text()
            assert "找不到 VDR 錄音" in text and expected[name] in text and "個檔案" in text, text
            assert "多份 VDR" not in text and page.locator("#loadbtn").is_disabled(), text
            result[name] = text.splitlines()[1]
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert_map_only_network(evidence)
        result["ok"] = True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--zip", type=Path, help="check this published sample ZIP instead of a freshly generated folder")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-sample")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out) as scratch:
        if args.zip:
            with zipfile.ZipFile(args.zip) as archive:
                archive.extractall(scratch)
            folder = Path(scratch) / SAMPLE.ZIP_ROOT / SAMPLE.FOLDER
        else:
            folder = SAMPLE.write_folder(Path(scratch))
        from playwright.sync_api import sync_playwright
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True,
                                                 args=["--mute-audio"], timeout=30000)
            try:
                result = verify(browser, args.html, folder)
                choice = choose_among_two(browser, args.html, folder, Path(scratch))
                carried = carry_on(browser, args.html, folder)
                why = explain_no_recording(browser, args.html, Path(scratch))
                first = first_visit(browser, args.html)
                added = add_ais_on_the_map(browser, args.html, Path(scratch))
                manual = manual_opens_offline(browser, args.html)
            finally:
                browser.close()
    emit("done", sample=result, choose=choice, carried=carried, why=why, first=first, added=added, manual=manual)
    return 0 if result.get("ok") and choice.get("ok") and carried.get("ok") and why.get("ok") and first.get("ok") and added.get("ok") and manual.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
