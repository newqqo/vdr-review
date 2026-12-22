"""Exercise the resizable file:// workspace in an offline, disposable browser profile."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import tempfile

import sample_export as SAMPLE
from smoke_browser import load_folder, png
from verify_furuno import finish_load
from verify_longform import (BROWSERS, ROOT, START, TAIPEI, enable_virtual_project_file,
                             reveal_control, seek)
from verify_workbench import (create_layout_fixture, current_project, layout_project,
                              transcript_space, upload_project, validate_transcript_space)


def add_screen(folder: Path) -> None:
    """One synthetic legacy radar still, placed at the beginning of the GPS track."""
    visual = folder / "Visual" / START.strftime("%Y%m%d%H%M")
    visual.mkdir(parents=True)
    image = png(96, 64, (23, 73, 87))
    head = bytearray(32)
    head[:12] = b"VoyageDtRec "
    head[12:18] = bytes([START.year - 1900, START.month, START.day, START.hour, 0, 0])
    head[26:30] = (len(image) + 2).to_bytes(4, "big")
    head[30:] = b"\r\n"
    (visual / "R_000000.dat").write_bytes(head + image + b"\r\n")


def rects(page, *ids):
    return page.evaluate("""ids=>Object.fromEntries(ids.map(id=>{
      const r=document.getElementById(id).getBoundingClientRect();
      return [id,[r.left,r.top,r.width,r.height]];
    }))""", ids)


def drag(page, name, dx, dy):
    bar = page.locator("#" + name)
    box = bar.bounding_box()
    assert box and box["width"] and box["height"], name
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=5)
    page.mouse.up()
    assert not bar.evaluate("e=>e.classList.contains('dragging')")


LIST_GEOMETRY = "(()=>{const r=document.getElementById('edlist').getBoundingClientRect();return [r.top,r.height]})()"


def map_space(page, width: int) -> dict:
    """An open tool leaves the map room, every wave track fits, and map messages float over the map (#9)."""
    page.locator("#waveDetails > summary").click()
    page.locator("#waveDetails .tool-window").wait_for()
    page.wait_for_function("document.querySelector('#edwaves').style.getPropertyValue('--wave-h')")
    page.wait_for_timeout(200)
    geometry = page.evaluate("""() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const scroll = box('#waveDetails .tool-scroll'), tabs = [...document.querySelectorAll('#toolDock > .tool:not([hidden]) > summary, #dockActions')];
      return {map: Math.round(box('#map').height), tool: Math.round(scroll.height),
        tabRows: new Set(tabs.map(e => Math.round(e.getBoundingClientRect().top))).size,
        tracksFit: [...document.querySelectorAll('.wave-canvas')].every(c => c.getBoundingClientRect().bottom <= scroll.bottom + 1),
        track: document.querySelector('#edwaves').style.getPropertyValue('--wave-h'),
        scale: [...document.querySelectorAll('#map .map-scale .leaflet-control-scale-line')].map(e => e.textContent),
        gridLabels: document.querySelectorAll('#map .grat-label').length}; }""")
    assert geometry["tabRows"] == 1 and geometry["tracksFit"], geometry
    assert geometry["map"] >= (290 if width < 1600 else 380), geometry
    assert len(geometry["scale"]) == 2 and geometry["scale"][0].endswith(" NM"), geometry
    assert geometry["gridLabels"] > 0, "Without a basemap the map draws labelled grid lines"
    # A map message appears over the map without changing its size.
    page.evaluate("document.querySelector('#mapstatus').textContent='SYNTHETIC map message'")
    page.wait_for_timeout(100)
    assert round(page.locator("#map").bounding_box()["height"]) == geometry["map"]
    page.evaluate("document.querySelector('#mapstatus').textContent=''")
    # Pin and close act on the open tool from the end of the tab row.
    page.locator("#dockPin").click()
    assert page.locator("#dockPin").get_attribute("aria-pressed") == "true" and "pinned" in page.locator("#waveDetails").get_attribute("class")
    page.locator("#streamDetails > summary").click()
    page.locator("#toolDock.paired").wait_for()
    page.locator("#dockPin").click()
    page.locator("#toolDock:not(.paired)").wait_for()
    assert page.locator("#toolDock .tool[open]").evaluate_all("ds=>ds.map(d=>d.id)") == ["streamDetails"]
    page.locator("#dockClose").click()
    page.wait_for_function("!document.querySelector('#toolDock .tool[open]')")
    return geometry


def panel_states(page) -> dict:
    """Selecting a line or opening an option must not move or shrink the transcript list (#8)."""
    page.evaluate("document.activeElement?.blur?.()")
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    states = {"default": page.evaluate(LIST_GEOMETRY)}
    rows = page.locator("#edlist .tx")
    # Focus selects a line the way the keyboard does, without starting playback.
    rows.nth(1).evaluate("e=>e.focus()")
    page.wait_for_function("document.querySelector('#edlist .er.act > #edtool:not(.off)')")
    states["selected"] = page.evaluate(LIST_GEOMETRY)
    for name in ("viewOptions", "speakerOptions", "advancedOptions"):
        page.locator(f"#{name} > summary").click()
        assert page.locator("details.popover[open]").evaluate_all("ds=>ds.map(d=>d.id)") == [name]
        states[name] = page.evaluate(LIST_GEOMETRY)
    page.locator("#editmode").check()
    page.locator("#advancedOptions > summary").click()
    assert page.locator("details.popover[open]").count() == 0
    assert page.locator("#edstrip").is_visible()
    states["advanced"] = page.evaluate(LIST_GEOMETRY)
    reveal_control(page, "#editmode")
    page.locator("#editmode").uncheck()
    page.mouse.click(5, 5)  # a click elsewhere closes the open option
    assert page.locator("details.popover[open]").count() == 0
    top, height = states["default"]
    assert all(abs(v[0] - top) < .5 for v in states.values()), states
    assert all(abs(v[1] - height) < .5 for k, v in states.items() if k != "advanced"), states
    # The strip moves to the typing area; the list gives up height at the bottom only.
    assert height - 70 < states["advanced"][1] < height, states
    # When the toolbar leaves a line above, the newly selected line stays where it was.
    page.evaluate("""()=>{const l=document.getElementById('edlist'),r=l.querySelectorAll('.er')[3];
      l.scrollTop+=r.getBoundingClientRect().top-l.getBoundingClientRect().top-4}""")
    rows.nth(3).evaluate("e=>e.focus()")
    page.wait_for_function("document.querySelector('#edlist .er.act')?.dataset.id===document.querySelectorAll('#edlist .er')[3].dataset.id")
    target = page.locator("#edlist .er").nth(5)
    before = target.bounding_box()["y"]
    rows.nth(5).evaluate("e=>e.focus()")
    page.wait_for_function("document.querySelectorAll('#edlist .er')[5].querySelector('#edtool')")
    states["selected_line_moved"] = target.bounding_box()["y"] - before
    assert abs(states["selected_line_moved"]) < 1, states
    assert page.locator("#edlist .er .etime").first.bounding_box()["height"] >= 24
    page.evaluate("document.activeElement?.blur?.()")
    return states


def radar_zoom(page) -> dict:
    """#13: zoom, move and play without leaving the enlarged screen."""
    stage = page.locator("#radarStage")
    assert page.evaluate("document.activeElement.id") == "radarStage"
    assert page.locator("#radarSwitch").is_hidden(), "one screen needs no previous/next"
    zoom = lambda: page.evaluate("""() => [document.getElementById('radarZoomFit').textContent,
      document.getElementById('radarBig').style.transform]""")
    box = lambda: page.evaluate("""() => { const r = document.getElementById('radarBig').getBoundingClientRect();
      return [r.left, r.top, r.width, r.height]; }""")
    plain = box()
    # #25: a small screen (96 x 64 here) is shown at a usable size, not its own pixels.
    least = page.evaluate("Math.min(innerHeight*0.6, innerHeight*0.96-96)")
    assert plain[3] >= least - 1, (plain, least)
    page.locator("#radarZoomIn").click()
    assert zoom()[0] == "150%", zoom()
    s = stage.bounding_box()
    x, y = s["x"] + s["width"] / 2, s["y"] + s["height"] / 2
    page.mouse.move(x, y)
    page.mouse.wheel(0, -100)
    page.wait_for_function("document.getElementById('radarZoomFit').textContent === '188%'")
    zoomed = box()
    assert abs(zoomed[2] - plain[2] * 1.875) < 1, (plain, zoomed)
    page.mouse.down()
    page.mouse.move(x - 20, y - 10, steps=4)
    page.mouse.up()
    dragged = box()
    assert abs(dragged[0] - zoomed[0] + 20) < 1.5 and abs(dragged[1] - zoomed[1] + 10) < 1.5, (zoomed, dragged)
    # The zoomed image never leaves a gap inside its own frame.
    # Release well outside the image: the view stays open.
    page.mouse.move(x, y)
    # Far enough to reach the edges of the enlarged image, released outside the dialog.
    page.mouse.down(); page.mouse.move(x + 600, y + 300, steps=4); page.mouse.up()
    assert page.locator("#radarDialog").is_visible(), "a drag released outside closed the view"
    edge = box()
    assert abs(edge[0] - plain[0]) < 1.5 and abs(edge[1] - plain[1]) < 1.5, (plain, edge)
    stage.focus()
    page.keyboard.press("0")
    assert zoom() == ["100%", ""], zoom()
    page.keyboard.press("=")
    assert zoom()[0] == "150%"
    before = box()
    page.keyboard.press("ArrowLeft")
    assert box()[0] > before[0] + 1, "ArrowLeft looks further left"
    stage.dblclick()
    assert zoom() == ["100%", ""], "double-click resets the zoom"
    stage.dblclick()
    assert zoom()[0] == "200%", "double-click zooms in from the fitted size"
    page.keyboard.press("-")
    page.keyboard.press("-")
    assert zoom() == ["100%", ""], zoom()
    # Playing and stepping from the dialog are checked in verify_furuno.py; here they would change the project bytes compared below.
    clock = page.locator("#radarBigClock").inner_text()
    assert clock and clock == page.locator("#clock").inner_text(), (clock, page.locator("#clock").inner_text())
    return {"zoomed": [round(v) for v in zoomed], "dragged": [round(v) for v in dragged], "clock": clock}


def map_collapse(page) -> dict:
    """#13: the screens can take the whole left column while the map is hidden."""
    row = rects(page, "mapRow", "radarDetails")
    count = page.locator("#radarCount")
    assert count.inner_text() == "1" and count.get_attribute("title") == page.evaluate("VDRI18n.t('appui.radar.sourceCount',{count:1})")
    button = page.locator("#mapCollapse")
    button.click()
    hidden = rects(page, "mapRow", "radarDetails")
    assert page.locator("#map").is_hidden() and button.get_attribute("aria-pressed") == "true"
    assert button.inner_text().strip() == "顯示地圖", button.inner_text()
    assert hidden["radarDetails"][2] > row["radarDetails"][2] + 100 and hidden["radarDetails"][2] >= hidden["mapRow"][2] - 2, (row, hidden)
    button.click()
    assert page.locator("#map").is_visible() and button.get_attribute("aria-pressed") == "false"
    page.wait_for_function("document.getElementById('map').clientWidth > 100")
    return {"radar_width": [round(row["radarDetails"][2]), round(hidden["radarDetails"][2])]}


def title_rows(page) -> dict:
    """The transcript title, progress and save buttons stay on one line in every language."""
    rows = {}
    for locale in ("en", "ja", "zh-CN", "zh-TW"):
        page.locator("#uiLanguage").select_option(locale)
        rows[locale] = page.evaluate("""()=>{const mid=e=>{const r=e.getBoundingClientRect();return r.top+r.height/2};
          const h=document.querySelector('.edtitle h2'),save=document.getElementById('saveP'),load=document.getElementById('loadP');
          // Loose text beside the title (such as a stray "<") would show on screen.
          const loose=[...document.querySelector('.edtitle').childNodes].filter(n=>n.nodeType===3&&n.textContent.trim()).map(n=>n.textContent);
          return {offset:Math.max(Math.abs(mid(h)-mid(save)),Math.abs(mid(h)-mid(load))),title:h.textContent===VDRI18n.t('review.title'),loose}}""")
    assert all(v["offset"] < 8 and v["title"] and not v["loose"] for v in rows.values()), rows
    return {locale: v["offset"] for locale, v in rows.items()}


def small_fixes(page, browser, html: Path, folder: Path) -> dict:
    """#25: filter line, table time buttons, seek-bar keys, chart labels, empty-list hint and incident-time formats."""
    out = {}
    t = lambda key, params=None: page.evaluate("([k,p])=>VDRI18n.t(k,p||undefined)", [key, params])
    rows = lambda: page.locator("#edlist .er").count()
    total, note, query = rows(), page.locator("#edFilterNote"), page.locator("#edq")
    assert note.is_hidden()
    reveal_control(page, "#edq")
    query.fill("05")
    note.wait_for()
    shown = rows()
    assert 0 < shown < total and page.locator("#edFilterShown").inner_text() == t("ui.filterShown", {"shown": shown, "total": total})
    page.keyboard.press("Escape")
    assert page.locator("#viewOptions").evaluate("d=>!d.open") and note.is_visible(), "The line stays after the menu closes"
    reveal_control(page, "#edq")
    query.fill("SYNTHETIC-NO-MATCH")
    page.locator("#edlist .empty").wait_for()
    assert page.locator("#edFilterShown").inner_text() == t("ui.filterShown", {"shown": 0, "total": total})
    page.keyboard.press("Escape")  # the open menu covers the top of the list, as designed
    page.locator("#edClearFilter").click()
    assert note.is_hidden() and query.input_value() == "" and rows() == total
    assert page.evaluate("document.activeElement===document.querySelector('#viewOptions > summary')")
    page.evaluate("document.getElementById('viewOptions').open=false")
    out["filter"] = {"shown": shown, "total": total}
    # Time buttons in the event table are at least 24 px tall.
    page.locator("#eventDetails > summary").click()
    page.locator("#eventList .etime").first.wait_for()
    heights = page.locator("#eventList .etime").evaluate_all("bs=>bs.slice(0,8).map(b=>b.getBoundingClientRect().height)")
    assert heights and min(heights) >= 24, heights
    # The chart is drawn at its displayed size, so its 12 px labels are not squeezed.
    page.locator("#navigationDetails > summary").click()
    page.wait_for_function("""()=>{const c=document.getElementById('cv'),r=c.getBoundingClientRect();
      return r.width>0&&Math.abs(c.width-Math.round(r.width*devicePixelRatio))<=1&&Math.abs(c.height-Math.round(r.height*devicePixelRatio))<=1}""")
    out["chart"] = page.evaluate("(()=>{const c=document.getElementById('cv');return [c.width,c.height,devicePixelRatio]})()")
    page.locator("#navigationDetails > summary").click()
    # Seek-bar keys: arrows 1 s, Page Up / Page Down 1 min, Home / End.
    seek(page, 30)
    now = lambda: round(page.evaluate("__vdrReview.player.currentTime"), 1)
    duration = page.evaluate("+document.getElementById('seek').max")
    page.locator("#seek").focus()
    steps = []
    for key in ("ArrowRight", "ArrowLeft", "PageUp", "PageDown", "Home", "End"):
        page.keyboard.press(key)
        steps.append(now())
    assert steps[:5] == [31.0, 30.0, min(90.0, round(duration, 1)), 30.0, 0.0] and abs(steps[5] - duration) < 0.2, (steps, duration)
    out["seek_keys"] = steps
    seek(page, 30)
    # A fresh browser profile: the incident-time hint, then the empty transcript's starting hint.
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", offline=True, viewport={"width": 1366, "height": 768})
    try:
        fresh = context.new_page()
        fresh.goto(html.resolve().as_uri())
        fresh.locator("#basemap").select_option("blank")
        fresh.locator("#fdir").set_input_files(str(folder))
        fresh.wait_for_function("!document.getElementById('loadbtn').disabled")
        fresh.locator("#evt").fill("2301")
        message = fresh.evaluate("VDRI18n.t('core.media.clock')")
        fresh.wait_for_function("m=>document.getElementById('winsum').textContent.includes(m)", arg=message)
        assert "18:43" in message
        fresh.locator("#evt").fill("")
        fresh.locator("#loadbtn").click()
        fresh.locator("#mainpane").wait_for(state="visible", timeout=60000)
        hint = fresh.locator("#edlist .empty").inner_text()
        assert hint == fresh.evaluate("VDRI18n.t('editor.noRecords')") and "Alt+←" in hint, hint
        out["empty_hint"] = hint
    finally:
        context.close()
    return out


def wording(page) -> dict:
    """Jump help and messages, About parts, timeline legend and name, target and text sizes."""
    go, status = page.locator("#go"), page.locator("#playstatus")
    assert go.get_attribute("placeholder") == "YYYY-MM-DD hh:mm:ss" and "2026-01-01 00:10:00" in go.get_attribute("title")
    go.fill("tomorrow")
    page.locator("#gobtn").click()
    unreadable = go.evaluate("e=>[e.validity.customError,e.validationMessage]")
    assert unreadable[0] and unreadable[1].startswith("看不懂這個時間") and status.inner_text() == unreadable[1], unreadable
    go.fill("2000-01-01 00:00:00")
    assert not go.evaluate("e=>e.validity.customError"), "typing clears the message"
    page.locator("#gobtn").click()
    outside = go.evaluate("e=>e.validationMessage")
    assert outside.startswith("這個時間不在本次載入範圍內（") and "～" in outside and status.inner_text() == outside, outside
    go.fill("")
    assert not go.evaluate("e=>e.validity.customError")

    page.locator("#about > summary").click()
    about = page.evaluate("""()=>{const a=document.querySelector('#about'),lic=a.querySelector('details.licences');
      return {heads:[...a.querySelectorAll('h3')].map(h=>h.textContent),open:lic.open,shown:lic.querySelector('pre').checkVisibility(),
        links:[...a.querySelectorAll('a[href]')].map(x=>[x.getAttribute('href'),x.target,x.rel])}}""")
    assert about["heads"] == ["使用須知", "操作說明", "授權與第三方元件"] and not about["open"] and not about["shown"], about
    assert about["links"] == [["https://github.com/newqqo/vdr-review/blob/main/scripts/vdr_review/GUIDE.md", "_blank", "noopener noreferrer"]], about
    page.locator("#about > summary").click()

    legend, seek = page.locator("#seekLegend"), page.locator("#seekmap")
    assert legend.is_visible() and seek.get_attribute("role") == "img" and seek.get_attribute("aria-label") == "時間軸概覽"
    legend.locator("summary").click()
    items = legend.locator("li").all_inner_texts()
    assert items == ["已核", "未核", "部分不明", "無法辨識", "缺段", "數位輸入", "警報等事件", "車鐘・操舵"], items
    x, y, w, h = legend.locator("ul").evaluate("e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}")
    viewport = page.viewport_size
    assert x >= 0 and y >= 0 and x + w <= viewport["width"] and y + h <= viewport["height"], (x, y, w, h)
    page.locator("#playelapsed").click()
    assert not legend.evaluate("e=>e.open"), "a click elsewhere closes the legend"

    sizes = page.evaluate("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect();
      const small=[...document.querySelectorAll('body *')].filter(e=>e.checkVisibility()&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())
        &&parseFloat(getComputedStyle(e).fontSize)<12).map(e=>(e.id||e.className||e.parentElement.className)+' '+getComputedStyle(e).fontSize);
      return {badge:r('#tcbtn').height,seek:r('#seek').height,
        boxes:[...document.querySelectorAll('input[type=checkbox]')].filter(e=>e.checkVisibility()).map(e=>Math.min(e.getBoundingClientRect().width,e.getBoundingClientRect().height)),
        small:[...new Set(small)]}}""")
    assert sizes["badge"] >= 24 and sizes["seek"] >= 24 and sizes["boxes"] and min(sizes["boxes"]) >= 16, sizes
    assert all("grat-label" in s for s in sizes["small"]), sizes  # only the map's grid labels are smaller than 12 px
    return sizes


LINE_IN_VIEW = """n=>{const l=document.getElementById('edlist'),key='合成字幕 '+String(n).padStart(2,'0');
  const r=[...l.querySelectorAll('.er')].find(r=>r.querySelector('.tx')?.value.startsWith(key));if(!r)return false;
  const b=l.getBoundingClientRect(),i=r.getBoundingClientRect();return i.top>=b.top-2&&i.top<=b.bottom-24}"""


def map_follow(page) -> dict:
    """#24: moving the map by hand stops following; the interpolation note is a small badge."""
    center = "(()=>{const c=__vdrReview.map.getCenter();return [c.lat,c.lng]})()"
    ship = "(()=>{const d=document.querySelector('#map').dataset;return [Number(d.shipLat),Number(d.shipLon)]})()"
    # Leaflet pans in whole pixels, so "centred" means the ship is within 2 px of the map's middle.
    centred = f"""(()=>{{const m=__vdrReview.map,p=m.latLngToContainerPoint({ship});
      return p.distanceTo(m.getSize().divideBy(2))<2}})()"""
    follow, back = page.locator("#follow"), page.locator("#backToShip")
    if not follow.is_checked():
        follow.check()
    assert back.is_hidden()
    box = page.locator("#map").bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 140, y + 60, steps=8)
    page.mouse.up()
    assert not follow.is_checked() and back.is_visible()
    moved = page.evaluate(center)
    seek(page, 41)
    after = page.evaluate(center)
    assert abs(after[0] - moved[0]) < 1e-9 and abs(after[1] - moved[1]) < 1e-9, "Playback must not pull the map back"
    back.click()
    assert follow.is_checked() and back.is_hidden()
    page.wait_for_function(centred)
    page.locator("#map").focus()
    page.keyboard.press("ArrowLeft")
    assert not follow.is_checked() and back.is_visible()
    follow.check()
    assert back.is_hidden()
    page.wait_for_function(centred)
    # Between two fixes the position is interpolated: a badge, not an announced message.
    seek(page, 41.5)
    page.wait_for_function("document.querySelector('#map').dataset.interpolated==='true'")
    badge = page.locator("#mapInterp")
    assert badge.is_visible() and page.locator("#mapstatus").is_hidden()
    labels = badge.evaluate("e=>({name:e.getAttribute('aria-label'),title:e.title,text:e.textContent,want:VDRI18n.t('map.interpolatedHint'),short:VDRI18n.t('map.interpolated')})")
    assert labels["name"] == labels["title"] == labels["want"] and labels["text"] == labels["short"], labels
    overlap = page.evaluate("""()=>{const b=document.querySelector('#mapInterp').getBoundingClientRect();
      return [...document.querySelectorAll('#map .leaflet-control-scale')].some(s=>{const r=s.getBoundingClientRect();
        return b.left<r.right&&r.left<b.right&&b.top<r.bottom&&r.top<b.bottom})}""")
    assert not overlap, "The interpolation badge stays clear of the scale"
    return {"badge": badge.bounding_box(), "labels": labels}


def list_follow(page) -> dict:
    """The list follows seeks and playback, also while typing, and offers a way back (#21)."""
    player = "__vdrReview.player"
    page.evaluate(player + ".pause()")
    page.evaluate("document.activeElement?.blur?.()")
    scroll_top = lambda: page.locator("#edlist").evaluate("e=>e.scrollTop")
    back = page.locator("#edBackToPlay")
    # Line n starts at 3 + 5 (n - 1) seconds; a seek while paused brings it into view.
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    seek(page, 79)
    page.wait_for_function(LINE_IN_VIEW, arg=16)
    assert back.is_hidden()
    # Playback follows while the typing box has focus.
    seek(page, 57.4)
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    page.locator("#edcompose").focus()
    page.evaluate(player + ".play()")
    page.wait_for_function(player + ".currentTime>=58.4", timeout=30000)
    page.wait_for_function(LINE_IN_VIEW, arg=12)
    page.evaluate(player + ".pause()")
    assert page.locator("#edcompose").input_value() == ""
    # A line being edited is never scrolled away; the way back appears instead.
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    page.locator("#edlist .tx").first.evaluate("e=>e.focus()")
    page.wait_for_timeout(100)
    top = scroll_top()
    seek(page, 79)
    page.wait_for_timeout(300)
    assert scroll_top() == top, "The list moved under a line being edited"
    assert back.is_visible() and back.get_attribute("data-dir") == "down"
    # Scrolling by hand pauses following until the button is pressed.
    page.evaluate("document.activeElement?.blur?.()")
    page.locator("#edlist").dispatch_event("wheel")
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    page.evaluate(player + ".play()")
    page.wait_for_function(player + ".currentTime>=83.4", timeout=30000)
    page.evaluate(player + ".pause()")
    page.wait_for_timeout(300)
    assert scroll_top() == 0, "Following resumed after a manual scroll"
    assert back.is_visible()
    box = back.bounding_box()
    assert box["height"] >= 24, box
    back.click()
    page.wait_for_function(LINE_IN_VIEW, arg=17)
    page.wait_for_function("document.getElementById('edBackToPlay').hidden")
    return {"seek_paused": 16, "typing_box_playback": 12, "editing_kept": True, "manual_scroll_back": 17}


def laptop_height(page):
    """#23: on laptop screens the compact list, a shorter header, one play-bar row and an enlarged tool."""
    out = {}
    page.set_viewport_size({"width": 1366, "height": 900})
    page.wait_for_function("!document.getElementById('edcompact').checked && !document.getElementById('edlist').classList.contains('compact')")
    page.set_viewport_size({"width": 1366, "height": 768})
    page.wait_for_function("document.getElementById('edcompact').checked && document.getElementById('edlist').classList.contains('compact')")
    for w, h in ((1366, 768), (1280, 720)):
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_function("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect();
          return r('.app-header').height<=42 && Math.abs(r('#gobtn').top-r('#playbtn').top)<8}""")
        out[f"{w}x{h}"] = page.evaluate("""()=>({header:Math.round(document.querySelector('.app-header').getBoundingClientRect().height),
          channelTitle:document.getElementById('ch').title})""")
        assert out[f"{w}x{h}"]["channelTitle"], "The narrower channel picker keeps the full name in its tooltip"
    page.set_viewport_size({"width": 1366, "height": 768})
    tool = page.locator("#eventDetails .tool-window")
    page.locator("#eventDetails > summary").click()
    tool.wait_for()
    before = tool.bounding_box()["height"]
    expand = page.locator("#dockExpand")
    assert expand.get_attribute("aria-pressed") == "false" and expand.get_attribute("aria-label")
    expand.click()
    page.wait_for_function("document.getElementById('dockExpand').getAttribute('aria-pressed')==='true'")
    assert not page.locator("#map").is_visible()
    page.wait_for_function("""h=>{const t=document.querySelector('#eventDetails .tool-window').getBoundingClientRect(),
      n=document.getElementById('navigationPane').getBoundingClientRect();
      return t.height>h+150 && t.bottom<=n.bottom+1 && document.documentElement.scrollHeight<=innerHeight+1}""", arg=before)
    out["tool"] = [round(before), round(tool.bounding_box()["height"])]
    expand.click()
    page.locator("#map").wait_for()
    assert expand.get_attribute("aria-pressed") == "false" and abs(tool.bounding_box()["height"] - before) < 2
    expand.click()
    page.locator("#dockClose").click()
    page.locator("#map").wait_for()
    assert "tools-expanded" not in page.locator("#navigationPane").get_attribute("class")
    assert expand.get_attribute("aria-pressed") == "false"
    return out


LAPTOP_JS = """() => {
  const r = e => e.getBoundingClientRect(), dock = document.querySelector('#toolDock');
  const tabs = [...dock.querySelectorAll(':scope > .tool:not([hidden]) > summary'), document.querySelector('#dockActions')];
  const title = document.querySelector('#mapTitle'), waves = [...document.querySelectorAll('#edwaves .wave-canvas')];
  const short = [...document.querySelectorAll('#radarGrid .rs-short')].filter(s => s.checkVisibility());
  return {tabRows: new Set(tabs.map(e => Math.round(r(e).top))).size,
    jumpRow: Math.abs(r(document.querySelector('.jump-time')).top - r(document.querySelector('#playbtn')).top) < 20,
    titleCut: title.scrollWidth > title.clientWidth + 1, titleTip: title.title, titleMode: title.className,
    wavesBottom: Math.max(...waves.map(c => r(c).bottom)), waves: waves.length, height: innerHeight,
    labels: [...document.querySelectorAll('#edwaves .wave-label')].map(l => [l.innerText, Math.round(r(l).height)]),
    shortCaptions: short.map(s => [s.textContent, s.title])};
}"""


LEGEND_JS = """async()=>{const bar=document.querySelector('#playbackBar'),row=bar.querySelector('.shiprow'),legend=document.querySelector('#seekLegend');
  const size=()=>[bar.clientWidth,bar.clientHeight,bar.scrollHeight,Math.round(row.getBoundingClientRect().width)];
  const list=legend.querySelector('ul'),before=size();
  legend.querySelector('summary').click();
  await new Promise(done=>legend.addEventListener('toggle',()=>requestAnimationFrame(done),{once:true}));
  const box=list.getBoundingClientRect(),button=legend.getBoundingClientRect(),after=size();
  const seen=[...list.children].every(li=>{const r=li.getBoundingClientRect();return list.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});
  legend.open=false;
  return {before,after,seen,scrolls:getComputedStyle(bar).overflowY,gap:Math.round(box.top-button.bottom),
    inside:box.left>=0&&box.right<=innerWidth&&box.bottom<=innerHeight}}"""


def laptop_sizes(browser, html: Path, sample: Path) -> dict:
    """#78, on the synthetic sample: in English at 1280x720 and Japanese at 1366x768, with a tool open, the tool tabs
    and their buttons stay on one row, the jump field stays on the first player row, the map title is not cut, every
    waveform is in view with its channel name on one line, and the thumbnails give the short time with the full
    sentence as their tooltip."""
    result = {}
    for locale, width, height, title in (("en", 1280, 720, "AIS & tracks"), ("ja", 1366, 768, "AIS・航跡")):
        context = browser.new_context(locale="zh-TW", timezone_id=TAIPEI, offline=True, viewport={"width": width, "height": height})
        page = context.new_page()
        page.set_default_timeout(60000)
        try:
            page.goto(html.resolve().as_uri())
            page.locator("#uiLanguage").select_option(locale)
            page.locator("#fdir").set_input_files(str(sample))
            finish_load(page)
            page.locator("#radarTabs [data-k='all']").click()
            seek(page, 30)
            page.locator("#waveDetails > summary").click()
            page.wait_for_function("document.querySelectorAll('#edwaves .wave-canvas').length === 2")
            page.wait_for_function("document.querySelectorAll('#radarGrid img:not([hidden])').length === 2")
            v = page.evaluate(LAPTOP_JS)
            assert v["tabRows"] == 1 and v["jumpRow"], (locale, v)
            assert not v["titleCut"] and v["titleTip"] == title, (locale, v)
            assert v["waves"] == 2 and v["wavesBottom"] <= v["height"], (locale, v)
            assert all(h <= 52 for _, h in v["labels"]) and all("Synthetic" not in t for t, _ in v["labels"]), (locale, v)
            assert len(v["shortCaptions"]) == 2 and all(len(s) < len(tip) for s, tip in v["shortCaptions"]), (locale, v)
            result[f"{locale} {width}x{height}"] = {k: v[k] for k in ("titleMode", "labels", "shortCaptions")}
            # #106: at this width the playback bar scrolls when its content is too tall. Opening the legend must not
            # lengthen the bar or move its row, and every line of the legend can be seen.
            page.set_viewport_size({"width": 980, "height": 900})
            page.wait_for_function("getComputedStyle(document.querySelector('#playbackBar')).overflowY === 'auto'")
            legend = page.evaluate(LEGEND_JS)
            assert legend["before"] == legend["after"], (locale, legend)
            assert legend["seen"] and legend["inside"] and 0 <= legend["gap"] <= 6, (locale, legend)
        finally:
            context.close()
    return result


def verify(browser, html: Path, folder: Path, out: Path):
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", offline=True, viewport={"width": 1366, "height": 768})
    errors, network = [], []
    context.on("request", lambda r: network.append(r.url) if r.url.startswith(("http:", "https:")) else None)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.set_default_timeout(15000)
    page.clock.set_fixed_time(START)  # two save operations also have identical saved_at
    result = {}

    def load():
        page.goto(html.resolve().as_uri())
        page.locator("#basemap").select_option("blank")
        load_folder(page, folder)
        page.wait_for_function("window.__vdrReview && !__vdrReview.player.seeking && __vdrReview.player.readyState>0")

    def prefs():
        return page.evaluate("JSON.parse(localStorage.getItem('vdrreview:layout'))")

    def check_default():
        assert page.locator("#viewMode [data-view=both]").get_attribute("aria-pressed") == "true"
        assert page.locator("#toolDock details[open]").count() == 0
        assert page.locator("#edcompose").is_visible() and page.locator("#map").is_visible()
        # #48: the screens start open.
        assert page.locator("#radarDetails").is_visible() and page.locator("#radarDetails").evaluate("e=>e.open")
        # #23: a window 800 px tall or less starts compact until the user chooses.
        short = page.evaluate("matchMedia('(max-height:800px)').matches")
        assert page.locator("#edcompact").is_checked() == short and not page.locator("#editmode").is_checked()
        assert page.evaluate("localStorage.getItem('vdrreview:compact')") is None
        assert page.locator("details.popover[open]").count() == 0

    try:
        load()
        check_default()
        result["laptop"] = laptop_height(page)
        check_default()
        enable_virtual_project_file(page)
        incoming = layout_project(current_project(page))
        upload_project(page, "SYNTHETIC.vdr.json", incoming)
        reveal_control(page, "#projectImportReplace")
        page.locator("#projectImportReplace").click()
        page.wait_for_function("document.querySelectorAll('#edlist .tx').length===18")
        seek(page, 54)
        current_project(page)
        saved = page.evaluate("__longformWrites.at(-1)")
        for width, height in ((1920, 1080), (1280, 720), (1366, 768)):
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_function("document.documentElement.scrollHeight<=innerHeight+1")
            space = transcript_space(page)
            validate_transcript_space(space)
            boxes = rects(page, "map", "playbackBar", "edcompose")
            for x, y, w, h in boxes.values():
                assert x >= 0 and y >= 0 and x + w <= width + 1 and y + h <= height + 1, boxes
            result[f"{width}x{height}"] = space
            if (width, height) != (1280, 720):
                result[f"panel_{width}x{height}"] = panel_states(page)
                result[f"map_{width}x{height}"] = map_space(page, width)
        result["title_rows_1366"] = title_rows(page)
        result["wording"] = wording(page)

        field = page.locator("#edlist .tx").nth(2)
        field.evaluate("e=>{window.originalField=e;e.focus();e.setSelectionRange(2,6)}")
        original = rects(page, "mapRow", "map", "edlist")
        drag(page, "workSplit", 85, 0)
        moved = rects(page, "mapRow", "map", "edlist")
        # The left column gains the width; with the screens open (#48) the map and the screens share it.
        assert moved["mapRow"][2] > original["mapRow"][2] + 65, (original, moved)
        assert moved["map"][2] > original["map"][2] + 20, (original, moved)
        assert moved["edlist"][2] < original["edlist"][2] - 65
        assert page.evaluate("""()=>originalField===document.querySelectorAll('#edlist .tx')[2]
          && originalField.selectionStart===2&&originalField.selectionEnd===6
          && originalField.scrollHeight<=originalField.clientHeight+1""")
        # The summary toggles from the keyboard, and each choice is saved.
        page.locator("#radarDetails > summary").press("Enter")
        page.wait_for_function("JSON.parse(localStorage.getItem('vdrreview:layout'))?.radar===false")
        assert not page.locator("#radarDetails").evaluate("e=>e.open")
        page.locator("#radarDetails > summary").press("Enter")
        page.wait_for_function("JSON.parse(localStorage.getItem('vdrreview:layout'))?.radar===true")
        page.wait_for_function("document.querySelector('#radarGrid img')?.naturalWidth===96")
        radar = page.locator("#radarGrid img")
        radar.press("Enter")
        assert page.locator("#radarDialog").is_visible()
        result["radar_zoom"] = radar_zoom(page)
        page.keyboard.press("Escape")
        assert not page.locator("#radarDialog").is_visible()
        assert page.evaluate("__vdrReview.player.paused")
        radar.click()
        assert page.locator("#radarZoomFit").inner_text() == "100%", "a new view starts at the fitted size"
        page.keyboard.press("Escape")
        result["map_collapse"] = map_collapse(page)
        w = rects(page, "map")["map"][2]
        page.locator("#radarSplit").press("ArrowLeft")
        assert rects(page, "map")["map"][2] < w - 5
        page.locator("#eventDetails > summary").press("Space")
        page.locator("#dockPin").click()
        page.locator("#waveDetails > summary").click()
        page.locator("#toolDock.paired").wait_for()
        assert page.locator("#toolDock .tool-window:visible").count() == 2
        height = rects(page, "map")["map"][3]
        drag(page, "traySplit", 0, -35)
        assert rects(page, "map")["map"][3] < height - 20
        page.locator("#pairSplit").press("ArrowRight")
        assert page.locator("#eventDetails .tool-window").bounding_box()["width"] > page.locator("#waveDetails .tool-window").bounding_box()["width"]
        page.wait_for_function("""()=>{const c=document.querySelector('#edwave');
          return c.clientWidth>100&&c.width===c.clientWidth*2&&__vdrReview.map.getSize().x===document.querySelector('#map').clientWidth}""")
        before = rects(page, "map", "radarGrid", "edcompose", "playbackBar")
        seq = page.locator("#eventList .seqwrap")
        seq.evaluate("e=>e.scrollTop=e.scrollHeight")
        assert seq.evaluate("e=>e.scrollTop>0")
        assert before == rects(page, "map", "radarGrid", "edcompose", "playbackBar")
        assert page.evaluate("scrollY===0 && __vdrReview.player.paused && Math.abs(__vdrReview.player.currentTime-54)<.01"), \
            page.evaluate("[scrollY, __vdrReview.player.paused, __vdrReview.player.currentTime]")
        page.screenshot(path=str(out / "pinned.png"))
        page.locator("#streamDetails > summary").click()
        # Opening a tool closes the previous one in its toggle event, which Chrome fires after the click.
        page.locator("#edwaves").wait_for(state="hidden")
        assert page.locator("#eventDetails .tool-window").is_visible()
        page.locator("#viewMode [data-view=chart]").click()
        assert page.locator("#edpanel").is_hidden() and page.locator("#map").is_visible()
        page.locator("#viewMode [data-view=editor]").click()
        assert page.locator("#navigationPane").is_hidden() and page.locator("#edcompose").is_visible()
        page.locator("#viewMode [data-view=both]").click()
        page.locator("#keyboardHelp > summary").press("Enter")
        assert page.locator("#keyboardHelp .sheet").is_visible()
        page.locator("#keyboardHelp > summary").press("Enter")
        current_project(page)
        assert page.evaluate("__longformWrites.at(-1)") == saved, "Layout changed project bytes"
        # Playback decodes more audio and updates coverage, so this runs after the byte check.
        result["list_follow"] = list_follow(page)
        result["map_follow"] = map_follow(page)
        # Resize the native textarea by its grip and restore the same preference
        # across a fresh load. A narrow viewport must not overwrite the saved height.
        box = page.locator("#edcompose").bounding_box()
        x, y = box["x"] + box["width"] - 4, box["y"] + box["height"] - 4
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y + 104, steps=6)
        page.mouse.up()
        page.wait_for_function("JSON.parse(localStorage.getItem('vdrreview:layout')).composer>110")
        reveal_control(page, "#edcompact")
        assert page.locator("#edcompact").is_checked()  # 1366 x 768 starts compact
        page.locator("#edcompact").uncheck()
        page.locator("#advancedOptions > summary").click()
        page.locator("#editmode").check()
        assert page.locator("details.popover[open]").evaluate_all("ds=>ds.map(d=>d.id)") == ["advancedOptions"]
        page.locator("#advancedOptions > summary").click()
        selected = prefs()
        assert "review" not in selected, "Option popovers are not a saved layout choice"
        assert selected["radar"] and selected["pinned"] == "eventDetails" and selected["active"] == "streamDetails"
        result["saved_layout"] = selected
        load()
        page.locator("#toolDock.paired").wait_for()
        assert "pinned" in page.locator("#eventDetails").get_attribute("class")
        assert page.locator("#dockPin").get_attribute("aria-pressed") == "true"
        page.wait_for_function("document.querySelector('#radarGrid img')?.naturalWidth===96")
        assert page.locator("#streamList").is_visible() and page.locator("#radarGrid img").is_visible()
        assert not page.locator("#edcompact").is_checked() and page.locator("#editmode").is_checked()
        assert page.locator("details.popover[open]").count() == 0 and page.locator("#edstrip").is_visible()
        assert page.locator("#edcompose").bounding_box()["height"] > 110
        assert prefs() == selected and abs(rects(page, "edlist")["edlist"][2] - moved["edlist"][2]) < 1
        page.locator("#workSplit").press("End")
        page.locator("#traySplit").press("Home")
        for w, h in ((1280, 720), (1024, 640)):
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_function("""()=>{
              const get=s=>document.querySelector(s).getBoundingClientRect();
              return document.documentElement.scrollHeight<=innerHeight+1
                && get('.edfoot').bottom<=get('#edpanel').bottom+1 && get('#edlist').height>=139
                && get('#map').height>=110 && get('#radarGrid img').height>=70
                && get('#radarGrid img').bottom<=get('#radarDetails').bottom+1;
            }""")
            assert prefs()["composer"] == selected["composer"]
            assert not page.locator("#edcompact").is_checked(), "The user's choice outlasts the short-window default"
        page.set_viewport_size({"width": 1366, "height": 768})
        assert page.locator("#edlist .tx").count() == 18
        page.locator("#edcompose").fill("Keep this draft")
        drag(page, "workSplit", -36, 0)
        assert page.evaluate("document.activeElement===document.querySelector('#edcompose')")
        page.locator("#waveDetails > summary").click()
        assert page.locator("#edcompose").input_value() == "Keep this draft"
        assert page.locator("#edwaves").is_visible()
        page.locator("#resetLayout").click()
        assert page.locator("#edcompose").input_value() == "Keep this draft"
        assert page.locator("#edcompose").bounding_box()["height"] == box["height"]
        assert page.evaluate("document.activeElement===document.querySelector('#edcompose')")
        page.locator("#edcompose").press("Enter")
        check_default()
        assert not prefs()
        assert page.locator("#basemap").input_value() == "blank"
        assert page.locator("#edlist .tx").count() == 19
        assert page.locator("#edlist .tx").evaluate_all("rows=>rows.filter(e=>e.value==='Keep this draft').length") == 1
        result["small_fixes"] = small_fixes(page, browser, html, folder)
        # #48: closed screens stay closed after a fresh load; Reset layout opens them again.
        page.locator("#radarDetails > summary").click()
        page.wait_for_function("JSON.parse(localStorage.getItem('vdrreview:layout'))?.radar===false")
        load()
        assert page.locator("#radarDetails").is_visible() and not page.locator("#radarDetails").evaluate("e=>e.open")
        page.locator("#resetLayout").click()
        assert page.locator("#radarDetails").evaluate("e=>e.open")
        result["radar_closed_kept"] = True
        page.evaluate("localStorage.setItem('vdrreview:layout','{broken')")
        load()
        check_default()
        page.evaluate("""()=>{const put=Storage.prototype.setItem;
          Storage.prototype.setItem=function(k,v){if(k==='vdrreview:layout')throw new Error('unavailable');return put.call(this,k,v)}}""")
        page.locator("#workSplit").press("ArrowRight")
        assert page.locator("#layoutNotice").inner_text() == page.evaluate("VDRI18n.t('layout.noStore')")
        page.locator("#edcompose").fill("Synthetic offline draft")
        page.locator("#edcompose").press("Enter")
        assert page.locator("#edlist .tx").count() == 20
        assert not errors and not network, (errors, network)
        return result
    except Exception:
        page.screenshot(path=str(out / "failure.png"))
        raise
    finally:
        context.close()


def main():
    from playwright.sync_api import sync_playwright
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "VDR核聽工具.html")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-layout")
    args = parser.parse_args()
    out = args.out / args.browser
    out.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=out) as temp, sync_playwright() as api:
        folder = Path(temp) / "SYNTHETIC"
        create_layout_fixture(folder)
        add_screen(folder)
        browser = api.chromium.launch(executable_path=BROWSERS[args.browser], headless=True, args=["--mute-audio"])
        result = verify(browser, args.html, folder, out)
        result["laptop_sizes"] = laptop_sizes(browser, args.html, SAMPLE.write_folder(Path(temp) / "sample"))
        result.update(ok=True, browser=browser.version)
        browser.close()
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
