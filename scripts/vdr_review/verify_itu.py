"""Opt-in local Chrome/Edge check of exports with one folder per minute and G.722.1 audio (.itu).

Developer-only; excluded from the colleague package. Builds a synthetic export (itu_fixture.py) under
output/playwright/vdr-itu, opens it through the folder picker of the built HTML and checks: the folder summary (minutes,
files that are not audio, the file with odd blocks, the short file, the PCM copy), channel names, navigation from the
NMEA files, the clock check (VDR time 5 s behind the sentences' UTC, to the second), the serial port names and
microphones from the settings file, that the settings file's identity section (vessel name, password) is never shown or
exported, an export receipt, and that choosing the folder again reuses the kept index. Browser audio is muted; outgoing
requests other than map tiles fail the check.

The G.722.1 decoder is built in only where it is present locally. With it, each channel is compared with the per-file
decode by Node (src/itu.js with src/g7221.js) at the place the layout gives each minute, sample for sample; without it,
the summary must say the build cannot play the audio, and reading audio must fail with that message.
"""
from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

import itu_fixture as IX
from verify_furuno import emit, finish_load, seek, wait_until
from verify_longform import BROWSERS, ROOT, assert_bounded, assert_map_only_network, diagnostic, open_page, reveal_control

SRC = ROOT / "scripts" / "vdr_review" / "src"
DECODE_JS = """
const fs = require('fs'); global.VDRG7221 = require(process.argv[1] + '/g7221.js');
const I = require(process.argv[1] + '/itu.js'), out = {};
for (const p of JSON.parse(fs.readFileSync(0, 'utf8'))) out[p] = Buffer.from(I.decode(new Uint8Array(fs.readFileSync(p)), p).pcm.buffer).toString('base64');
console.log(JSON.stringify(out));
"""
COMPARE_JS = """async ({plan}) => {
  const d = window.__vdrReview, out = {};
  for (const [ch, files] of Object.entries(plan)) {
    const parts = [];
    for (let s = 0; s < d.store.duration; s += 60) parts.push(await d.store.readRange(ch, s, Math.min(d.store.duration, s + 60)));
    const total = parts.reduce((n, x) => n + x.pcm.length, 0), pcm = new Int16Array(total);
    let o = 0; for (const x of parts) { pcm.set(x.pcm, o); o += x.pcm.length; }
    const windowStart = d.W0, res = [];
    for (const f of files) {
      const ref = new Int16Array(Uint8Array.from(atob(f.ref), c => c.charCodeAt(0)).buffer);
      const first = Math.round((f.start - windowStart) * 16);   // 16 samples per ms
      let differing = 0, compared = 0;
      for (let k = 0; k < ref.length; k++) { const j = first + k; if (j < 0 || j >= pcm.length) continue; compared++; if (pcm[j] !== ref[k]) differing++; }
      res.push({ differing, compared, samples: ref.length });
    }
    const sources = parts.flatMap(x => x.sources).filter((s, i, a) => a.findIndex(y => y.file === s.file) === i);
    out[ch] = { files: res, codecs: [...new Set(sources.map(s => s.codec))], records: sources.length, bad: d.store.channels[ch].qa.bad.length };
  }
  return out;
}"""


def references(made: dict) -> dict:
    """Per-file decode by Node of every audio file, as base64 16-bit PCM."""
    paths = [p for p, f in made["files"].items() if f["audio"]]
    run = subprocess.run([shutil.which("node"), "-e", DECODE_JS, SRC.as_posix()], input=json.dumps(paths), check=True,
                         capture_output=True, text=True, encoding="utf-8", timeout=300)
    return json.loads(run.stdout)


def synthetic(browser, html: Path, out: Path) -> dict:
    made = IX.make_export(out)
    context, page, evidence = open_page(browser, html, True)
    result = {"ok": False}
    try:
        page.locator("#fdir").set_input_files(made["folder"])
        summary = finish_load(page)
        decoder = page.evaluate("!!window.VDRG7221")
        result["decoder"] = decoder
        for text in ("每分鐘一個資料夾的匯出（G.722.1 錄音 .itu）：5 分鐘、15 個錄音檔、20 個 NMEA 檔",
                     "3 個 .itu 檔不是 G.722.1 錄音", "不使用：A1 1 個・A2 1 個・A4 1 個",
                     "1 個 .itu 檔有部分區塊不是 G.722.1 音框（共 10 個區塊）",
                     "1 個檔比同聲道其他檔短（A4 1 個；", "另有 1 個同一分鐘的 .wav（16 位元 PCM），不使用"):
            assert text in summary, (text, summary)
        assert ("沒有內含 G.722.1 解碼器" in summary) is not decoder, summary
        labels = page.locator("#ch option").all_inner_texts()
        result["channels"] = labels
        assert [t.split("（")[0] for t in labels] == ["A1", "A2", "A4"] and all("16 kHz" in t for t in labels), labels
        if decoder:
            refs = references(made)
            # Every file starts at its folder's minute: the files run on end to end, and the short one ends its run.
            plan = {f"A{ch}": [{"start": made["t0"] + f["minute"] * 60000, "ref": refs[p]}
                               for p, f in made["files"].items() if f["audio"] and f["channel"] == ch] for ch in IX.CHANNELS}
            compared = page.evaluate(COMPARE_JS, {"plan": plan})
            for ch, c in compared.items():
                assert c["codecs"] == ["g7221"] and c["records"] == 4 and c["bad"] == 0, (ch, c)
                for f in c["files"]:
                    assert f["differing"] == 0 and f["compared"] == f["samples"], (ch, c["files"])
            result["decoded"] = {ch: sum(f["compared"] for f in c["files"]) for ch, c in compared.items()}
        else:
            # Files that cannot be decoded play as silence and are listed with the reason.
            failure = page.evaluate("async () => { const d = __vdrReview; await d.store.readRange('A1', 0, 1);"
                                    " return d.store.channels.A1.qa.bad.map(b => b.reason); }")
            assert len(failure) == 1 and "G.722.1" in failure[0], failure
            result["no_decoder_message"] = True
        seek(page, made["t0"] + 30000)
        result["navigation"] = [page.locator(s).text_content() for s in ("#vsog", "#vhdg")]
        assert "8.0" in result["navigation"][0] and "45.0" in result["navigation"][1], result["navigation"]
        page.locator("#streamDetails").evaluate("n => { n.open = true; }")
        page.wait_for_timeout(500)
        streams = page.locator("#streamList").inner_text()
        for text in ("COM1｜GGA,RMC,ZDA", "COM2｜HDG,HDT", "COM4 未啟用｜VDM,VDO", "VDR 時間 − RMC 句內 UTC：−5.00秒",
                     "VDR 時間只到秒，1 秒以內的變化不列為跳動", "A1 ← MIC 1 Bridge centre・MIC 2 Port wing・MIC 3 Stbd wing",
                     "A4 ← MIC 10 VHF 1・MIC 11 VHF 2・MIC 12 VHF 3"):
            assert text in streams, (text, streams[:1500])
        assert "跳動 1 次" not in streams, streams[:1500]
        gps = page.locator("#tcgps").text_content()
        assert "−5.00秒" in gps and "不自動套用" in gps, gps
        page.locator("#uiLanguage").select_option("en")
        english = page.locator("#dirsum").inner_text()
        assert "Export with one folder per minute (G.722.1 audio, .itu): 5 minutes, 15 audio files, 20 NMEA files" in english, english[:800]
        assert "A1: 1, A2: 1, A4: 1" in english, english[:800]
        page.locator("#uiLanguage").select_option("zh-TW")
        if decoder:
            reveal_control(page, "#exportWhole")
            with page.expect_download(timeout=120000) as download:
                page.locator("#exportChannel").select_option("A2")
                page.locator("#exportWhole").click()
            saved = out / "synthetic-itu-A2.zip"
            download.value.save_as(saved)
            with zipfile.ZipFile(saved) as archive:
                receipts = [json.loads(archive.read(n)) for n in archive.namelist() if n.lower().endswith(".json")]
            manifest = next(r for r in receipts if r.get("codec") == "g7221")
            assert manifest["channel"] == "A2" and "G.722.1" in manifest["decoder"]
            recs = manifest["decoder_records"]
            assert len(recs) == 4 and [r["blocks_not_g7221"] for r in recs] == [0, 10, 0, 0], recs
            assert all(r["frames_failing_checks"] == 0 for r in recs), recs
            assert manifest["itu"]["minutes"] == 5 and manifest["itu"]["files_not_audio"] == {"A1": 1, "A2": 1, "A4": 1}
            assert [m["input"] for m in manifest["itu"]["configured_microphones"]] == [4, 5, 6]
            text = json.dumps(receipts, ensure_ascii=False)
            assert IX.VESSEL not in text and IX.PASSWORD not in text
            result["export"] = {"entries": len(receipts) + 1, "decoder_records": len(recs)}
        page_text = page.locator("body").inner_text()
        assert IX.VESSEL not in page_text and IX.PASSWORD not in page_text
        assert_bounded(diagnostic(page)["stats"])
        # Choosing the same folder again reads none of the minute files, only the settings file.
        page.locator("#fdir").set_input_files(made["folder"])
        wait_until(page, lambda: page.locator("#dirsum").get_attribute("aria-busy") is None
                   and "每分鐘一個資料夾" in page.locator("#dirsum").inner_text(), "index again", timeout=120)
        again = page.locator("#dirsum").inner_text()
        assert "35 個錄音與 Log 檔的路徑、大小和修改時間都沒變" in again, again   # 15 .itu and 20 NMEA files
        result["kept_index_reused"] = 35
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
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "VDR核聽工具.html")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-itu")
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
