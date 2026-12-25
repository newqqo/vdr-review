"""Opt-in local Chrome/Edge check of Danelec download files (.vee).

Developer-only; excluded from the colleague package. Builds a synthetic download file (vee_fixture.py) under
output/playwright/vdr-vee, opens its folder through the folder picker of the built HTML and checks: the folder
summary (periods, channels, screens, the damaged audio record), channel names, decoding against FFmpeg (each channel's
continuous MPEG Layer III stream decoded by FFmpeg's float decoder and compared, to one 16-bit step, with the channel at
the positions the layout gives each period; the period after the damaged one starts cold and only its first 8 frames
may differ), navigation from the NMEA records, the clock check (sentences 0.4 s ahead of the VDR time, then a 1 s VDR
clock correction listed as a step), the screens shown at the playback position, a whole-channel export receipt, and
that choosing the folder again reuses the kept index. A second file, arranged as on the long-term medium, has contacts named
by its layout: their states and changes, and one that changes all the time and is therefore no event. Browser audio is muted; outgoing requests other than map tiles
fail the check.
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

import vee_fixture as VX
from verify_furuno import emit, finish_load, first_screens, radar_ready, screens_shown, seek, tab_count, wait_until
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
      let maxdiff = 0, compared = 0;
      for (let k = f.early; k < f.samples; k++) {
        const j = first + k; if (j < 0 || j >= pcm.length) continue;
        maxdiff = Math.max(maxdiff, Math.abs(ref[f.at + k] - pcm[j])); compared++;
      }
      files.push({ maxdiff, compared });
    }
    const sources = parts.flatMap(x => x.sources).filter((s, i, a) => a.findIndex(y => y.file === s.file) === i);
    out[ch] = { files, codecs: [...new Set(sources.map(s => s.codec))], records: sources.length,
      primed: sources.filter(s => s.vee?.previous_period_frames).length, overlaps: d.store.channels[ch].qa.overlaps.length };
  }
  return out;
}"""


def reference(stream: bytes) -> str:
    """FFmpeg's float decode of a whole stream, rounded to 16 bits like the tool, as base64."""
    raw = subprocess.run([shutil.which("ffmpeg"), "-hide_banner", "-loglevel", "error", "-c:a", "mp3float", "-f", "mp3", "-i", "pipe:0",
                          "-f", "f32le", "-"], input=stream, check=True, capture_output=True).stdout
    floats = array.array("f", raw)
    ints = array.array("h", (max(-32768, min(32767, round(v * 32768))) for v in floats))
    return base64.b64encode(ints.tobytes()).decode()


def size_text(n: int) -> str:
    """view_util.js sizeText: B, KB or MB (1024-based; one decimal under 10)."""
    if n < 1024:
        return f"{n} B"
    if n < 1048576:
        return f"{n / 1024:.{1 if n < 10240 else 0}f} KB"
    return f"{n / 1048576:.{1 if n < 10485760 else 0}f} MB"


def synthetic(browser, html: Path, out: Path) -> dict:
    made = VX.make_export(out)
    periods = made["periods"]
    plan = {f"A{ch}": {"rate": VX.RATE, "origin": periods[0]["audio_start"], "ref": reference(made["streams"][ch]), "files": [
        {"start": p["audio_start"], "samples": p["frames"] * VX.FRAME_SAMPLES, "at": p["first_frame"] * VX.FRAME_SAMPLES,
         "early": 0 if k == 0 or not periods[k - 1]["broken"] else 8 * VX.FRAME_SAMPLES}
        for k, p in enumerate(periods)]} for ch in VX.TONES}
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        usual = page.viewport_size
        page.set_viewport_size({"width": 1920, "height": 1080})  # a tall area at the start, for the first screens below
        page.locator("#fdir").set_input_files(made["folder"])
        summary = finish_load(page)
        # Two damaged sections: the damaged audio record and the screen record whose tag is cut off. That record and the
        # record of an unknown type are the two places whose data belongs to no known section.
        unknown = size_text(made["unread"]["unrecognized"])
        for text in ("Danelec 下載檔（.vee）：10 個 15 秒時段、3 個聲道（MPEG Layer III）、NMEA、畫面 40 張（S1・S2・S3・S4）",
                     "2 個區段有損壞的資料，只讀到損壞處之前",
                     f"⚠ 2 處、共 {unknown} 的資料不屬於任何已知的區段，沒有讀取：可能是損壞，或是本工具還不認得的記錄"):
            assert text in summary, (text, summary)
        result["unrecognized"] = unknown
        labels = page.locator("#ch option").all_inner_texts()
        result["channels"] = labels
        assert len(labels) == 3 and all(f"A{n}" in t and "16 kHz" in t for n, t in zip(range(1, 4), labels)), labels
        compared = page.evaluate(COMPARE_JS, {"plan": plan})
        for ch, c in compared.items():
            assert c["codecs"] == ["mp3"] and c["records"] == 10 and c["primed"] == 8, (ch, c)
            for f, want in zip(c["files"], plan[ch]["files"]):
                assert f["maxdiff"] <= 1 and f["compared"] == want["samples"] - want["early"], (ch, f, want)
        result["decoded"] = {ch: max(f["maxdiff"] for f in c["files"]) for ch, c in compared.items()}
        t0 = int(VX.T0.timestamp() * 1000)
        seek(page, t0 + 20000)
        result["navigation"] = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "8.0" in result["navigation"][0] and "45.0" in result["navigation"][1], result["navigation"]
        page.locator("#radarDetails").evaluate("n => { n.open = true; }")
        seek(page, t0 + 20000)
        # A radar and the ECDIS come before a second radar; a tall area has room for both. A smaller window keeps them.
        result["first_screens"] = first_screens(page, ["S1", "S3", "S2", "S4"])
        assert result["first_screens"][:1] == ["S1"] and "S3" in result["first_screens"], result["first_screens"]
        page.set_viewport_size(usual)
        assert screens_shown(page)["members"] == result["first_screens"], screens_shown(page)
        assert page.locator("#radarTabs [data-k='0']").get_attribute("aria-pressed") == "true"
        page.locator("#radarTabs [data-k='all']").click()
        units = radar_ready(page, 4)
        result["screens"] = [{"member": u["member"], "width": u["width"], "caption": u["caption"]} for u in units]
        assert [u["member"] for u in units] == ["S1", "S2", "S3", "S4"] and all(u["width"] == VX.SCREEN_W for u in units), units
        assert "VDR 收到時間" in units[0]["state"], units
        # Tagged screens are named after their source; the ECDIS one (a JPEG) is timed by its tag, the radar one is on standby.
        by = {u["member"]: u for u in units}
        assert by["S1"]["caption"].startswith("畫面 S1") and by["S3"]["caption"].startswith("ECDIS 1"), units
        assert "ECDIS1 · ECDIS.1" in by["S3"]["caption"] and by["S4"]["caption"].startswith("雷達 2（X 波段）"), units
        assert "畫面時間" in by["S3"]["state"] and "雷達待機中" in by["S4"]["state"] and "VDR 收到時間" in by["S4"]["state"], units
        # The ECDIS screen lists the charts in use from the latest chart record at or before it; the radar lists none.
        # Later, after the charts change, it lists the new ones.
        first, second = (VX.CHART_RECORDS[k] for k in sorted(VX.CHART_RECORDS))
        listed = lambda charts: "使用中海圖：" + "、".join(f"{c}（第 {e} 版、更新 {u or '—'}）" for c, e, u in charts)
        assert listed(first) in by["S3"]["state"] and "使用中海圖" not in by["S4"]["state"], units
        seek(page, t0 + 100000)
        page.wait_for_function("t => document.querySelector('#radarGrid figure[data-member=S3] .radar-state').textContent.includes(t)",
                               arg=listed(second), timeout=30000)
        # #238: a narrow picture gives the number of charts, with the list in the tooltip.
        brief = page.locator("#radarGrid figure[data-member=S3] .radar-state .charts")
        assert brief.text_content() == f" · 海圖 {len(second)} 幅" and brief.get_attribute("title") == listed(second), brief.text_content()
        # #238: during playback the next picture replaces the one on show without a gap.
        # The next pictures: S1 at 31.4 s, S2 at 34.2 s, S4 at 36.6 s and, by its tag, S3 at 38.8 s.
        seek(page, t0 + 30000)
        radar_ready(page, 4)
        swaps = page.evaluate("""async () => { const seen = [], player = __vdrReview.player;
          const watch = new MutationObserver(all => { for (const m of all) seen.push([m.target.closest('figure').dataset.member, m.attributeName, m.target.hidden]); });
          for (const i of document.querySelectorAll('#radarGrid img')) watch.observe(i, {attributes: true, attributeFilter: ['src', 'hidden']});
          player.playbackRate = 4; await player.play();
          for (let n = 0; n < 200 && player.currentTime < 41; n++) await new Promise(done => setTimeout(done, 100));
          player.pause(); player.playbackRate = 1; await new Promise(done => setTimeout(done, 300)); watch.disconnect(); return {seen, at: player.currentTime}; }""")
        assert {m for m, name, _ in swaps["seen"] if name == "src"} == {"S1", "S2", "S3", "S4"}, swaps
        assert not any(gone for _, _, gone in swaps["seen"]), swaps
        result["charts"] = [len(first), len(second)]
        seek(page, t0 + 20000)
        note = page.locator("#radarNote").text_content()
        assert "時間是 VDR 系統時間" in note, note[:300]
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        result["clock"] = [line for line in streams.splitlines() if "UTC" in line][:6]
        for text in ("GPRMC", "HEHDT", "VDR 時間 − ZDA 句內 UTC：−0.40秒"):
            assert text in streams, (text, streams[:1200])
        assert "跳動" in streams, "the 1 s VDR clock correction is not listed"
        assert "下載檔中沒有讀取的部分" in streams and f"不屬於任何已知區段的資料 {unknown}（2 處）" in streams, streams[-800:]
        assert f"時段以外的檔頭與檔尾 {size_text(made['unread']['outside'])}" in streams, streams[-800:]
        gps = page.locator("#tcgps").text_content()
        assert gps.startswith("GPS 參考：") and "不自動套用" in gps, gps
        page.locator("#uiLanguage").select_option("en")
        english = page.locator("#dirsum").inner_text()
        assert "Danelec download file (.vee): 10 15-second periods, 3 channels (MPEG Layer III), NMEA, 40 screens (S1, S2, S3, S4)" in english, english[:600]
        assert f"2 places ({unknown} in all) hold data that belongs to no known section and were not read" in english, english[:900]
        page.locator("#uiLanguage").select_option("zh-TW")
        reveal_control(page, "#exportWhole")
        with page.expect_download(timeout=120000) as download:
            tick_channels(page, "A2")
            page.locator("#exportWhole").click()
        saved = out / "synthetic-vee-A2.zip"
        download.value.save_as(saved)
        with zipfile.ZipFile(saved) as archive:
            receipts = [json.loads(archive.read(n)) for n in archive.namelist() if n.lower().endswith(".json")]
        manifest = next(r for r in receipts if r.get("codec") == "mp3")
        assert manifest["channel"] == "A2" and manifest["channel_config"] == {"kind": "Audio", "number": 2}
        assert "Danelec VDR download file" in manifest["source_format"] and "Layer III" in manifest["decoder"]
        v = manifest["vee"]
        assert v["periods"] == 10 and v["periods_used"] == 10 and v["sections_read_up_to_damage"] == {"audio": 1, "nmea": 0}
        u = v["unread_bytes"]
        assert (u["unrecognized"], u["unrecognized_places"], u["outside_periods"]) == (
            made["unread"]["unrecognized"], 2, made["unread"]["outside"]) and "3F 06 FC 4A" in u["note"], u
        assert [r["periods"] for r in v["audio_alignment"]] == [6, 3, 1] and v["screen_units"] == ["S1", "S2", "S3", "S4"]
        recs = manifest["decoder_records"]
        assert [r["decoder_samples"] for r in recs] == [p["frames"] * VX.FRAME_SAMPLES for p in periods], recs
        assert [bool(r["previous_period_frames"]) for r in recs] == [False] + [True] * 8 + [False], recs
        clock = manifest["clock_check"]
        assert any(x["type"] == "ZDA" and x["median_s"] == -0.4 for s in clock["sources"] for x in s["sentences"]), clock
        result["export"] = {"entries": len(receipts) + 1, "decoder_records": len(recs)}
        assert_bounded(diagnostic(page)["stats"], page=page)
        # Choosing the same folder again reads only the period index kept in the browser.
        page.reload()   # a page holds one recording: "Change folder" opens it anew
        page.locator("#fdir").set_input_files(made["folder"])
        wait_until(page, lambda: page.locator("#dirsum").get_attribute("aria-busy") is None
                   and "Danelec 下載檔" in page.locator("#dirsum").inner_text(), "index again", timeout=120)
        again = page.locator("#dirsum").inner_text()
        assert "1 個錄音與 Log 檔的路徑、大小和修改時間都沒變" in again, again
        result["kept_index_reused"] = True
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert_map_only_network(evidence)
        result["ok"] = True
    finally:
        result["page_errors"] = evidence["page_errors"]
        context.close()
    return result


def contacts(browser, html: Path, out: Path) -> dict:
    folder = out / "fixture_vee_long"
    folder.mkdir(parents=True, exist_ok=True)
    made = VX.make_export(out)
    on, off = VX.contact_sentence("0A", 2, 23), VX.contact_sentence("0A", 2)
    # The door shuts after 60 s; the order changes three times in every period.
    periods = [VX.sector_period(made, k, network=[on, off, on, off] if k >= 4 else [VX.contact_sentence("0A", 23), VX.contact_sentence("0A")] * 2) for k in range(10)]
    (folder / "long.vee").write_bytes(VX.sector_file(periods, layout=VX.contact_layout(), long_term=True))
    context, page, evidence = open_page(browser, html, True)
    try:
        page.locator("#fdir").set_input_files(str(folder))
        finish_load(page)
        t0 = int(VX.T0.timestamp() * 1000)
        page.locator("#digitalDetails").evaluate("n => { n.open = true; }")
        seek(page, t0 + 30000)
        page.wait_for_function("document.querySelector('#digitalNow')?.innerText.includes('OPEN')", timeout=30000)
        now = page.locator("#digitalNow tr").all_inner_texts()
        assert len(now) == 2 and now[0].startswith("TEST DOOR\tOPEN") and now[1].startswith("TEST ORDER"), now
        seek(page, t0 + 70000)
        page.wait_for_function("document.querySelector('#digitalNow').innerText.includes('SHUT')", timeout=30000)
        assert tab_count(page, "digitalCount") == ("1", "（1 次）"), tab_count(page, "digitalCount")
        rows = page.locator("#digitalList table.changes tbody tr")
        assert "OPEN → SHUT" in rows.first.inner_text() and rows.count() == 1
        assert "其中 1 個變化頻繁" in page.locator("#digitalList").inner_text()
        page.locator("#digitalNow [data-only]").nth(1).click()
        often = rows.count()
        assert often >= 20 and all("TEST ORDER" in x for x in rows.all_inner_texts()), often
        page.locator("#digitalList .changes-of [data-only]").click()
        assert rows.count() == 1
        assert not evidence["page_errors"] and not evidence["console_errors"], evidence
        assert_map_only_network(evidence)
        return {"ok": True, "often": often}
    finally:
        context.close()


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-vee")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True,
                                             args=["--mute-audio"], timeout=30000)
        try:
            result = {"synthetic": synthetic(browser, args.html, args.out), "contacts": contacts(browser, args.html, args.out)}
        finally:
            browser.close()
    emit("done", **result)
    return 0 if all(v.get("ok") for v in result.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
