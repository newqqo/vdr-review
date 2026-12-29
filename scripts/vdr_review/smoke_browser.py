"""Optional local Chrome/Edge smoke check using synthetic recordings only.

Developer verification, NOT part of the colleague distribution. Requires the
developer's installed Playwright and ffmpeg; never installs either or opens cases.
"""
from __future__ import annotations

import argparse
import base64
from datetime import datetime
import hashlib
import json
import re
import shutil
import struct
import subprocess
import zipfile
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright

from synthetic_charts import POLYGON, WGS84, chart_zip, dbf, sample_layers, shp
from verify_longform import BROWSERS, TAIPEI

ROOT = Path(__file__).resolve().parents[2]


def png(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    """A small solid-colour PNG, so the browser really decodes the synthetic screen images."""
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    rows = b"".join(b"\0" + bytes(rgb) * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def jrc_screen(unit: str, slot: str, recv: str, image: bytes, time: str, source: str, location: str,
               charts: tuple[tuple[str, str, str], ...] = ()) -> bytes:
    """A JCY-1900 Internal_Storage/visual file with synthetic content, in the observed record layout."""
    records = []
    def record(kind: int, body: bytes, stamp: str, sub: bytes = b"\0\0") -> None:
        records.append(b"\xff\xff" + bytes([kind, 0]) + struct.pack(">I", len(body)) + stamp.encode() + unit.encode() + sub + body + b"\0\0\r\n")
    vdri = f"VDRI/1.0\r\nTime: {time}\r\nTime-ms:000\r\nSource: {source}\r\nLocation: {location}\r\n".encode()
    mime = b"image/png\0"
    record(1, image, recv, bytes([int(unit[1]), 0]))
    record(2, struct.pack(">II", 13 + len(mime) + len(vdri), len(image)) + bytes([0, 0, 1, 1, len(mime)]) + mime + vdri, recv)
    record(3, b"identifier=VDRI\r\nidentifier.version=1.0\r\n" + b"".join(
        f"chart.chart{i}={c[0]}\r\nchart.chart{i}.edition={c[1]}\r\nchart.chart{i}.update={c[2]}\r\n".encode() for i, c in enumerate(charts, 1)), recv)
    body = b"".join(records)
    return (b"VoyageDtRec " + slot.encode() + b"\x02\x00\x00\x03" + struct.pack(">I", len(body)) + b"\0" * 6 + b"\r\n"
            + body + b"\0\0\r\n")


def nmea(body: str) -> str:
    checksum = 0
    for ch in body[1:]:
        checksum ^= ord(ch)
    return f"{body}*{checksum:02X}"


def jrc_log(lines: list[tuple[str, int, str]]) -> bytes:
    """A stamped L_ log (observed layout): records of FF FF 01 00, length, 16-digit UTC time, port, 6 unused bytes, sentence."""
    records = b"".join(b"\xff\xff\x01\x00" + struct.pack(">I", len(body)) + stamp.encode() + struct.pack(">H", port) + b"\0" * 6 + body + b"\0\0\r\n"
                       for stamp, port, body in ((stamp, port, (nmea(text) + "\r\n").encode("latin1")) for stamp, port, text in lines))
    return b"VoyageDtRec 2026102309000000" + b"\x01\x00\x00\x00" + struct.pack(">I", len(records)) + b"\0" * 6 + b"\r\n" + records + b"\0\0\r\n"


def jrc_settings(files: dict[str, dict]) -> bytes:
    """A JCY-1900 init/vdrinfo.dat with synthetic settings: one FF FF 01 00 record per packed file (name[32], path[64], content)."""
    records = b""
    for name, content in files.items():
        body = name.encode().ljust(32, b"\0") + ("/conf/" + name).encode().ljust(64, b"\0") + json.dumps(content).encode()
        records += b"\xff\xff\x01\x00" + struct.pack(">I", len(body)) + b"2026102309000000" + b"\x01\x02\0\0" + body + b"\0\0\r\n"
    return b"VoyageDtRec 2026102309000000" + bytes([8, 0, 0, len(files)]) + struct.pack(">I", len(records)) + b"\0" * 6 + b"\r\n" + records + b"\0\0\r\n"


def jrc_events(records: list[tuple[str, int, int, int]]) -> bytes:
    """A JCY-1900 event/event###.evt in the observed layout: header with the first record's time, then 40-byte records
    (FF FF 01 00, 00 00 00 08, 16-digit UTC time, 4 zero bytes, category, code, parameter, 00 00 0D 0A)."""
    body = b"".join(b"\xff\xff\x01\x00" + struct.pack(">I", 8) + stamp.encode() + b"\0" * 4 + struct.pack(">HHI", cat, code, param) + b"\0\0\r\n"
                    for stamp, cat, code, param in records)
    return (b"VoyageDtRec " + records[0][0].encode() + b"\x09").ljust(42, b"\0") + b"\r\n" + body


def jrc_check(stamp: str, records: list[tuple[int, bytes, bytes]]) -> bytes:
    """A JCY-1900 test/<time>/OP_<time>.dat in the observed layout: the settings container with 06 00 and a record count, then
    FF FF <type> 00, length, 16-digit UTC time, a 4-byte item, the payload and 00 00 0D 0A."""
    body = b"".join(b"\xff\xff" + bytes([typ, 0]) + struct.pack(">I", len(payload)) + stamp.encode() + item + payload + b"\0\0\r\n"
                    for typ, item, payload in records)
    return (b"VoyageDtRec " + stamp.encode() + bytes([6, 0]) + struct.pack(">HI", len(records), len(body)) + b"\0" * 6 + b"\r\n"
            + body + b"\0\0\r\n")


def jcy1800_events(records: list[tuple[tuple[int, int, int], int, int, int]]) -> bytes:
    """A JCY-1800 Event/event###.evt in the observed layout: 16-byte records without a header (year - 1900, month, day, hour, minute,
    second, 5 ms steps, 0, category, code, parameter), then unused zero bytes."""
    return b"".join(bytes([2026 - 1900, 10, 23, *clock, 0, 0]) + struct.pack(">HHI", cat, code, param) for clock, cat, code, param in records) + bytes(32)


def jcy1800_settings() -> bytes:
    """A JCY-1800 Init/SysInfo.dat with synthetic content in the observed layout; only the parts the tool reads are filled."""
    b = bytearray(b"\xff" * 199936)
    b[:16] = b"JCY-1800 MCB-02".ljust(16, b"\0")
    for i, (kind, place) in enumerate([(b"1", b"Synthetic console"), (b"1", b"Synthetic table")] + [(b"0", b"")] * 7):
        b[0x980 + 2 * i:0x982 + 2 * i] = kind + b"\0"
        b[0x992 + 32 * i:0x9B2 + 32 * i] = place.ljust(32, b"\0")
    for k in range(32):
        a = 0xFBF + 0x1C0 * k
        b[a:a + 0x1C0] = bytes(0x1C0)
        b[a + 1] = ord("1" if k == 0 else "0")
    b[0xFBF + 0x41:0xFBF + 0x49] = b"??GGA".ljust(8, b"\0")
    b[0xFBF + 0x121:0xFBF + 0x141] = b"Synthetic GPS".ljust(32, b"\0")
    b[0xFBF + 0x141:0xFBF + 0x159] = b"GP-1".ljust(24, b"\0")
    for i, (flag, model) in enumerate([(b"1", b"VHF-1"), (b"0", b""), (b"0", b"")]):   # VHF 1 connected, 2 and 3 not
        b[0xB20 + 2 * i:0xB22 + 2 * i] = flag + b"\0"
        b[0xB26 + 0x40 * i:0xB66 + 0x40 * i] = model.ljust(0x40, b"\0")
    for j in range(2):   # NSK heading and speed entries, not used
        a = 0xFBF + 0x1C0 * 32 + 0x80 * j
        b[a:a + 0x80] = b"\0" + b"0" + bytes(0x7E)
    return bytes(b)


def fixtures(out: Path) -> tuple[Path, Path]:
    old = out / "SYNTHETIC_G726" / "Audio" / "202610230900"
    old.mkdir(parents=True, exist_ok=True)
    for ch, rate in [("A1", 14000), ("C1", 8000)]:
        payload = bytes(rate * 60 * 3 // 8)
        header = bytearray(32)
        header[:12] = b"VoyageDtRec "
        header[26:30] = (len(payload) + 2).to_bytes(4, "big")
        header[30:32] = b"\r\n"
        (old / f"{ch}000000.dat").write_bytes(header + payload + b"\r\n")
    # JCY-1800 layout around the same minute files: a radar image stored at 09:00:15, settings with MIC 1-2 placed, MIC 3 not fitted,
    # and an event log: input 1 lost before the window and back in it, the radar picture lost and acknowledged, and a record of unknown meaning.
    visual = old.parents[1] / "Visual" / "202610230900"
    visual.mkdir(parents=True, exist_ok=True)
    image = png(64, 48, (40, 90, 20))
    head = bytearray(32)
    head[:12] = b"VoyageDtRec "
    head[12:18] = bytes([2026 - 1900, 10, 23, 9, 0, 15])
    head[26:30] = (len(image) + 2).to_bytes(4, "big")
    head[30:32] = b"\r\n"
    (visual / "R_001500.dat").write_bytes(bytes(head) + image + b"\r\n")
    (old.parents[1] / "Init").mkdir(exist_ok=True)
    (old.parents[1] / "Init" / "SysInfo.dat").write_bytes(jcy1800_settings())
    (old.parents[1] / "Event").mkdir(exist_ok=True)
    (old.parents[1] / "Event" / "event000.evt").write_bytes(jcy1800_events([
        ((8, 59, 0), 0x18, 1, 0), ((9, 0, 10), 0x18, 0, 0), ((9, 0, 30), 0x15, 8, 0x12), ((9, 0, 34), 2, 1, 0x7000), ((9, 0, 40), 0x1B, 6, 0)]))
    modern = out / "SYNTHETIC_AAC" / "Internal_Storage" / "audio" / "202610230900"
    modern.mkdir(parents=True, exist_ok=True)
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is required for a valid synthetic AAC smoke fixture")
    for ch, rate in [("A1", 16000), ("C1", 8000)]:
        payload = subprocess.run([ffmpeg, "-v", "error", "-f", "lavfi", "-i",
                                  f"sine=frequency=440:sample_rate={rate}:duration=2",
                                  "-ac", "1", "-c:a", "aac", "-profile:a", "aac_low", "-f", "adts", "-"],
                                 capture_output=True, check=True).stdout
        stamp = b"2026102309000000"
        raw = ((b"VoyageDtRec " + stamp).ljust(44, b"\0") + b"\xff\xff" +
               (b"\x01" if ch[0] == "A" else b"\x02") + b"\0" + len(payload).to_bytes(4, "big") +
               stamp + ch.encode() + b"\0\0" + payload + b"\0\0\r\n\0\0\r\n")
        (modern / f"{ch}_synthetic.dat").write_bytes(raw)
    # Screens: an X-band radar image taken at 09:00:00 and an ECDIS image taken at 09:00:01, each received 16.5 s later.
    visual = modern.parents[1] / "visual" / "202610230900"
    visual.mkdir(parents=True, exist_ok=True)
    (visual / "D1_000000_X.dat").write_bytes(jrc_screen("D1", "2026102309000000", "2026102309001650", png(64, 48, (20, 40, 90)),
                                                        "Fri,23 Oct 2026 09:00:00", "Xband.1", "No.1"))
    (visual / "D4_000000_E.dat").write_bytes(jrc_screen("D4", "2026102309000000", "2026102309001750", png(64, 48, (230, 220, 160)),
                                                        "Fri,23 Oct 2026 09:00:01", "ECDIS.2", "No.4", (("SY000001", "43", "7"),)))
    # Settings: MIC 1 placed at the centre console, MIC 2 not enabled; port 10 is the engine control system.
    init = modern.parents[1] / "init"
    init.mkdir(parents=True, exist_ok=True)
    mic = lambda n, location: {"ArbChNo": n, "Comment": "", "Location": location, "Manufacturer": "", "MicType": "", "Model": "", "SerialNo": ""}
    (init / "vdrinfo.dat").write_bytes(jrc_settings({
        "vdr_audio_static.conf": {"00000502": {"1": {"ArbChNo": 1, "AudioChId": "M1"}, "2": {"ArbChNo": 2, "AudioChId": "M2"}}},
        "vdr_audio_setup.conf": {"00000504": {"1": {"ArbChNo": 1, "Enabled": True}, "2": {"ArbChNo": 2, "Enabled": False}}, "00000505": {"1": mic(1, "Centre console")}},
        "vdr_sensor_setup.conf": {"00000204": {"a": {"Comment": "", "Equipment": "Engine Control", "Manufacturer": "", "Model": "EC-1", "SensorId": "0000000A", "SerialNo": "", "Version": ""}}},
        "vdr_system_dynamic.conf": {"00000102": {"SoftDate.MCB": {"Key": "SoftDate.MCB", "Value": "2020010203040500"}}}}))
    # VDR event log: MIC 1 failed its self-test before the window (an alert since then), an input that is not configured was
    # marked lost when the VDR started (not listed), and screen D4 stops inside the window. The VDR was shut down two minutes
    # before and starts again inside the window: the clear of the unconfigured input and an undecoded record in that start-up
    # burst are not listed. npf.log stays unread.
    event = modern.parents[1] / "event"
    event.mkdir(parents=True, exist_ok=True)
    (event / "event000.evt").write_bytes(jrc_events([("2000010100000100", 1, 0x03, 0x2102), ("2026102300021273", 5, 0x01, 0x00040001),
                                                     ("2026102300021277", 1, 0x03, 0x2001), ("2026102308580150", 2, 0x02, 0x20001),
                                                     ("2026102309000100", 1, 0x04, 0x5024), ("2026102309000120", 1, 0x43, 0x2102),
                                                     ("2026102309000130", 7, 0x01, 0x1), ("2026102309000150", 2, 0x01, 0)]))
    # A data check saved inside the window: port 10 judged Good, the fixed medium holding 100 h of the 48 h required.
    check = modern.parents[1] / "test" / "2026102309000150"
    check.mkdir(parents=True, exist_ok=True)
    summary = bytearray(168)
    summary[0:4] = struct.pack("<I", 1); summary[8:24] = b"2026102309000140"; summary[144:160] = b"2026102309000145"; summary[160:164] = struct.pack("<I", 1)
    (check / "OP_2026102309000150.dat").write_bytes(jrc_check("2026102309000150", [
        (1, b"\0" * 4, bytes(summary)), (2, b"\0\x0a\0\0", struct.pack("<II", 1, 0)), (7, b"\x01\x01\0\0", struct.pack("<I", 1) + struct.pack(">III", 1000, 480, 0xffffffff))]))
    (check / "OP_2026102309000150.end").write_bytes(b"VoyageDtRec 2026102309000150")
    (event / "npf.log").write_bytes(b"synthetic system log\n")
    # Log: engine speed and propulsion demand from port 10, an open door from port 19, an AIS text message from port 1.
    log = modern.parents[1] / "log" / "202610230900"
    log.mkdir(parents=True, exist_ok=True)
    # Also a heading from port 2 and one active alert (ALR) from port 3, for the ship-state strip.
    (log / "L_000000.log").write_bytes(jrc_log([("2026102309000000", 2, "$HEHDT,123.4,T"), ("2026102309000010", 10, "$RCRPM,E,0,109.9,,A"), ("2026102309000020", 10, "$RCPRC,,V,110.3,R,,V,,0"),
                                              ("2026102309000030", 19, "$VRDOR,E,A,WT,,000,021,O,,021_Hold_hatch"), ("2026102309000040", 1, "$AITXT,01,01,21,AIS:external DGNSS in use"),
                                              ("2026102309000050", 3, "$IIALR,090000,001,A,V,SYNTHETIC alarm"), ("2026102309000100", 2, "$HEHDT,123.4,T"),
                                              ("2026102309000110", 19, "$PJRCL,VR,1,SYN-01,0,01.00,00.01,A,X0000000000")]))
    return old.parents[1], modern.parents[2]


def load_folder(page, folder: Path) -> None:
    page.locator("#fdir").set_input_files(str(folder))
    page.wait_for_function("!document.getElementById('loadbtn').disabled")
    page.locator("#loadbtn").click()
    page.locator("#mainpane").wait_for(state="visible", timeout=60000)


def check_privacy_controls(browser, html: Path, folder: Path, out: Path) -> dict:
    """No basemap and chart layers before loading, change source, and clearing the browser copies, in a fresh profile."""
    layers = sample_layers()
    charts = out / "SYNTHETIC_CHARTS_SHP.zip"
    charts.write_bytes(chart_zip({k: v for k, v in layers.items() if not k.startswith("channel")}))
    more = out / "SYNTHETIC_FAIRWAYS_SHP.zip"
    # An area without a name around the first light, as in the packages of aids to navigation.
    frame = {"shp": shp(POLYGON, [[[(120.25, 22.50), (120.25, 22.56), (120.35, 22.56), (120.35, 22.50), (120.25, 22.50)]]]),
             "dbf": dbf([("HEIGHT", "N", 8)], [("0",)]), "cpg": "UTF-8", "prj": WGS84}
    more.write_bytes(chart_zip({"light_A_1150918": frame, **{k: v for k, v in layers.items() if k.startswith("channel")}}))
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", viewport={"width": 1440, "height": 1080})
    network, errors = [], []
    context.route("http://**/*", lambda route: (network.append(route.request.url), route.abort()))
    context.route("https://**/*", lambda route: (network.append(route.request.url), route.abort()))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto(html.as_uri())
    assert page.locator("#basemap").input_value() == "blank", "a fresh profile starts without a basemap"
    page.locator("#basemap").select_option("blank")
    page.locator("#extraData > summary").click()
    page.locator("#fchart").set_input_files(str(charts))
    page.wait_for_function("(()=>{const s=document.getElementById('chartsum');return !s.hidden&&!s.hasAttribute('aria-busy');})()")
    summary = page.locator("#chartsum").inner_text()
    assert "已讀取 助導航設施：2 筆" in summary and "已讀取 等深線：2 筆" in summary, summary
    assert "圖資日期（依檔名）：2026-09-18" in summary, summary
    load_folder(page, folder)
    page.wait_for_timeout(1500)
    # Chosen before loading, "no basemap" means the case area is never requested; chart layers are local.
    assert not network, network
    assert page.locator("#map").get_attribute("data-basemap") == "不載入底圖（不連網）"
    overlays = page.locator(".leaflet-control-layers-overlays").inner_text()
    assert "海圖：助導航設施" in overlays and "海圖：等深線" in overlays, overlays
    # More layers can be added after loading, from the navigation section.
    page.locator("#toolDock [data-tab=navigation]").click()
    with page.expect_file_chooser() as chooser:
        page.locator("#fchartAddBtn").click()
    chooser.value.set_files(str(more))
    page.wait_for_function("document.getElementById('chartaddsum').textContent.includes('航道')")
    listed = lambda: page.evaluate("""Object.fromEntries([...document.querySelectorAll('.leaflet-control-layers-overlays label')]
      .map(l=>[l.textContent.trim(),l.querySelector('input').checked]).filter(([name])=>name.startsWith('海圖')))""")
    names = listed()
    assert names == {"海圖：助導航設施": True, "海圖：等深線": True, "海圖：航道": True, "海圖：助導航設施（區）": False}, names
    # The same file again, now from the layer list: nothing is drawn or listed twice.
    drawn = "(()=>{let n=0;__vdrReview.map.eachLayer(()=>n++);return n})()"
    page.locator("#follow").uncheck()
    page.evaluate("__vdrReview.map.setView([22.53,120.30],13,{animate:false})")
    page.wait_for_timeout(300)
    before = page.evaluate(drawn)
    page.locator("#chartaddsum").evaluate("n=>{n.textContent=''}")
    page.locator("#map .leaflet-control-layers-toggle").click()
    with page.expect_file_chooser() as chooser:
        page.locator("#layerChartsBtn").click()
    chooser.value.set_files(str(more))
    page.wait_for_function("document.getElementById('chartaddsum').textContent.includes('航道')")
    assert (listed(), page.evaluate(drawn)) == (names, before), "a file chosen again is drawn once"
    # With the areas shown, the pointer still finds the light inside one.
    page.locator(".leaflet-control-layers-overlays label", has_text="助導航設施（區）").locator("input").check()
    box, at = page.locator("#map").bounding_box(), page.evaluate("(()=>{const p=__vdrReview.map.latLngToContainerPoint([22.53,120.30]);return [p.x,p.y]})()")
    # The open list covers the light in a narrow map: its button closes it.
    page.locator("#map .leaflet-control-layers-toggle").click()
    page.wait_for_function("!document.querySelector('.leaflet-control-layers').classList.contains('leaflet-control-layers-expanded')")
    for dx in (20, 0):
        page.mouse.move(box["x"] + at[0] + dx, box["y"] + at[1] + dx)
        page.wait_for_timeout(200)
    over = page.evaluate("([x,y])=>document.elementFromPoint(x,y).className", [box["x"] + at[0], box["y"] + at[1]])
    tip = page.locator("#map .leaflet-tooltip").all_inner_texts()
    assert len(tip) == 1 and "合成燈塔甲" in tip[0], (tip, over, at, box)
    page.locator("#follow").check()
    page.locator("#toolDock [data-tab=navigation]").click()
    page.locator("#edcompose").fill("SYNTHETIC kept in the browser copy")
    page.locator("#edcompose").press("Enter")
    page.locator("#changeSource").click()
    page.locator("#loadpane").wait_for(state="visible")
    assert page.locator("#basemap").input_value() == "blank", "the basemap choice is remembered"
    page.wait_for_function("document.getElementById('keptLines').textContent.includes('1 句')")  # the start page says that the line is still here
    load_folder(page, folder)
    page.wait_for_function("document.querySelectorAll('#edlist .tx').length===1")
    assert page.locator("#edlist .tx").first.input_value() == "SYNTHETIC kept in the browser copy"
    page.locator("#about > summary").click()
    page.locator("#clearCaches").click()
    # Clearing also reaches IndexedDB, so the message arrives a moment later.
    page.wait_for_function("document.getElementById('cachemsg').textContent.length>0")
    assert page.locator("#cachemsg").inner_text().startswith("已清除 1 份案件暫存和 0 個記住的資料夾；目前開啟的案件")
    page.locator("#changeSource").click()
    page.locator("#loadpane").wait_for(state="visible")
    load_folder(page, folder)
    page.wait_for_timeout(500)
    assert page.locator("#edlist .tx").count() == 0, "a cleared case must not come back"
    assert not network and not errors, (network, errors)
    context.close()
    return {"no_basemap_requests": 0, "chart_layers_offline": True, "basemap_remembered": True,
            "change_source_restores_cache": True, "cleared_cache_not_restored": True}


# A headless browser cannot grant a real folder permission, so the picker returns synthetic folder handles
# built from the fixture's files, and remembered records go to a session-backed store with the same interface
# as IndexedDB. Reads are counted per file to show what an unchanged folder no longer reads.
FAKE_FOLDER = """
(() => {
const FILES = __FILES__, ROOT_NAME = __ROOT__;
window.__reads = []; window.__picks = 0; window.__permissionAsked = 0;
const flags = () => JSON.parse(sessionStorage.getItem('fakeFlags') || '{}');
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
function fileHandle(path, name) {
  return { kind: 'file', name, getFile: async () => {
    const f = new File([bytes(FILES[path])], name, { lastModified: 1700000000000 + (flags().bump === path ? 1000 : 0) }), read = f.arrayBuffer.bind(f);
    f.arrayBuffer = () => { window.__reads.push(path); return read(); };
    return f; } };
}
function dirHandle(prefix, name) {
  const handle = { kind: 'directory', name, id: prefix,
    isSameEntry: async other => other && other.id === prefix,
    queryPermission: async () => flags().granted ? 'granted' : 'prompt',
    requestPermission: async () => { window.__permissionAsked++; return flags().answer || 'granted'; },
    entries: async function* () {
      if (flags().missing) throw new DOMException('gone', 'NotFoundError');
      const seen = new Set();
      for (const path of Object.keys(FILES)) {
        if (!path.startsWith(prefix + '/')) continue;
        const rest = path.slice(prefix.length + 1).split('/');
        if (seen.has(rest[0])) continue; seen.add(rest[0]);
        yield [rest[0], rest.length === 1 ? fileHandle(path, rest[0]) : dirHandle(prefix + '/' + rest[0], rest[0])];
      }
    } };
  return handle;
}
const ROOT = dirHandle(ROOT_NAME, ROOT_NAME);
// A dropped folder in a browser without file system handles: readEntries gives batches, then an empty one (#59).
function dirEntry(prefix, name) {
  return { isFile: false, isDirectory: true, name, createReader() {
    const seen = new Set(), all = [];
    for (const path of Object.keys(FILES)) {
      if (!path.startsWith(prefix + '/')) continue;
      const rest = path.slice(prefix.length + 1).split('/');
      if (seen.has(rest[0])) continue; seen.add(rest[0]);
      all.push(rest.length === 1 ? { isFile: true, isDirectory: false, name: rest[0], file: ok => fileHandle(path, rest[0]).getFile().then(ok) }
        : dirEntry(prefix + '/' + rest[0], rest[0]));
    }
    let at = 0;
    return { readEntries(ok) { setTimeout(() => { ok(all.slice(at, at + 3)); at += 3; }, 0); } };
  } };
}
window.__fakeDir = dirHandle; window.__fakeEntry = dirEntry;
window.showDirectoryPicker = async () => { window.__picks++; if (flags().cancel) throw new DOMException('cancelled', 'AbortError'); return ROOT; };
const load = () => JSON.parse(sessionStorage.getItem('fakeLocal') || '{"folders":{},"indexes":{}}');
const keep = data => sessionStorage.setItem('fakeLocal', JSON.stringify(data));
const KEY = { folders: 'id', indexes: 'key' };
const live = (store, value) => value && store === 'folders' && value.handle ? { ...value, handle: ROOT } : value;
window.VDR_LOCAL_TEST_BACKEND = {
  all: async store => Object.values(load()[store]).map(v => live(store, v)),
  get: async (store, key) => live(store, load()[store][key]),
  put: async (store, value) => { const data = load(); data[store][value[KEY[store]]] = store === 'folders' ? { ...value, handle: value.handle ? 'fake' : null } : value; keep(data); },
  delete: async (store, key) => { const data = load(); delete data[store][key]; keep(data); },
  clear: async store => { const data = load(); data[store] = {}; keep(data); },
};
})();
"""


def check_remembered_choice(browser, html: Path, folder: Path) -> dict:
    """A remembered folder holding two copies of one recording: choose one, continue straight to it, switch (#57)."""
    files = {f"Case/{copy}/" + path.relative_to(folder).as_posix(): base64.b64encode(path.read_bytes()).decode("ascii")
             for copy in ("ShipA", "ShipB") for path in sorted(folder.rglob("*")) if path.is_file()}
    script = FAKE_FOLDER.replace("__FILES__", json.dumps(files)).replace("__ROOT__", json.dumps("Case"))
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", viewport={"width": 1440, "height": 1080})
    context.add_init_script(script)
    network, errors = [], []
    context.route("http://**/*", lambda route: (network.append(route.request.url), route.abort()))
    context.route("https://**/*", lambda route: (network.append(route.request.url), route.abort()))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    settled = "(()=>{const s=document.getElementById('dirsum');return !s.hidden&&!s.hasAttribute('aria-busy');})()"
    stored = lambda: list(page.evaluate("JSON.parse(sessionStorage.getItem('fakeLocal')||'{\"folders\":{}}')")["folders"].values())
    choices = "#dirsum [data-source]"
    try:
        page.goto(html.as_uri())
        page.locator("#basemap").select_option("blank")
        page.locator("#fdirBtn").click()
        page.wait_for_function(settled)
        listed = page.locator(choices).all_inner_texts()
        assert listed == ["JRC · Case/ShipA", "JRC · Case/ShipB"], listed
        page.locator(choices + "[data-source='1']").click()
        page.wait_for_function(settled + "&&!!document.getElementById('sourceSwitch')")
        assert "Case/ShipB" in page.locator("#dirsum").inner_text()
        assert [f.get("source") for f in stored()] == ["jrc\nCase/ShipB"], stored()
        page.locator("#loadbtn").click()
        page.locator("#mainpane").wait_for(state="visible", timeout=60000)
        page.wait_for_timeout(500)

        # Continuing opens the same copy without asking again, from the kept index.
        page.reload()
        page.locator("[data-recent='0']").click()
        page.wait_for_function(settled + "&&!!document.getElementById('sourceSwitch')")
        summary = page.locator("#dirsum").inner_text()
        assert page.locator(choices).count() == 0 and "Case/ShipB" in summary and "沿用" in summary, summary
        assert page.evaluate("window.__reads") == [], page.evaluate("window.__reads")

        # Choosing the other copy is remembered instead.
        page.locator("#sourceSwitch").click()
        page.wait_for_function("document.querySelectorAll('#dirsum [data-source]').length===2")
        page.locator(choices + "[data-source='0']").click()
        page.wait_for_function(settled + "&&!!document.getElementById('sourceSwitch')")
        assert "Case/ShipA" in page.locator("#dirsum").inner_text()
        assert [f.get("source") for f in stored()] == ["jrc\nCase/ShipA"], stored()
        assert not errors and not network, (errors, network)
        return {"listed": listed, "continued": "Case/ShipB", "switched": "Case/ShipA"}
    finally:
        context.close()


DROP = """(spec) => {
  const fire = (type, dataTransfer) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: dataTransfer });
    document.getElementById('dirsum').dispatchEvent(e);
    return e.defaultPrevented;
  };
  if (spec.files) {
    const dt = new DataTransfer();
    for (const name of spec.files) dt.items.add(new File(['placeholder'], name));
    return fire('drop', dt);
  }
  const items = (spec.handles || []).map(([prefix, name]) => ({ kind: 'file', getAsFileSystemHandle: () => Promise.resolve(window.__fakeDir(prefix, name)), webkitGetAsEntry: () => null, getAsFile: () => null }))
    .concat((spec.entries || []).map(([prefix, name]) => ({ kind: 'file', webkitGetAsEntry: () => window.__fakeEntry(prefix, name), getAsFile: () => null })));
  return fire(spec.type || 'drop', { types: ['Files'], dropEffect: 'none', items });
}"""


def check_drop(browser, html: Path, folder: Path) -> dict:
    """Folders dropped on the start screen (#59): remembered with a handle, read without one, several listed, files explained."""
    files = {f"Case/{copy}/" + path.relative_to(folder).as_posix(): base64.b64encode(path.read_bytes()).decode("ascii")
             for copy in ("ShipA", "ShipB") for path in sorted(folder.rglob("*")) if path.is_file()}
    script = FAKE_FOLDER.replace("__FILES__", json.dumps(files)).replace("__ROOT__", json.dumps("Case"))
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", viewport={"width": 1440, "height": 1080})
    context.add_init_script(script)
    network, errors = [], []
    context.route("http://**/*", lambda route: (network.append(route.request.url), route.abort()))
    context.route("https://**/*", lambda route: (network.append(route.request.url), route.abort()))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    settled = "(()=>{const s=document.getElementById('dirsum');return !s.hidden&&!s.hasAttribute('aria-busy');})()"
    remembered = lambda: len(page.evaluate("JSON.parse(sessionStorage.getItem('fakeLocal')||'{\"folders\":{}}')")["folders"])
    drop = lambda **spec: page.evaluate(DROP, spec)
    result = {}
    try:
        page.goto(html.as_uri())
        page.locator("#basemap").select_option("blank")
        # Dragging over the start screen shows where to drop.
        assert drop(type="dragover", handles=[]) is True
        assert page.locator("#loadpane.dropping").count() == 1 and page.locator("#dropHint").is_visible()
        drop(type="dragleave", handles=[])
        assert page.locator("#loadpane.dropping").count() == 0 and page.locator("#dropHint").is_hidden()

        # One folder with a handle (Chrome, Edge): read and remembered like a picked one.
        assert drop(handles=[["Case/ShipB", "ShipB"]]) is True
        page.wait_for_function(settled + "&&!document.getElementById('loadbtn').disabled")
        assert remembered() == 1 and "繼續：ShipB" in page.locator("#recentFolders").text_content()  # the list is folded now
        result["handle"] = page.locator("#dirsum").inner_text().splitlines()[0]

        # Two folders: the list of recordings asks which one (#57); nothing more is remembered.
        drop(handles=[["Case/ShipA", "ShipA"], ["Case/ShipB", "ShipB"]])
        page.wait_for_function("document.querySelectorAll('#dirsum [data-source]').length===2")
        result["several"] = page.locator("#dirsum [data-source]").all_inner_texts()
        assert result["several"] == ["JRC · ShipA", "JRC · ShipB"], result["several"]
        assert remembered() == 1

        # Archives and loose files get a note; a .vee file is read like a recording.
        drop(files=["export.zip"])
        page.wait_for_function("document.getElementById('dirsum').innerText.includes('壓縮檔')")
        assert page.locator("#loadbtn").is_disabled(), "the folder chosen before is no longer the one to load"
        drop(files=["notes.txt", "Track.txt"])
        page.wait_for_function("document.getElementById('dirsum').innerText.includes('整個 VDR 資料夾')")
        drop(files=["placeholder.vee"])
        page.wait_for_function(settled + "&&!document.getElementById('dirsum').innerText.includes('整個 VDR 資料夾')")
        result["vee"] = page.locator("#dirsum").inner_text().splitlines()[0]

        # Without handles (other browsers): the folder is read the same way but not remembered.
        drop(entries=[["Case/ShipA", "ShipA"]])
        page.wait_for_function(settled + "&&!document.getElementById('loadbtn').disabled")
        assert remembered() == 1 and page.locator("#dirsum [data-source]").count() == 0
        result["entry"] = page.locator("#dirsum").inner_text().splitlines()[0]

        # Once a recording is loaded, drops are left to the browser.
        page.locator("#loadbtn").click()
        page.locator("#mainpane").wait_for(state="visible", timeout=60000)
        assert drop(type="dragover", handles=[]) is False
        assert drop(handles=[["Case/ShipB", "ShipB"]]) is False and page.locator("#mainpane").is_visible()
        assert not errors and not network, (errors, network)
        return result
    finally:
        context.close()


def check_folder_memory(browser, html: Path, folder: Path) -> dict:
    """Pick a folder, load it, reopen the page and continue: no re-pick, no re-read, same window and transcript."""
    files = {folder.name + "/" + path.relative_to(folder).as_posix(): base64.b64encode(path.read_bytes()).decode("ascii")
             for path in sorted(folder.rglob("*")) if path.is_file()}
    script = FAKE_FOLDER.replace("__FILES__", json.dumps(files)).replace("__ROOT__", json.dumps(folder.name))
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", viewport={"width": 1440, "height": 1080})
    context.add_init_script(script)
    network, errors = [], []
    context.route("http://**/*", lambda route: (network.append(route.request.url), route.abort()))
    context.route("https://**/*", lambda route: (network.append(route.request.url), route.abort()))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    flags = lambda **values: page.evaluate("v => sessionStorage.setItem('fakeFlags', JSON.stringify(v))", values)
    settled = "(()=>{const s=document.getElementById('dirsum');return !s.hidden&&!s.hasAttribute('aria-busy');})()"
    stored = lambda: page.evaluate("JSON.parse(sessionStorage.getItem('fakeLocal')||'{\"folders\":{},\"indexes\":{}}')")
    page.goto(html.as_uri())
    page.locator("#basemap").select_option("blank")
    assert page.locator("#recentFolders").is_hidden(), "nothing is remembered yet"
    result = {}

    # First visit: the picker, a full read, and a window the user chose.
    page.locator("#fdirBtn").click()
    page.wait_for_function(settled)
    summary = page.locator("#dirsum").inner_text()
    assert "已讀取" not in summary and "沿用" not in summary, summary
    result["first_read_files"] = len(page.evaluate("window.__reads"))
    assert result["first_read_files"] == 2, page.evaluate("window.__reads")
    assert page.locator("#recentFolders").text_content().count("繼續：" + folder.name) == 1
    assert not page.locator("#recentFolders").evaluate("n => n.open"), "nothing to continue with stands before the button that starts"
    # The time zone and the case name are folded away together.
    page.locator("#tz").evaluate("n => { n.closest('details').open = true; }")
    page.locator("#tz").fill("9")
    page.locator("#tz").dispatch_event("change")
    page.locator("#cname").fill("SYNTHETIC")
    window = [page.locator("#wstart").input_value(), page.locator("#wend").input_value()]
    page.locator("#loadbtn").click()
    page.locator("#mainpane").wait_for(state="visible", timeout=60000)
    page.locator("#edcompose").fill("SYNTHETIC remembered folder")
    page.locator("#edcompose").press("Enter")
    page.wait_for_timeout(800)
    saved = stored()
    folders, indexes = list(saved["folders"].values()), list(saved["indexes"].values())
    assert len(folders) == 1 and folders[0]["inputs"]["tz"] == "9" and folders[0]["inputs"]["cname"] == "SYNTHETIC", folders
    # Two AAC records and the log; screens and the settings file stay out of the index and the identity.
    assert len(indexes) == 1 and len(indexes[0]["files"]) == 3 and folders[0]["identity"] == indexes[0]["identity"], indexes
    # Screen details are kept beside the index, each with its own size and modified time; they never enter the key.
    screens = indexes[0].get("screens") or {}
    assert screens and all("/visual/" in path and value["sha256"] and value["size"] > 0 for path, value in screens.items()), screens

    # Closing and reopening the page: one click continues, the browser is asked once, nothing is read again.
    page.reload()
    page.locator("#recentFolders").wait_for(state="visible")
    assert "繼續：" + folder.name in page.locator("#recentFolders").inner_text()
    # After choosing the folder, the start page names the action that verifies the recording and resumes the draft.
    page.wait_for_function("name => document.getElementById('keptLines').textContent.includes('（' + name + '，1 句')", arg=folder.name)
    page.locator("[data-recent='0']").click()
    page.wait_for_function(settled)
    page.wait_for_function("""() => {
        const hint = document.getElementById('keptLines').innerText;
        return hint.includes('1 句') && hint.includes('按「開始載入」核對錄音並接續');
    }""")
    assert page.locator("#keptLines").is_visible()
    summary = page.locator("#dirsum").inner_text()
    assert "沿用" in summary and "3 個錄音與 Log 檔" in summary and "已帶入上次的時段與時區" in summary, summary
    assert page.evaluate("window.__reads") == [] and page.evaluate("window.__picks") == 0
    assert page.evaluate("window.__permissionAsked") == 1
    assert page.locator("#tz").input_value() == "9" and page.locator("#cname").input_value() == "SYNTHETIC"
    assert [page.locator("#wstart").input_value(), page.locator("#wend").input_value()] == window
    result["reopen_read_files"] = 0

    # "Read everything again" ignores the kept index but keeps the window on screen.
    page.locator("#indexFresh").click()
    page.wait_for_function(settled)
    assert "沿用" not in page.locator("#dirsum").inner_text() and len(page.evaluate("window.__reads")) == 2
    assert page.locator("#tz").input_value() == "9"
    page.locator("#loadbtn").click()
    page.locator("#mainpane").wait_for(state="visible", timeout=60000)
    page.wait_for_function("document.querySelectorAll('#edlist .tx').length===1")
    assert page.locator("#edlist .tx").first.input_value() == "SYNTHETIC remembered folder", "same recording, same browser copy"
    result["transcript_restored"] = True

    # A changed recording file is read again; the permission already granted is not asked again.
    flags(granted=True, bump=next(path for path in files if path.endswith("A1_synthetic.dat")))
    page.reload()
    page.locator("[data-recent='0']").click()
    page.wait_for_function(settled)
    assert "沿用" not in page.locator("#dirsum").inner_text() and len(page.evaluate("window.__reads")) == 2
    assert page.evaluate("window.__permissionAsked") == 0

    # Refused permission, a missing folder, a cancelled picker: clear messages and nothing loaded.
    flags(answer="denied")
    page.reload()
    page.locator("[data-recent='0']").click()
    page.wait_for_function("document.getElementById('dirsum').textContent.includes('沒有取得')")
    assert page.locator("#loadbtn").is_disabled()
    flags(granted=True, missing=True)
    page.reload()
    page.locator("[data-recent='0']").click()
    page.wait_for_function("document.getElementById('dirsum').textContent.includes('打不開')")
    assert page.locator("#loadbtn").is_disabled()
    flags(cancel=True)
    page.locator("#fdirBtn").click()
    page.wait_for_timeout(300)
    assert page.locator("#loadbtn").is_disabled()
    result["refused_missing_cancelled"] = True

    # Loading the unchanged folder again takes the screen details from the index instead of reading every file.
    flags(granted=True)
    page.reload()
    page.locator("[data-recent='0']").click()
    page.wait_for_function(settled)
    page.locator("#loadbtn").click()
    page.locator("#mainpane").wait_for(state="visible", timeout=60000)
    page.evaluate("() => { document.getElementById('streamDetails').open = true; }")
    page.wait_for_function("document.getElementById('streamList').innerText.includes('沿用上次讀取的索引')")
    reused = re.search(r"其中 (\d+)／(\d+) 張畫面沿用", page.locator("#streamList").inner_text())
    assert reused and reused[1] == reused[2] == str(len(screens)), reused
    result["screens_from_index"] = int(reused[1])
    page.reload()
    page.locator("#recentFolders").wait_for(state="visible")

    # Forget one folder; clearing all case copies also drops folders and indexes.
    flags()
    page.locator("[data-forget='0']").click()
    page.locator("#recentFolders").wait_for(state="hidden")
    assert stored()["folders"] == {}
    page.locator("#fdirBtn").click()
    page.wait_for_function(settled)
    assert page.locator("#recentFolders").is_visible()
    page.locator("#about > summary").click()
    page.locator("#clearCaches").click()
    page.wait_for_function("document.getElementById('cachemsg').textContent.includes('1 個記住的資料夾')")
    page.locator("#recentFolders").wait_for(state="hidden")
    assert stored() == {"folders": {}, "indexes": {}}
    result["forget_and_clear"] = True
    assert not network and not errors, (network, errors)
    context.close()

    # The real IndexedDB store works on a file:// page and survives a reload.
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW")
    page = context.new_page()
    page.goto(html.as_uri())
    page.evaluate("""async () => { const b = VDRLocal.idbBackend();
      await b.put('folders', { id: 'f1', name: 'SYNTHETIC', handle: null, usedAt: 1 });
      await b.put('indexes', { key: 'k1', format: 1, files: { p: { sha256: 'c'.repeat(64) } }, usedAt: 1 }); }""")
    page.reload()
    kept = page.evaluate("""async () => { const b = VDRLocal.idbBackend();
      const before = [(await b.all('folders')).length, (await b.get('indexes', 'k1')).files.p.sha256.length];
      await b.delete('folders', 'f1'); await b.clear('indexes');
      return before.concat([(await b.all('folders')).length, (await b.all('indexes')).length]); }""")
    assert kept == [1, 64, 0, 0], kept
    context.close()
    result["indexeddb_on_file_page"] = True
    return result


def run(html: Path, executable: str, out: Path) -> dict:
    old, modern = fixtures(out)
    print('Synthetic fixtures ready; starting isolated browser driver', flush=True)
    result: dict = {"synthetic_only": True, "html_sha256": hashlib.sha256(html.read_bytes()).hexdigest()}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=executable, headless=True,
                                   args=["--disable-background-networking"], timeout=30000)
        print('Browser started; opening local HTML', flush=True)
        result['browser_version'] = browser.version
        context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", accept_downloads=True, viewport={"width": 1440, "height": 1080})
        network, errors = [], []
        context.route("http://**/*", lambda route: (network.append(route.request.url), route.abort()))
        context.route("https://**/*", lambda route: (network.append(route.request.url), route.abort()))
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda dialog: dialog.accept())
        page.goto(html.as_uri())
        assert not network, network  # opening the tool makes no requests
        result["native_file_picker_available"] = page.evaluate("typeof showSaveFilePicker === 'function'")
        page.screenshot(path=str(out / "01_start.png"), full_page=True)
        # Directory-input selection and normal UI events, not internal app calls.
        page.locator("#fdir").set_input_files(str(old))
        page.wait_for_function("!document.getElementById('loadbtn').disabled")
        page.locator("#tz").evaluate("n => { n.closest('details').open = true; }")
        page.locator("#tz").fill("0")
        page.locator("#tz").dispatch_event("change")
        assert page.locator("#wstart").input_value() == "2026-10-23 09:00:00"
        page.locator("#tz").fill("8")
        page.locator("#tz").dispatch_event("change")
        assert page.locator("#wstart").input_value() == "2026-10-23 17:00:00"
        result["timezone_preserves_absolute_window"] = True
        page.locator("#evt").fill("17:00:30")
        page.locator("#loadbtn").click()
        page.locator("#mainpane").wait_for(state="visible", timeout=60000)
        print('G726 local-folder load passed', flush=True)
        assert page.locator("#ch option").count() == 2
        assert page.locator("#fdir").is_disabled()
        # After loading, the start pane gives way; the vessel-track pane stays visible by design.
        assert page.locator("#loadpane").is_hidden()
        assert page.locator("#mapPanel").is_visible()
        assert "2026-10-23" in page.locator("#sessioninfo").inner_text()
        assert page.locator("#ownShip").is_hidden(), "No own AIS report in this recording"
        page.wait_for_function("document.getElementById('au').duration > 59")
        # The playing begins at the accident time.
        assert page.locator("#clock").inner_text().startswith("17:00:30"), page.locator("#clock").inner_text()
        # G.726 channels group three inputs each (A1 = MIC 1-3, C1 = VHF 1-3); the radar image is placed by the time the VDR stored it.
        # The channel list says where the connected microphones are; each input with its own place is in the tooltip and the waveform's second line.
        label, vhf = (page.locator("#ch option").nth(k).inner_text() for k in (0, 1))
        assert label == "A1 駕駛台（Synthetic console；Synthetic table，MIC 1–3，14 kHz）" and vhf == "C1 無線電（VHF 1–3，8 kHz）", (label, vhf)
        label, vhf = (page.locator("#ch option").nth(k).get_attribute("title") for k in (0, 1))
        assert "A1 駕駛台（MIC 1–3" in label and "MIC 1 Synthetic console；MIC 2 Synthetic table；MIC 3 未啟用" in label, label
        assert "C1 無線電（VHF 1–3" in vhf and "VHF 1 VHF-1；VHF 2 未啟用；VHF 3 未啟用" in vhf, vhf
        for tool in ("wave", "event", "conning"):
            assert not page.locator(f"#{tool}Details").evaluate("e=>e.open")
        assert page.locator("#radarDetails").evaluate("e=>e.open"), "#48: the screens start open"
        # The event log of the JCY-1800/1850: records with a known meaning are listed, the others counted.
        page.locator("#toolDock [data-tab=event]").click()
        events = page.locator("#eventList").inner_text()
        assert "序列埠輸入 CH 1（埠 0・Synthetic GPS｜GP-1）" in events and "中斷（載入開始時已是如此，自 2026-10-23 16:59:00 起）" in events, events
        assert "雷達畫面 CH 1 收圖" in events and "面板代碼 7000（雷達 CH 1 沒有畫面訊號）" in events and "按下確認（推定）" in events and "1B-06" not in events, events
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        page.wait_for_function("document.getElementById('streamList').innerText.includes('共 5 筆，載入時段內 3 筆（列在「事件」）。另有 1 筆意義不明，未列出。')")
        # Opening the streams closed the events; closing them leaves no tab open, as before.
        page.locator("#streamDetails").evaluate("n => { n.open = false; }")
        page.wait_for_function("!document.getElementById('eventDetails').open && !document.getElementById('streamDetails').open")
        result["jcy1800_event_log"] = True
        page.locator("#toolDock [data-tab=wave]").click()
        wave = page.locator(".wave-label").first
        assert wave.locator(".wave-place").inner_text().startswith("MIC 1 Synthetic console") and "A1（MIC 1–3）" in wave.inner_text(), wave.inner_text()
        # Without navigation data the ship-state strip still shows its fields, with no values.
        assert "船位 —" in page.locator("#shipNow").inner_text() and "HDG —" in page.locator("#shipNow").inner_text(), page.locator("#shipNow").inner_text()
        assert page.locator("#radarGrid figure").count() == 1 and page.locator("#radarGrid figcaption b").first.inner_text().strip() == "雷達"
        assert "JCY-1800／1850 的畫面檔沒有畫面時間" in page.locator("#radarNote").text_content()
        was = page.evaluate("document.getElementById('au').currentTime")
        page.evaluate("document.getElementById('au').currentTime = 20")
        page.wait_for_function("document.querySelector('#radarGrid img:not([hidden])')?.naturalWidth === 64", timeout=30000)
        page.evaluate(f"document.getElementById('au').currentTime = {was}")
        result["jcy1800_screens_and_settings"] = True
        # Add a sentence the way people do: type it in the composer and press Enter.
        page.locator("#edcompose").fill("SYNTHETIC 〔不明〕")
        page.locator("#edcompose").press("Enter")
        # A typed sentence carries no mark. Select it so its tools appear, then mark it unclear.
        page.locator("#edlist .tx").first.click()
        assert page.locator("#edlist .est").count() == 0 and page.locator("#nextReview").is_hidden()
        page.locator("#edUnclear").click()
        assert page.locator("#edlist .est").first.inner_text() == "聽不清楚"
        page.locator("#edlist .tx").first.fill("SYNTHETIC changed")
        assert page.locator("#edlist .est").first.inner_text() == "聽不清楚"
        page.locator("#edlist .est").first.click()
        assert page.locator("#edlist .est").count() == 0
        # Real browser JS integration, with a virtual OS picker/write boundary.
        page.evaluate("""() => {
          window.smokeWrites=[];window.smokePickerCalls=0;
          const h={name:'single-case.vdr.json',createWritable:async()=>({
            write:async d=>window.smokePending=d,close:async()=>window.smokeWrites.push(await window.smokePending.text())})};
          window.showSaveFilePicker=async()=>{window.smokePickerCalls++;return h;};
        }""")
        page.locator("#saveP").click()
        page.wait_for_function("smokeWrites.length===1")
        page.locator("#edlist .tx").first.fill("SYNTHETIC final")
        page.locator("#saveP").click()
        page.wait_for_function("smokeWrites.length===2")
        assert page.evaluate("smokePickerCalls") == 1
        main = page.evaluate("JSON.parse(smokeWrites[1])")
        result["same_handle_saved_twice"] = main["state"]["A1"][0]["text"] == "SYNTHETIC final"
        assert result["same_handle_saved_twice"]
        # The hand-off export sits in the collapsed export panel, as people find it.
        page.locator("#exportOptions > summary").click()
        with page.expect_download() as download:
            page.locator("#exBundle").click()
        package = out / "synthetic-handoff.zip"
        download.value.save_as(package)
        # The panel names the file it made; an export leaves nothing to save.
        page.wait_for_function("name => document.getElementById('exportSaid').textContent.includes(name)", arg=download.value.suggested_filename)
        assert page.locator("#exportSaid").is_visible() and not page.locator("#saveP.dirty").count()
        with zipfile.ZipFile(package) as zf:
            assert zf.testzip() is None
            result["handoff_entries"] = zf.namelist()
            manifest = json.loads(zf.read(next(n for n in zf.namelist() if n.endswith("_來源清單.json"))))
            wav = zf.read(next(n for n in zf.namelist() if n.endswith(".wav")))
            assert hashlib.sha256(wav).hexdigest() == manifest["output_wav_sha256"]
            assert len(manifest["sources"]) == 1 and len(manifest["sources"][0]["sha256"]) == 64
            assert manifest["recording_id"] == main["recording_id"]
            # The transcript table gives the ship state at each sentence's start (here no navigation data, so "—").
            table = zf.read(next(n for n in zf.namelist() if n.endswith(".csv"))).decode("utf-8-sig").splitlines()
            assert '"HDG（句子開始時）"' in table[0] and '"船位（句子開始時）"' in table[0] and table[1].endswith('"—","—","—","—"'), table[:2]
        for enhanced in [False, True]:
            action = "clipE" if enhanced else "clip"
            with page.expect_download() as download:
                page.locator(f"#edtool button[data-a='{action}']").click()
            path = out / ("synthetic-enhanced.zip" if enhanced else "synthetic-original.zip")
            download.value.save_as(path)
            with zipfile.ZipFile(path) as zf:
                receipt = json.loads(zf.read(next(n for n in zf.namelist() if n.endswith("_來源清單.json"))))
                clip = zf.read(next(n for n in zf.namelist() if n.endswith(".wav")))
                assert hashlib.sha256(clip).hexdigest() == receipt["output_wav_sha256"]
                processing = receipt["processing"]
                if enhanced:
                    # Gain is chosen per segment and recorded for each one.
                    assert processing["kind"] == "enhanced_listening_only" and processing["segments"]
                    assert all(segment["gain"] > 0 for segment in processing["segments"])
                else:
                    assert processing["kind"] == "decoded_original"
                    # The clip holds the same decoded samples as the full-channel WAV over its window.
                    utc = lambda value: datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
                    a = round((utc(receipt["window_utc"][0]) - utc(manifest["window_utc"][0])) * receipt["sample_rate"])
                    assert len(clip) > 44 and clip[44:] == wav[44 + a * 2:44 + a * 2 + len(clip) - 44]
        result["original_and_enhanced_receipts"] = True
        # Changing extras must mark the same project dirty.
        page.locator("#toolDock [data-tab=navigation]").click()  # event notes live in this section
        page.locator("#events").fill("17:00:30 SYNTHETIC event")
        # The message about the clip stays for some seconds, then the status is told again.
        page.wait_for_function("document.querySelector('#edsave').textContent.includes('尚未儲存')", timeout=20000)
        page.locator("#toolDock [data-tab=navigation]").click()
        page.screenshot(path=str(out / "02_review.png"), full_page=True)
        # A changed channel assignment is refused even if the same files are still at the same paths.
        assert main["content_id_version"] == 2 and len(main["content_id"]) == 64
        main["content_id"] = "f" * 64
        wrong = out / "synthetic-wrong-source.json"
        wrong.write_text(json.dumps(main), encoding="utf-8")
        page.evaluate("window.showOpenFilePicker=undefined")
        with page.expect_event("dialog", timeout=10000) as rejected:
            page.locator("#imJson").set_input_files(str(wrong))
        assert rejected.value.type == "alert" and "已停止載入" in rejected.value.message
        assert page.locator("#projectImportPanel").is_hidden()
        assert page.locator("#edlist .tx").first.input_value() == "SYNTHETIC final"
        result["wrong_source_preserves_current"] = True
        # File origin again, clean browser context: AAC uses actual Chrome decoder.
        page.close()
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda dialog: dialog.accept())
        page.goto(html.as_uri())
        page.locator("#fdir").set_input_files(str(modern))
        page.wait_for_function("!document.getElementById('loadbtn').disabled")
        page.locator("#loadbtn").click()
        page.locator("#mainpane").wait_for(state="visible", timeout=60000)
        print('AAC local-folder load passed', flush=True)
        page.wait_for_function("document.getElementById('au').duration > 1")
        # The folder summary lists the format. The data status may instead report the last frame the
        # browser decoder leaves out as a short gap, which is honest, so it is not checked for the codec.
        assert "AAC" in page.locator("#dirsum").text_content()
        assert page.locator("#ch option").count() == 2
        # JRC screens follow playback: at the start only the radar image exists; 1.5 s in, the ECDIS one too.
        assert page.locator("#radarDetails").is_visible() and page.locator("#radarGrid figure").count() == 2
        assert page.locator("#radarDetails").evaluate("e=>e.open"), "remember radar across recordings"
        titles = page.locator("#radarGrid figcaption").evaluate_all("es=>es.map(e=>[...e.children].filter(x=>x.tagName!=='BUTTON').map(x=>x.textContent).join(' '))")
        assert titles == ["雷達 1（X 波段） No.1 · Xband.1", "ECDIS 2 No.4 · ECDIS.2"] and page.locator("#radarGrid figcaption [data-save]").count() == 2, titles
        page.locator("#radarTabs [data-k='all']").click()  # a narrow area starts with one screen
        page.wait_for_function("document.querySelector('#radarGrid img:not([hidden])')?.naturalWidth === 64", timeout=30000)
        states = page.locator("#radarGrid .radar-state").all_text_contents()
        # Before its first screen a source says when that screen comes and offers to go there (#75).
        assert "VDR 收到" in states[0] and states[1].startswith("這個時間之前沒有畫面；這個來源的第一張在") and "跳到那裡" in states[1], states
        page.evaluate("document.getElementById('au').currentTime = 1.5")
        page.wait_for_function("document.querySelectorAll('#radarGrid img:not([hidden])').length === 2", timeout=30000)
        states = page.locator("#radarGrid .radar-state").all_text_contents()
        assert "使用中海圖：SY000001（第 43 版、更新 7）" in states[1] and "16 秒" not in states[1], states
        assert "與 JRC 播放程式核對" in page.locator("#radarNote").text_content()
        page.locator("#radarAbout").evaluate("n => { n.open = true; }")
        page.locator("#radarClock").select_option("recv")
        assert page.locator("#radarGrid img:not([hidden])").count() == 0
        assert page.locator("#radarGrid img[src]").count() == 0
        page.locator("#radarClock").select_option("time")
        page.wait_for_function("document.querySelectorAll('#radarGrid img:not([hidden])').length === 2")
        # JCY-1900 settings name the inputs and sensors; RPM and PRC are conning rows, the door and AIS text are events.
        assert "MIC 1 Centre console；MIC 2 未啟用" in page.locator("#ch option").first.get_attribute("title"), page.locator("#ch option").first.get_attribute("title")
        assert page.locator("#ch option").first.inner_text() == "A1 駕駛台（Centre console，MIC 1–2，16 kHz）", page.locator("#ch option").first.inner_text()
        page.locator("#toolDock [data-tab=conning]").click()
        page.wait_for_function("document.getElementById('conningList').innerText.includes('109.9 rpm')", timeout=30000)
        conning = page.locator("#conningList").inner_text()
        assert "主機轉速" in conning and "推進指令" in conning and "轉速 110.3 rpm" in conning, conning
        # The strip under the player: heading, engine speed and the one active alert at the playback position.
        page.wait_for_function("document.getElementById('shipNow').innerText.includes('123.4°')", timeout=30000)
        ship = page.locator("#shipNow").inner_text()
        assert "艏向 HDG 123.4°" in ship and "主機轉速 109.9 rpm" in ship and "作動中警報 1" in ship, ship
        # Switch from conning to the event sequence. Alerts, doors, AIS text, by time; types can be filtered.
        page.locator("#toolDock [data-tab=event]").click()
        assert page.locator("#eventDetails").evaluate("n => n.open")
        events = page.locator("#eventList").inner_text()
        assert "021_Hold_hatch" in events and "AIS:external DGNSS in use" in events and "文字訊息" in events and "SYNTHETIC alarm" in events, events
        # The VDR event log: what was already failing when the window starts, and the screen that stops; codes stay visible.
        assert "MIC 1（A1・Centre console） 自檢" in events and "失敗（載入開始時已是如此，自 2026-10-23 08:02:12.730 起）" in events, events
        assert "MIC 1（A1・Centre console） 中斷警報（自檢未通過）" in events and "畫面 D4（ECDIS 2） 收圖" in events and "〔代碼 1-04-5024〕" in events, events
        assert "序列埠輸入 CH 2" not in events, events
        # The VDR start inside the window: how long it was off, and the start-up records that are not listed.
        assert "VDR 開關機（推定）" in events and "啟動（停止 2 分鐘）（開機時另有 2 筆紀錄沒有變化或與設定無關，未列出）" in events, events
        assert "〔代碼 7-01-0001〕" not in events, events
        assert "VDR 資料檢查儲存（操作面板 Check）" in events and "感測器 全部良好（1／1 項良好）；記錄媒體 全部良好：固定式（推定） 已記錄 100／要求 48 小時" in events, events
        page.locator("#eventList input[data-g='door']").uncheck()
        assert "021_Hold_hatch" not in page.locator("#eventList").inner_text()
        page.locator("#eventList input[data-g='door']").check()
        page.locator("#toolDock [data-tab=event]").click()
        assert not page.locator("#eventDetails").evaluate("n => n.open")
        page.locator("#shipNow .alerts").click()
        assert page.locator("#eventDetails").evaluate("n => n.open")
        assert page.locator("#alarmList").is_visible() and "SYNTHETIC alarm" in page.locator("#alarmList").inner_text()
        page.locator("#eventBy [data-by=time]").click()
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        assert "Engine Control｜EC-1" in streams and "設定名稱與聲道位置取自 VDR 設定檔" in streams and "推進指令" in streams, streams
        assert "VDR 事件紀錄：event 資料夾 1 個檔、共 8 筆，載入時段內 4 筆" in streams and "event 1 個" in streams, streams
        # Data checks, software dates and the version sentence; the serial number in that sentence is never shown.
        assert "VDR 資料檢查紀錄（test 資料夾，1 次）" in streams and "test 1 個" in streams, streams
        assert "JCY-1900：各單元軟體日期 MCB 2020-01-02" in streams and "SYN-01 程式版本 01.00／00.01" in streams and "X0000000000" not in streams, streams
        assert "雷達／ECDIS 畫面（2 個來源）" in streams and "雷達 1（X 波段）（D1・Xband.1）1 張" in streams and "ECDIS 2（D4・ECDIS.2）1 張" in streams, streams
        page.locator("#radarDetails").screenshot(path=str(out / "03_jrc_screens.png"))
        result["jrc_screens"] = 2
        page.locator("#toolDock [data-tab=event]").click()
        page.locator("#edcompose").fill("SYNTHETIC AAC")
        page.locator("#edcompose").press("Enter")
        # The typed sentence joins the event sequence; the CSV export follows the current filter.
        page.wait_for_function("document.getElementById('eventList').innerText.includes('SYNTHETIC AAC')", timeout=10000)
        with page.expect_download() as download:
            page.locator("#seqCsv").click()
        sequence = download.value.path().read_bytes().decode("utf-8-sig").splitlines()
        assert sequence[0].startswith('"日期時間（UTC+8）","類別"') and any('"聽寫"' in r and "SYNTHETIC AAC" in r for r in sequence), sequence
        # The zone behind the time keeps a spreadsheet from showing it as minutes and seconds only.
        assert all(r.split('","')[0].endswith(" UTC+8") for r in sequence[1:]), sequence
        result["event_sequence_rows"] = len(sequence) - 1
        page.evaluate("window.showSaveFilePicker=undefined")
        with page.expect_download() as download:
            page.locator("#saveP").click()
        fallback = out / "synthetic-fallback.vdr.json"
        download.value.save_as(fallback)
        assert json.loads(fallback.read_text(encoding="utf-8"))["version"] == 4
        # Nothing is left unsaved, and the line names the file to look for.
        assert re.match(r"請確認下載。載入原錄音若未接續，按「開啟案件」選最新檔（\S.*\.json）", page.locator("#edsave").inner_text()), page.locator("#edsave").inner_text()
        assert not page.locator("#saveP.dirty").count()
        result["aac_browser_decode"] = True
        result["download_fallback_named"] = True
        page.screenshot(path=str(out / "03_aac.png"), full_page=True)
        result["network_requests"] = network
        result["browser_errors"] = errors
        # After loading, the only requests allowed are basemap tiles (the "no basemap" layer avoids them).
        assert all(url.startswith("https://wmts.nlsc.gov.tw/wmts/") for url in network), network
        assert not errors, errors
        result["privacy_controls"] = check_privacy_controls(browser, html, old, out)
        result["folder_memory"] = check_folder_memory(browser, html, modern)
        result["remembered_choice"] = check_remembered_choice(browser, html, modern)
        result["drop"] = check_drop(browser, html, modern)
        print('Basemap, chart layer, change-source and cache controls passed', flush=True)
        browser.close()
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--browser", default=BROWSERS["chrome"])
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    result = run(args.html.resolve(), args.browser, args.out.resolve())
    (args.out / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
