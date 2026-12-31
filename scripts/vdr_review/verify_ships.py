"""Opt-in Chrome/Edge check of AIS files opened without a recording, on invented ships only.

The files are written here: three ships in the open sea, a base station and a buoy, with rows of particulars that have
no position and the headings again in between, as a raw data export has them. Nothing may reach the network.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta
import json
import math
from pathlib import Path
import sys
import traceback
import zipfile

from verify_longform import BROWSERS, ROOT, emit, open_page

HEAD = "Base station time stamp,MMSI,Ship name,Latitude,Longitude,Course over ground,Speed over ground,AIS Message ID,IMO,Callsign,Heading,Size A,Size B,Size C,Size D"
ALPHA, BRAVO, CHARLIE = "200000201", "200000202", "200000203"
LAT, LON, SECONDS, MEET = 20.5, 135.5, 1200, 600
LOCALES = {"en": "Source: AIS", "ja": "データ：AIS", "zh-CN": "数据来源：AIS", "zh-TW": "資料來源：AIS"}
SIZES = ((1366, 768), (1280, 720), (1920, 1080), (2560, 1440), (820, 900))


def row(second: float, mmsi: str, kind: int, *, north=None, east=None, cog="", sog="", name="", imo="", callsign="", heading="", size=("", "", "", "")) -> str:
    """One row; the place in nautical miles from the middle."""
    time = (datetime(2030, 1, 1, 8) + timedelta(seconds=second)).strftime("%d %b %Y %H:%M:%S CST")
    lat, lon = ("", "") if north is None else (f"{LAT + north / 60:.6f}", f"{LON + east / 60 / math.cos(math.radians(LAT)):.6f}")
    return ",".join(map(str, (time, mmsi, name, lat, lon, cog, sog, kind, imo, callsign, heading, *size)))


def write_files(folder: Path) -> list[str]:
    """ALPHA goes north at 8 kn. BRAVO crosses 0.1 NM ahead of her from west to east at 6 kn, ten minutes after the start, and sends no heading from then on. CHARLIE lies still.
    Two reports of ALPHA are there once more: one without her speed, one with another speed."""
    folder.mkdir(parents=True, exist_ok=True)
    ahead = 8 * MEET / 3600 + 0.1
    alpha = [row(5, ALPHA, 5, name="SYNTHETIC ALPHA", imo=9000001, callsign="SYNA", size=(60, 20, 8, 8))]
    others = [row(6, BRAVO, 24, name="SYNTHETIC BRAVO"), row(7, BRAVO, 24, callsign="SYNB", size=(20, 10, 3, 3)), row(8, CHARLIE, 24, name="SYNTHETIC CHARLIE")]
    for s in range(0, SECONDS + 1, 10):
        alpha.append(row(s, ALPHA, 1, north=8 * s / 3600, east=0, cog=0, sog=8, heading=0))
        others.append(row(s, BRAVO, 1, north=ahead, east=6 * (s - MEET) / 3600, cog=90, sog=6, heading=90 if s <= MEET else ""))
    for s in range(0, SECONDS + 1, 180):
        others.append(row(s, CHARLIE, 18, north=1, east=1.5, cog=360, sog=0, heading=511))
        others.append(row(s + 3, "2000001", 4, north=3, east=3))
        others.append(row(s + 4, "992000001", 21, north=2, east=-1))
    others.insert(200, HEAD)
    others += [row(20, ALPHA, 1, north=8 * 20 / 3600, east=0, cog=0, heading=0), row(40, ALPHA, 1, north=8 * 40 / 3600, east=0, cog=0, sog=9, heading=0)]
    one, two = folder / "SYNTHETIC-alpha.csv", folder / "SYNTHETIC-others.zip"
    one.write_text("\n".join([HEAD, *alpha]), encoding="utf-8")
    with zipfile.ZipFile(two, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("SYNTHETIC-others.csv", "\r\n".join([HEAD, *others]))
    return [str(one), str(two)]


def table(page) -> list[dict]:
    """The rows of the table, each by the names of its columns."""
    return page.evaluate("""() => {const keys=[...document.querySelectorAll('#targetList th')].map(x=>x.dataset.k);
      return [...document.querySelectorAll('#targetList tbody tr')].map(r=>({id:r.dataset.mmsi,marks:r.className,...Object.fromEntries([...r.cells].map((c,i)=>[keys[i],c.textContent]))}));}""")


def seconds(page) -> int:
    """The clock of the page as seconds after eight."""
    hours, minutes, rest = page.locator("#clock").inner_text().split(":")
    return (int(hours) - 8) * 3600 + int(minutes) * 60 + int(rest)


def choose(page, mmsi: str) -> None:
    page.locator(f'#targetList tr[data-mmsi="{mmsi}"] button').click()


def open_ships(page, files: list[str]) -> dict:
    page.locator("#aisAlone").set_input_files(files)
    page.wait_for_function("!document.querySelector('#loadbtn').disabled")
    whole = page.locator("#winsum").inner_text()
    assert "2030-01-01 08:00:00" in whole and "2030-01-01 08:20:00" in whole, whole
    summary = page.locator("#dirsum").inner_text()
    assert "3 艘船" in summary and "略過" not in summary and "1 筆重複的報位內容不同" in summary, summary
    page.locator("#evt").fill("08:10")
    page.locator("#evt").press("Tab")
    page.locator("#span").select_option("10")
    page.locator("#loadbtn").click()
    page.wait_for_function("!!window.__vdrReview")
    return {"summary": summary, "whole": whole}


def check_screen(page) -> dict:
    """What there is without a recording, and the numbers for two ships whose way is known."""
    assert page.locator("#sessioninfo").inner_text().startswith("資料來源：AIS")
    assert seconds(page) == MEET, "It begins at the time of the accident"
    shown = page.evaluate("ids => ids.filter(id => document.getElementById(id).checkVisibility())",
                          ["map", "targetList", "playbtn", "edrate", "seek", "seekmap", "go", "findShip", "nightMode", "openManual", "changeSource", "ch", "soundBox",
                           "playMode", "mark", "layoutMenu", "edpanel", "radarDetails", "waveDetails", "eventDetails", "conningDetails", "navigationDetails", "rawDetails", "shipNow"])
    assert shown == ["map", "targetList", "playbtn", "edrate", "seek", "seekmap", "go", "findShip", "nightMode", "openManual", "changeSource"], shown
    names = [r["name"] for r in table(page)]
    assert names == ["SYNTHETIC ALPHA", "SYNTHETIC BRAVO", "SYNTHETIC CHARLIE"], names
    page.locator("#findShip").fill("synb")
    assert [r["id"] for r in table(page)] == [BRAVO]
    choose(page, BRAVO)
    assert page.locator("#findShip").input_value() == "" and [r["id"] for r in table(page)] == [ALPHA, CHARLIE], "What was typed for her does not hide the others"
    aside = page.evaluate("""() => {const pane=document.querySelector('#targetDetails .tool-scroll'),cell=document.querySelector('#targetList tbody td');pane.scrollLeft=9999;
      return {moved:pane.scrollLeft,name:cell.getBoundingClientRect().left-pane.getBoundingClientRect().left};}""")
    assert aside["moved"] > 0 and 0 <= aside["name"] <= 12, aside       # the names stay in sight
    page.locator("#changeOwn").click()
    assert page.evaluate("document.querySelector('#targetDetails .tool-scroll').scrollLeft") == 0 and len(table(page)) == 3
    choose(page, ALPHA)
    own = page.locator("#fleetOwn").inner_text()
    assert all(part in own for part in ("SYNTHETIC ALPHA", ALPHA, "SOG 8.0 kn", "COG 0°", "HDG 0°")), own
    rows = {r["id"]: r for r in table(page)}
    assert list(rows) == [BRAVO, CHARLIE], rows
    bravo = rows[BRAVO]
    # 0.1 NM right ahead, crossing at 6 kn a ship that does 8: closest after 29 s at 0.06 NM.
    assert (bravo["range"], bravo["cpa"], bravo["tcpa"], bravo["sog"], bravo["callsign"]) == ("0.10", "0.060", "00:29", "6.0", "SYNB"), bravo
    assert "close" in bravo["marks"] and bravo["hull"] == "122"       # 185 m less 60 m of her own bow and 3 m of the other side
    choose(page, BRAVO)
    assert "chosen" in table(page)[0]["marks"] and page.locator(".other-label").inner_text() == "SYNTHETIC BRAVO"
    page.locator('[data-mode="period"]').click()
    page.wait_for_function("document.querySelector('#targetList tbody tr')?.cells.length > 5")
    nearest = {r["id"]: r for r in table(page)}[BRAVO]
    assert nearest["at"].startswith("08:10:") and float(nearest["range"]) < 0.07 and nearest["hull"].startswith("依 COG 推估 "), nearest
    page.locator('[data-mode="now"]').click()
    return {"own": own, "bravo": bravo, "nearest": nearest}


def check_playing(page) -> dict:
    """Twenty times as fast as it was; the steps, the keys and the place typed in."""
    page.locator("#playbtn").click()
    page.wait_for_timeout(1500)
    page.locator("#playbtn").click()
    after = seconds(page) - MEET
    assert 20 <= after <= 90, after
    still = seconds(page)
    page.wait_for_timeout(400)
    assert seconds(page) == still, "It stands still when it is paused"
    page.locator("#go").fill("08:05:05")
    page.locator("#gobtn").click()
    assert seconds(page) == 305
    # Halfway between two reports the ship is halfway between her places.
    lat = page.evaluate("window.__vdrReview.ship.getLatLng().lat")
    assert abs(lat - (LAT + 8 * 305 / 3600 / 60)) < 2e-6, lat
    page.keyboard.press("Alt+ArrowRight")
    assert seconds(page) == 315
    page.locator("#playbackBar [data-j]").first.click()
    assert seconds(page) == 255
    page.locator("#edrate").select_option("120")
    page.locator("#go").fill("08:19:30")
    page.locator("#gobtn").click()
    page.locator("#playbtn").click()
    page.wait_for_function("window.__vdrReview.player.paused")
    assert seconds(page) == SECONDS, "It stops at the end of the period"
    return {"after_1500_ms": after}


def check_languages(page) -> dict:
    texts = {}
    for locale, source in LOCALES.items():
        page.locator("#uiLanguage").select_option(locale)
        texts[locale] = page.evaluate("""() => [...document.querySelectorAll('#sessioninfo,#changeSource,#changeOwn,#mapInterp,#targetNote,#playbtn,#targetList th')].map(x=>x.textContent.trim())""")
        assert texts[locale][0].startswith(source), texts[locale]
        assert all(texts[locale]) and not any(text.startswith(("ui.", "appui.", "map.", "targets.")) for text in texts[locale]), texts[locale]
    return texts


def check_sizes(page) -> dict:
    """The map and the table fill the window side by side, or one above the other in a narrow one, and nothing is wider than the window."""
    found = {}
    for width, height in SIZES:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(150)
        found[f"{width}x{height}"] = box = page.evaluate("""() => {const of=id=>{const r=document.getElementById(id).getBoundingClientRect();return [r.left,r.top,r.right,r.bottom].map(Math.round);};
          return {map:of('mapPanel'),table:of('targetDetails'),over:document.documentElement.scrollWidth-innerWidth};}""")
        left, table_box = box["map"], box["table"]
        assert box["over"] <= 0 and left[2] - left[0] > 300 and left[3] - left[1] > 250, box
        assert left[2] <= table_box[0] and table_box[2] <= width and max(left[3], table_box[3]) <= height if width >= 900 else left[3] <= table_box[1], box
    page.set_viewport_size({"width": 1440, "height": 1000})
    return found


def check_drop(page, files: list[str]) -> dict:
    """The same files dropped on the first page, after going back to it."""
    page.evaluate("window.__vdrReview.stale = true")
    page.locator("#changeSource").click()
    page.wait_for_function("!window.__vdrReview && !!document.querySelector('#loadpane') && !document.querySelector('#loadpane').hidden")
    data = [[Path(name).name, list(Path(name).read_bytes())] for name in files]
    page.evaluate("""files => {const dt=new DataTransfer();for(const [name,bytes] of files)dt.items.add(new File([new Uint8Array(bytes)],name));
      for(const kind of ['dragover','drop'])document.querySelector('#loadpane').dispatchEvent(new DragEvent(kind,{dataTransfer:dt,bubbles:true,cancelable:true}));}""", data)
    page.wait_for_function("!document.querySelector('#loadbtn').disabled")
    summary = page.locator("#dirsum").inner_text()
    assert "2 個檔案" in summary and "3 艘船" in summary, summary
    return {"summary": summary}


def run(browser, html: Path, files: list[str]) -> dict:
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        result["opened"] = open_ships(page, files)
        result["screen"] = check_screen(page)
        result["playing"] = check_playing(page)
        result["languages"] = check_languages(page)
        result["sizes"] = check_sizes(page)
        result["dropped"] = check_drop(page, files)
        assert not evidence["page_errors"] and not evidence["console_errors"], evidence
        assert not evidence["network_requests"], evidence["network_requests"]
        result["ok"] = True
    except Exception as error:
        result["failure"] = type(error).__name__ + ": " + str(error)
        result["traceback"] = traceback.format_exc()
    finally:
        result["evidence"] = evidence
        context.close()
    return result


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    out = args.out or ROOT / "output" / "playwright" / "vdr-ships" / args.browser
    files = write_files(out / "SYNTHETIC_SHIPS")
    emit("ships_check_started", browser=args.browser)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True, args=["--mute-audio"], timeout=30000)
        result = {"browser": args.browser, "browser_version": browser.version, "real_evidence_opened": False, **run(browser, args.html, files)}
        browser.close()
    destination = out / (args.browser + "_ships_result.json")
    destination.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    emit("complete", ok=result["ok"], result=str(destination), failure=result.get("failure"))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
