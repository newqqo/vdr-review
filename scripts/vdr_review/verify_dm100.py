"""Opt-in local Chrome/Edge check of NVR-9000-style per-file exports.

Developer-only; excluded from the colleague package. Builds a synthetic export (dm100_fixture.py) under
output/playwright/vdr-dm100, opens it through the folder picker of the built HTML and checks: the folder summary
(periods, files, screen captures), channel names, decoding against FFmpeg (each channel's continuous MPEG stream
decoded by FFmpeg's float decoder and compared, to one 16-bit step, with the channel at the positions the layout
gives each file; the file after the clock correction starts a new run and only its first 512 samples may differ),
navigation from the NMEA blocks, the screen captures shown at the playback position (BMP decoded by the browser,
one file with a bad millisecond field listed), the stream list named from the settings file (and that the vessel identity and
engineer in it are never shown), a whole-channel export receipt, and that choosing the folder again reuses the
kept index. A second synthetic export in the Speex variant (dm100_fixture.make_speex_export) is checked the same
way against the built-in decoder's decode of each channel's continuous stream in Node (tests/test_vdr_speex.py ties
that decoder to libspeex through FFmpeg; files that continue a run must match to one step, a new run may differ while
the decoder settles), with its empty channel listed, settings channels shown as written, the whole-second NMEA times,
and its vessel identity and serial number never shown. Browser audio is muted; outgoing requests other than map
tiles fail the check.
"""
from __future__ import annotations

import argparse
import array
import base64
import json
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

import dm100_fixture as DX
import hldb_fixture as HX
from verify_furuno import RADAR_JS, emit, finish_load, radar_ready, seek, wait_until
from verify_longform import BROWSERS, ROOT, assert_bounded, assert_map_only_network, diagnostic, open_page, reveal_control, tick_channels

COMPARE_JS = """async ({plan}) => {
  const d = window.__vdrReview, out = {};
  for (const [ch, p] of Object.entries(plan)) {
    const ref = new Int16Array(Uint8Array.from(atob(p.ref), c => c.charCodeAt(0)).buffer);
    const parts = [];
    for (let s = 0; s < d.store.duration; s += 100) {
      const r = await d.store.readRange(ch, s, Math.min(d.store.duration, s + 100));
      parts.push({ pcm: r.pcm, sources: r.sources });
    }
    const total = parts.reduce((n, x) => n + x.pcm.length, 0), pcm = new Int16Array(total);
    let o = 0; for (const x of parts) { pcm.set(x.pcm, o); o += x.pcm.length; }
    const windowStart = Math.round((d.W0 - p.origin) * p.rate / 1000), files = [];
    for (const f of p.files) {
      const first = Math.round((f.start - p.origin) * p.rate / 1000) - windowStart;
      let maxdiff = 0, compared = 0, early = 0;
      for (let k = 0; k < f.samples; k++) {
        const j = first + k; if (j < 0 || j >= pcm.length) continue;
        const diff = Math.abs(ref[f.at + k] - pcm[j]);
        if (k < f.early) { early = Math.max(early, diff); continue; }
        maxdiff = Math.max(maxdiff, diff); compared++;
      }
      files.push({ name: f.name, maxdiff, compared, early });
    }
    const sources = parts.flatMap(x => x.sources).filter((s, i, a) => a.findIndex(y => y.file === s.file) === i);
    out[ch] = { files, codecs: [...new Set(sources.map(s => s.codec))], records: sources.length, gaps: d.store.channels[ch].qa.gaps.length,
      primed: sources.filter(s => s.mp2?.previous_file_frame || s.speex?.previous_file_frames).length };
  }
  return out;
}"""


def reference(stream: bytes) -> str:
    """FFmpeg's float decode of a whole stream, rounded to 16 bits like the tool, as base64."""
    raw = subprocess.run([shutil.which("ffmpeg"), "-hide_banner", "-loglevel", "error", "-c:a", "mp2float", "-f", "mp3", "-i", "pipe:0",
                          "-f", "f32le", "-"], input=stream, check=True, capture_output=True).stdout
    floats = array.array("f", raw)
    ints = array.array("h", (round(max(-1.0, min(1.0, v)) * (32768 if v < 0 else 32767)) for v in floats))
    return base64.b64encode(ints.tobytes()).decode()


def synthetic(browser, html: Path, out: Path) -> dict:
    made = DX.make_export(out)
    plan, rate = {}, DX.RATE
    for ch in DX.TONES:
        used = sorted(((p, v) for p, v in made["files"].items() if v["channel"] == ch), key=lambda x: x[1]["index"])
        lay = HX.expected_layout([v["name_ms"] for _, v in used], [v["samples"] for _, v in used], rate=rate)
        plan[f"A{ch}"] = {"rate": rate, "origin": lay[0]["start"], "ref": reference(made["streams"][ch]), "files": [
            {"name": Path(p).name, "start": w["start"], "samples": v["samples"], "at": v["first_frame"] * DX.FRAME_SAMPLES, "newRun": v["index"] == 4,
             "early": 512 if v["index"] == 4 else 0}
            for (p, v), w in zip(used, lay)]}
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        page.locator("#fdir").set_input_files(made["folder"])
        summary = finish_load(page)
        for text in ("分檔匯出（檔名「年月日,時分秒,種類,序號」，與 NSR NVR-9000 匯出相同）：5 個 5 分鐘時段、15 個錄音檔（MPEG Layer II）、5 個 NMEA 檔",
                     "畫面截圖 10 張（R1、R2）"):
            assert text in summary, (text, summary)
        labels = page.locator("#ch option").all_inner_texts()
        result["channels"] = labels
        assert len(labels) == 3 and all(f"A{n}" in t and f"Audio {n}" in t and "16 kHz" in t for n, t in zip(range(1, 4), labels)), labels
        compared = page.evaluate(COMPARE_JS, {"plan": plan})
        for ch, c in compared.items():
            assert c["codecs"] == ["mp2"] and c["records"] == 5 and c["primed"] == 3, (ch, c)
            for f, want in zip(c["files"], plan[ch]["files"]):
                assert f["maxdiff"] <= 1 and f["compared"] == want["samples"] - (512 if want["newRun"] else 0), (ch, f)
            assert c["gaps"] >= 1, (ch, c)     # the clock correction leaves a gap between runs
        result["decoded"] = {ch: [f["maxdiff"] for f in c["files"]] for ch, c in compared.items()}
        t0 = int(DX.T0.timestamp() * 1000)
        seek(page, t0 + 6000)
        result["navigation"] = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "8.0" in result["navigation"][0] and "45.0" in result["navigation"][1], result["navigation"]
        page.locator("#radarDetails").evaluate("n => { n.open = true; }")
        page.locator("#radarTabs [data-k='all']").click()  # two pictures: one is shown until all are asked for
        seek(page, t0 + 6000)
        units = radar_ready(page, 2)
        result["screens"] = [{"member": u["member"], "width": u["width"], "caption": u["caption"]} for u in units]
        assert [u["member"] for u in units] == ["R1", "R2"] and all(u["width"] == DX.SCREEN_W for u in units), units
        assert units[0]["caption"].startswith("畫面 R1") and "VDR 收到時間" in units[0]["state"], units
        note = page.locator("#radarNote").text_content()
        assert "時間是 VDR 系統時間" in note, note[:300]
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        for text in ("畫面 R1（R1）5 張", "畫面 R2（R2）4 張", "Synthetic GPS", "Synthetic Co GPS-1", "Synthetic gyro", "Synthetic AIS", "GPRMC", "HEHDT",
                     "設定檔裡的錄音輸入：MIC 1 驾驶台", "VHF 10 2 未啟用", "共 3 個聲道",
                     # Sentence UTC is the next whole second, the VDR time 50 ms after the second: VDR − UTC = −0.95 s.
                     "VDR 時間 − RMC 句內 UTC：−0.95秒", "VDR 時間 − GGA 句內 UTC：−0.95秒"):
            assert text in streams, (text, streams[:800])
        assert "相差" not in streams and "跳動" not in streams, "clock warning on a steady clock"
        gps = page.locator("#tcgps").text_content()
        assert gps.startswith("GPS 參考：") and "RMC 句內 UTC 中位數 −0.95秒" in gps and "不自動套用" in gps, gps
        content = page.content()
        assert DX.VESSEL not in content and DX.ENGINEER not in content and "SYNTHETIC COMPANY" not in content, "identity shown"
        result["stream_rows"] = page.locator("#streamList table.streams tbody tr").count()
        assert result["stream_rows"] == 4, result["stream_rows"]
        page.locator("#uiLanguage").select_option("en")
        english = page.locator("#dirsum").inner_text()
        assert "Per-file export (files named" in english and "5 five-minute periods, 15 audio files (MPEG Layer II)" in english, english[:600]
        page.locator("#uiLanguage").select_option("zh-TW")
        reveal_control(page, "#exportWhole")
        with page.expect_download(timeout=120000) as download:
            tick_channels(page, "A2")
            page.locator("#exportWhole").click()
        saved = out / "synthetic-dm100-A2.zip"
        download.value.save_as(saved)
        with zipfile.ZipFile(saved) as archive:
            receipts = [json.loads(archive.read(n)) for n in archive.namelist() if n.lower().endswith(".json")]
        manifest = next(r for r in receipts if r.get("codec") == "mp2")
        assert manifest["channel"] == "A2" and manifest["channel_config"] == {"kind": "Audio", "number": 2}
        assert "NSR NVR-9000" in manifest["source_format"] and "MPEG-2 Layer II" in manifest["decoder"]
        assert [r["files"] for r in manifest["dm100"]["audio_alignment"]] == [4, 1]
        assert [x["name"] for x in manifest["dm100"]["configured_serials"]] == ["Synthetic GPS", "Synthetic gyro", "Synthetic AIS"]
        assert manifest["dm100"]["settings_file"].endswith("261022,095920,CF,2.xml")
        clock = manifest["clock_check"]
        assert [(x["type"], x["median_s"], x["steps"]) for x in clock["sources"][0]["sentences"]] == [("RMC", -0.95, []), ("GGA", -0.95, [])], clock
        assert "never applied automatically" in clock["rule"]
        units = manifest["screen_selection"]["units"]
        assert len(units) == 2 and sum(len(u["frames"]) for u in units) == 9, units
        recs = manifest["decoder_records"]
        assert [r["decoder_samples"] for r in recs] == [f * DX.FRAME_SAMPLES for f in DX.FRAMES[2]], recs
        assert [bool(r["previous_file_frame"]) for r in recs] == [False, True, True, True, False], recs
        text = json.dumps(receipts, ensure_ascii=False)
        assert DX.VESSEL not in text and DX.ENGINEER not in text
        result["export"] = {"entries": len(receipts) + 1, "decoder_records": len(recs)}
        assert_bounded(diagnostic(page)["stats"], page=page)
        # Choosing the same folder again reads no recording or NMEA file, only the settings file.
        page.reload()   # a page holds one recording: "Change folder" opens it anew
        page.locator("#fdir").set_input_files(made["folder"])
        wait_until(page, lambda: page.locator("#dirsum").get_attribute("aria-busy") is None
                   and "分檔匯出" in page.locator("#dirsum").inner_text(), "index again", timeout=120)
        again = page.locator("#dirsum").inner_text()
        assert "20 個錄音與 Log 檔的路徑、大小和修改時間都沒變" in again, again
        result["kept_index_reused"] = 20
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert_map_only_network(evidence)
        result["ok"] = True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


# A Speex file that starts a new run is decoded from a cold state while the reference continues from the previous
# frames, so its first frames may differ while the decoder settles. A file that continues a run is decoded after the
# previous file and must match to within SPEEX_TOLERANCE.
SPEEX_EARLY_SAMPLES = 40 * DX.SPX_FRAME_SAMPLES
SPEEX_TOLERANCE = 1


def speex_reference(stream: bytes) -> str:
    """The built-in decoder's decode of a whole continuous stream (Node), as base64 16-bit PCM."""
    src = (Path(__file__).parent / "src" / "speex.js").as_posix()
    code = ("const fs=require('fs'),S=require(process.argv[1]),b=new Uint8Array(fs.readFileSync(0));"
            "process.stdout.write(Buffer.from(S.decode(b,'stream').pcm.buffer).toString('base64'));")
    return subprocess.run([shutil.which("node"), "-e", code, src], input=stream, check=True, capture_output=True).stdout.decode()


def synthetic_speex(browser, html: Path, out: Path) -> dict:
    made = DX.make_speex_export(out)
    plan, rate = {}, 16000
    for ch in DX.SPX_FRAMES:
        used = sorted(((p, v) for p, v in made["files"].items() if v["channel"] == ch), key=lambda x: x[1]["index"])
        lay = HX.expected_layout([v["name_ms"] for _, v in used], [v["samples"] for _, v in used], rate=rate)
        ref = speex_reference(b"".join(made["streams"][ch]))
        # FFmpeg's own decoder must give the same length (its samples follow FFmpeg's departures from libspeex).
        assert len(DX.ffmpeg_speex(made["streams"][ch])) == len(base64.b64decode(ref)), ch
        plan[f"A{ch}"] = {"rate": rate, "origin": lay[0]["start"], "ref": ref, "files": [
            {"name": Path(p).name, "start": w["start"], "samples": v["samples"], "at": v["first_frame"] * DX.SPX_FRAME_SAMPLES,
             "newRun": v["index"] == 4, "early": SPEEX_EARLY_SAMPLES if v["index"] == 4 else 0} for (p, v), w in zip(used, lay)]}
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        page.locator("#fdir").set_input_files(made["folder"])
        summary = finish_load(page)
        for text in ("5 個 5 分鐘時段、20 個錄音檔（Speex）、5 個 NMEA 檔", "5 個錄音檔是 0 byte，不使用（A4 5）"):
            assert text in summary, (text, summary)
        labels = page.locator("#ch option").all_inner_texts()
        result["channels"] = labels
        assert len(labels) == 3 and all(f"A{n}" in t and "16 kHz" in t for n, t in zip(range(1, 4), labels)), labels
        compared = page.evaluate(COMPARE_JS, {"plan": plan})
        for ch, c in compared.items():
            assert c["codecs"] == ["speex"] and c["records"] == 5 and c["primed"] == 3, (ch, c)
            for f, want in zip(c["files"], plan[ch]["files"]):
                assert f["maxdiff"] <= SPEEX_TOLERANCE and f["compared"] == want["samples"] - want["early"], (ch, f)
        result["decoded"] = {ch: [[f["maxdiff"], f["early"]] for f in c["files"]] for ch, c in compared.items()}
        t0 = int(DX.T0.timestamp() * 1000)
        seek(page, t0 + 6000)
        result["navigation"] = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "8.0" in result["navigation"][0] and "45.0" in result["navigation"][1], result["navigation"]
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        # RMC carries the next whole second; the TIME line gives the second only: VDR − UTC = −1.00 s.
        for text in ("Synthetic GPS", "Synthetic Co GPS-1", "Synthetic gyro", "GPRMC", "HEHDT", "AIVDM",
                     "輸入 1 Bridge port（channel 1）", "輸入 5 Wing・", "輸入 9 VHF（channel 4）", "channel 是設定檔裡的數字", "共 3 個聲道",
                     "VDR 時間 − RMC 句內 UTC：−1.00秒", "VDR 時間 − ZDA 句內 UTC：−1.00秒",
                     "日期早 1024 週（GPS 週數翻轉，已扣除）", "ZDA 句內的日期比 VDR 時間早了 1024 週，扣除後相差 −1.00秒"):
            assert text in streams, (text, streams[:900])
        assert "未啟用" not in streams, "an input without an enable attribute shown as disabled"
        assert "互相矛盾" not in streams, "a rollover date reported as a contradiction"
        gps = page.locator("#tcgps").text_content()
        assert "RMC 句內 UTC 中位數 −1.00秒" in gps, gps
        content = page.content()
        assert DX.VESSEL not in content and DX.SERIAL_NO not in content, "identity or serial number shown"
        page.locator("#uiLanguage").select_option("en")
        english = page.locator("#dirsum").inner_text()
        assert "20 audio files (Speex)" in english and "5 audio files are 0 bytes and are not used (A4 5)" in english, english[:600]
        page.locator("#uiLanguage").select_option("zh-TW")
        reveal_control(page, "#exportWhole")
        with page.expect_download(timeout=120000) as download:
            tick_channels(page, "A2")
            page.locator("#exportWhole").click()
        saved = out / "synthetic-dm100-speex-A2.zip"
        download.value.save_as(saved)
        with zipfile.ZipFile(saved) as archive:
            receipts = [json.loads(archive.read(n)) for n in archive.namelist() if n.lower().endswith(".json")]
        manifest = next(r for r in receipts if r.get("codec") == "speex")
        assert "raw Speex" in manifest["source_format"] and "libspeex 1.2.1" in manifest["decoder"], manifest["decoder"]
        d = manifest["dm100"]
        assert d["codecs"] == ["speex"] and d["empty_audio_files_not_used"] == {"A4": 5} and [r["files"] for r in d["audio_alignment"]] == [4, 1], d
        assert [x["channel"] for x in d["configured_audio_inputs"]] == [1, 1, None, 4] and all(x["enabled"] is None for x in d["configured_audio_inputs"])
        recs = manifest["decoder_records"]
        assert [r["decoder_samples"] for r in recs] == [f * DX.SPX_FRAME_SAMPLES for f in DX.SPX_FRAMES[2]], recs
        assert [bool(r["previous_file_frames"]) for r in recs] == [False, True, True, True, False], recs
        text = json.dumps(receipts, ensure_ascii=False)
        assert DX.VESSEL not in text and DX.SERIAL_NO not in text
        result["export"] = {"entries": len(receipts) + 1, "decoder_records": len(recs)}
        assert_bounded(diagnostic(page)["stats"], page=page)
        page.reload()   # a page holds one recording: "Change folder" opens it anew
        page.locator("#fdir").set_input_files(made["folder"])
        wait_until(page, lambda: page.locator("#dirsum").get_attribute("aria-busy") is None
                   and "分檔匯出" in page.locator("#dirsum").inner_text(), "index again", timeout=120)
        again = page.locator("#dirsum").inner_text()
        assert "25 個錄音與 Log 檔的路徑、大小和修改時間都沒變" in again, again
        result["kept_index_reused"] = 25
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-dm100")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True,
                                             args=["--mute-audio"], timeout=30000)
        try:
            result = {"synthetic": synthetic(browser, args.html, args.out), "speex": synthetic_speex(browser, args.html, args.out)}
        finally:
            browser.close()
    emit("done", **result)
    return 0 if all(v.get("ok") for v in result.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
