"""Opt-in local Chrome/Edge check of HLD-B exports.

Developer-only; excluded from the colleague package. Builds a synthetic export (hldb_fixture.py) under
output/playwright/vdr-hldb, opens it through the folder picker of the built HTML and checks: the folder summary
(hour folders, MD5 list, the damaged and the empty file, screens not shown), channel names, sample-exact decoding
(every file decoded on its own in the page and compared with the channel at the position the layout gives it),
navigation from the NMEA text, the stream list named from the settings file (and that the vessel identity in its
[General] section is never shown), a whole-channel export receipt, and that choosing the folder again reuses
the kept index. Browser audio is muted; outgoing requests other than map tiles fail the check.
"""
from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path
import sys
import zipfile

import hldb_fixture as HX
from verify_furuno import bar_fits_one_row, emit, finish_load, first_screens, radar_ready, screens_shown, seek, wait_until
from verify_longform import BROWSERS, ROOT, assert_bounded, assert_map_only_network, diagnostic, open_page, reveal_control, tick_channels

COMPARE_JS = """async ({plan}) => {
  const d = window.__vdrReview, b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)), out = {};
  const q = v => { v = Math.max(-1, Math.min(1, v)); return Math.round(v * (v < 0 ? 32768 : 32767)); };
  for (const [ch, p] of Object.entries(plan)) {
    const parts = [];
    for (let s = 0; s < d.store.duration; s += 100) {
      const r = await d.store.readRange(ch, s, Math.min(d.store.duration, s + 100));
      parts.push({ pcm: r.pcm, sources: r.sources });
    }
    const total = parts.reduce((n, x) => n + x.pcm.length, 0), pcm = new Int16Array(total);
    let o = 0; for (const x of parts) { pcm.set(x.pcm, o); o += x.pcm.length; }
    const windowStart = Math.round((d.W0 - p.origin) * p.rate / 1000);
    const files = [];
    for (const f of p.files) {
      const audio = await new OfflineAudioContext(1, 1, p.rate).decodeAudioData(b64(f.data).buffer);
      const x = audio.getChannelData(0), first = Math.round((f.start - p.origin) * p.rate / 1000) - windowStart;
      let maxdiff = 0, compared = 0;
      for (let k = 0; k < x.length; k++) { const j = first + k; if (j < 0 || j >= pcm.length) continue; maxdiff = Math.max(maxdiff, Math.abs(q(x[k]) - pcm[j])); compared++; }
      files.push({ name: f.name, samples: x.length, maxdiff, compared });
    }
    const sources = parts.flatMap(x => x.sources).filter((s, i, a) => a.findIndex(y => y.file === s.file) === i);
    out[ch] = { files, codecs: [...new Set(sources.map(s => s.codec))], records: sources.length, gaps: d.store.channels[ch].qa.gaps.length };
  }
  return out;
}"""


def synthetic(browser, html: Path, out: Path) -> dict:
    made = HX.make_export(out)
    vdr, rate = Path(made["vdr"]), HX.RATE
    plan = {}
    for ch in range(1, 5):
        used = sorted(((p, v) for p, v in made["files"].items() if v["channel"] == ch and v["samples"] and (ch, v["index"]) != HX.DAMAGED),
                      key=lambda x: x[1]["index"])
        lay = HX.expected_layout([v["name_ms"] for _, v in used], [v["samples"] for _, v in used])
        plan[f"A{ch}"] = {"rate": rate, "origin": lay[0]["start"], "files": [
            {"name": Path(p).name, "start": w["start"], "data": base64.b64encode((vdr / p).read_bytes()).decode()} for (p, _), w in zip(used, lay)]}
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        page.locator("#fdir").set_input_files(made["folder"])
        summary = finish_load(page)
        for text in ("HLD-B 匯出資料：2 個小時資料夾、20 個錄音檔、5 個 NMEA 檔", "24 個檔和 VDR 自己的 MD5 清單（digest.txt）相同",
                     "1 個檔和 digest.txt 記的 MD5 不同", "20261023100020_3.ogg", "1 個錄音檔是空的（0 byte），不使用",
                     "畫面檔（.hlv）20 個：H.264 的 High 4:4:4 舊版規格（profile 144，已從標準移除）"):
            assert text in summary, (text, summary)
        labels = page.locator("#ch option").all_inner_texts()
        result["channels"] = labels
        assert len(labels) == 4 and all(f"A{n}" in t and f"Audio {n}" in t for n, t in zip(range(1, 5), labels)), labels
        compared = page.evaluate(COMPARE_JS, {"plan": plan})
        for ch, c in compared.items():
            assert c["codecs"] == ["ogg"] and c["records"] == len(plan[ch]["files"]), (ch, c)
            for f in c["files"]:
                assert f["samples"] == HX.FILE_SAMPLES and f["compared"] == f["samples"] and f["maxdiff"] == 0, (ch, f)
            assert c["gaps"] >= 1, (ch, c)     # the clock correction leaves a gap between runs
        result["decoded"] = {ch: len(c["files"]) for ch, c in compared.items()}
        t0 = int(HX.T0.timestamp() * 1000)
        seek(page, t0 + 6000)
        result["navigation"] = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "8.0" in result["navigation"][0] and "45.0" in result["navigation"][1], result["navigation"]
        # An enlarged panel has larger pictures, not more of them.
        first_screens(page, page.eval_on_selector_all("#radarGrid figure", "f => f.map(x => x.dataset.member)"))
        first = screens_shown(page)
        page.locator(".area-full[data-area=radar]").click()
        large = screens_shown(page)
        assert large["members"] == first["members"] and all(a > b for a, b in zip(large["room"], first["room"])), (first, large)
        page.locator(".area-full[data-area=radar]").click()
        assert screens_shown(page) == first, (first, screens_shown(page))
        # Contacts and converter counts ($VRXDR), named and scaled by the settings file.
        page.locator("#digitalDetails").evaluate("n => { n.open = true; }")
        page.wait_for_function("document.querySelector('#digitalNow')?.innerText.includes('RELEASED')", timeout=30000)
        now = page.locator("#digitalNow tr").all_inner_texts()
        # The state of the watch alarm carries its name in the sentence and stands beside them.
        assert len(now) == 3 and "Synthetic NFU port" in now[0] and "或更早" in now[0] and "Synthetic watch alarm｜TEST STANDBY" in now[1] and "狀態 0" in now[1] and "狀態 0" in now[2], now
        changes = page.locator("#digitalList table.changes tbody tr").all_inner_texts()
        assert len(changes) == 3 and "RELEASED → PUSHED" in changes[0] and "狀態 0 → 狀態 1" in changes[1] and "PUSHED → RELEASED" in changes[2], changes
        assert "50.0 R/MIN" in page.locator("#analogNow").inner_text() and "1500" in page.locator("#analogNow").inner_text()
        seek(page, t0 + 35000)
        page.wait_for_function("document.querySelector('#digitalNow').innerText.includes('PUSHED')", timeout=30000)
        # Without RPM sentences the scaled input is the speed in the conning panel, under its own name.
        page.locator("#conningDetails").evaluate("n => { n.open = true; }")
        assert "轉速（Synthetic shaft rotation speed）" in page.locator("#conningList").inner_text(), page.locator("#conningList").inner_text()
        # The telegraph comes as position codes, on the input that the settings call the telegraph; the answer follows later.
        seek(page, t0 + 33500)
        page.wait_for_function("document.querySelector('#conningList').innerText.includes('指令 半速後退／回應 停俥')", timeout=30000)
        seek(page, t0 + 37000)
        page.wait_for_function("document.querySelector('#conningList').innerText.includes('半速後退') && !document.querySelector('#conningList').innerText.includes('停俥')", timeout=30000)
        # Screens: the H.264 pictures are decoded in a background worker and shown by the time stored with each picture.
        page.locator("#radarDetails").evaluate("n => { n.open = true; }")
        seek(page, t0 + 6000)
        # The tab opened below made the panel low: the same screens are shown.
        result["first_screens"] = screens_shown(page)["members"]
        assert result["first_screens"] == first["members"] and page.locator("#conningDetails").evaluate("e => e.open"), (first, result["first_screens"])
        assert page.locator("#radarTabs [data-k='0']").get_attribute("aria-pressed") == "true"
        page.locator("#radarTabs [data-k='all']").click()
        units = radar_ready(page, 4)
        result["screens"] = [{"member": u["member"], "width": u["width"]} for u in units]
        assert [u["member"] for u in units] == ["1", "2", "3", "4"] and all(u["width"] == 128 for u in units), units
        assert units[0]["caption"].startswith("畫面 1"), units
        note = page.locator("#radarNote").text_content()
        assert "時間是 VDR 系統時間" in note, note[:300]
        # Later in the same files, a later file, then back to an earlier picture (decoded again from the file's IDR).
        for ms in (t0 + 18500, t0 + 30000, t0 + 3000):
            seek(page, ms)
            radar_ready(page, 4)
        page.locator("#radarGrid figure[data-member='2'] img").click()
        page.wait_for_function("document.querySelector('#radarDialog').open && document.querySelector('#radarBig').naturalWidth === 128", timeout=30000)
        assert page.locator("#radarBigCap").inner_text().startswith("畫面 2")
        # Four screens are a menu under the enlarged picture.
        assert page.locator("#radarSwitch select option").all_text_contents() == ["畫面 1", "畫面 2", "畫面 3", "畫面 4"] and page.locator("#radarSwitch select").input_value() == "1"
        page.locator("#radarSwitch select").select_option("2")
        page.wait_for_function("document.querySelector('#radarBigCap').innerText.startsWith('畫面 3') && document.querySelector('#radarBig').naturalWidth === 128", timeout=30000)
        result["bar"] = bar_fits_one_row(page)
        page.keyboard.press("Escape")
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        streams = page.locator("#streamList").inner_text()
        # The screen file whose MD5 differs from digest.txt is listed as unreadable.
        assert "有 1 張畫面讀不出來，不顯示：畫面檔（.hlv）的 MD5 和 digest.txt 記的不同" in streams, streams[:800]
        for text in ("Synthetic GPS", "Synthetic gyro", "Synthetic AIS", "GPRMC", "HEHDT", "VRXDR", "感測器輸入", "數位輸入（設定啟用 3 個）", "類比輸入（設定啟用 1 個）",
                     "設定檔裡的錄音輸入：Line1 Synthetic bridge mic 1", "Line4 Synthetic VHF 1"):
            assert text in streams, (text, streams[:800])
        assert "SYNTHETIC TEST VESSEL" not in page.content(), "vessel identity shown"
        result["stream_rows"] = page.locator("#streamList table.streams tbody tr").count()
        assert result["stream_rows"] == 5, result["stream_rows"]
        page.locator("#uiLanguage").select_option("en")
        english = page.locator("#dirsum").inner_text()
        assert "HLD-B export: 2 hour folders" in english and "differ from the MD5 in digest.txt" in english, english[:600]
        page.locator("#uiLanguage").select_option("zh-TW")
        reveal_control(page, "#exportWhole")
        with page.expect_download(timeout=120000) as download:
            tick_channels(page, "A1")
            page.locator("#exportWhole").click()
        saved = out / "synthetic-hldb-A1.zip"
        download.value.save_as(saved)
        with zipfile.ZipFile(saved) as archive:
            receipts = [json.loads(archive.read(n)) for n in archive.namelist() if n.lower().endswith(".json")]
        manifest = next(r for r in receipts if r.get("codec") == "ogg")
        assert manifest["channel"] == "A1" and manifest["channel_config"] == {"kind": "Audio", "number": 1}
        assert "HLD-B" in manifest["source_format"] and manifest["hldb"]["digest_md5"]["files"] == 24
        mismatched = manifest["hldb"]["digest_md5"]["mismatched"]
        assert len(mismatched) == 1 and mismatched[0].endswith("VDR/2026102310/20261023100020_3.ogg"), mismatched
        assert [r["files"] for r in manifest["hldb"]["audio_alignment"]] == [4, 1]
        assert [x["name"] for x in manifest["hldb"]["configured_serials"]] == ["Synthetic GPS", "Synthetic gyro", "Synthetic AIS", "Synthetic TELEGRAPH", "Synthetic watch alarm"]
        assert len(manifest["decoder_records"]) == 5, manifest["decoder_records"]
        assert all(r["decoder_samples"] == HX.FILE_SAMPLES for r in manifest["decoder_records"]), manifest["decoder_records"]
        assert "SYNTHETIC TEST VESSEL" not in json.dumps(receipts)
        sel = manifest["screen_selection"]
        assert "JM 9.2" in sel["image_decoder"] and [u["member"] for u in sel["units"]] == ["1", "2", "3", "4"], sel.get("image_decoder")
        assert all("picture_index" in f for u in sel["units"] for f in u["frames"]) and sel["units"][0]["frame_count"] >= 40, sel["units"][0]["frame_count"]
        result["export"] = {"entries": len(receipts) + 1, "decoder_records": len(manifest["decoder_records"])}
        assert_bounded(diagnostic(page)["stats"], page=page)
        # Choosing the same folder again compares no recording, only digest.txt and the settings files.
        page.reload()   # a page holds one recording: "Change folder" opens it anew
        page.locator("#fdir").set_input_files(made["folder"])
        wait_until(page, lambda: page.locator("#dirsum").get_attribute("aria-busy") is None
                   and "HLD-B" in page.locator("#dirsum").inner_text(), "index again", timeout=120)
        again = page.locator("#dirsum").inner_text()
        assert "24 個檔和 VDR 自己的 MD5 清單（digest.txt）相同（本次比對 0 個，另 24 個沿用" in again, again
        result["kept_index_reused"] = 24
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
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-hldb")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True,
                                             args=["--mute-audio"], timeout=30000)
        try:
            result = {"synthetic": synthetic(browser, args.html, args.out)}
        finally:
            browser.close()
    emit("done", **result)
    return 0 if all(v.get("ok") for v in result.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
