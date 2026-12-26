"""Offline browser regressions for saving, selecting sources, and refusing partial exports."""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import tempfile
import zipfile

from verify_furuno import finish_load
from verify_longform import BROWSERS, enable_virtual_project_file, reveal_control, set_editmode, save_project, TAIPEI, tick_channels
from verify_workbench import create_workbench_fixture, open_project


def inspect_handoff(path: Path, recording_id: str) -> None:
    """Verify bytes independently from the browser's SHA and ZIP implementation."""
    with zipfile.ZipFile(path) as package:
        assert package.testzip() is None
        names = package.namelist()
        assert names[-1] == "SHA256SUMS.txt" and len(names) == len(set(names)) == 10
        sums = package.read(names[-1]).decode("utf-8").splitlines()
        assert sums == [hashlib.sha256(package.read(n)).hexdigest() + "  " + n for n in names[:-1]]
        sheet = package.read("核聽表.html").decode("utf-8-sig")
        assert recording_id in sheet and "<script" not in sheet.lower()
        assert "default-src 'none'" in sheet and 'class="cues"' in sheet
        receipt = json.loads(package.read(next(n for n in names if n.endswith("_轉錄時間對照.json"))))
        assert receipt["audio_sha256"] in sheet
        assert hashlib.sha256(package.read(receipt["audio_file"])).hexdigest() == receipt["audio_sha256"]
        events = list(csv.reader(io.StringIO(package.read("完整事件序列.csv").decode("utf-8-sig"))))
        assert all(len(row) == 14 for row in events)
        # Hidden in the UI when the archive was made. The last page must still be included.
        notes = [r for r in events if r[3].startswith("Synthetic note ")]
        assert len(notes) == 505 and notes[-1][3] == "Synthetic note 504"
        assert all(row[6].endswith("Z") and not row[7] and not row[10] for row in notes)
        assert any(row[7].endswith("Z") and row[9] == "A1" for row in events)


def exercise(browser, html: Path, source: Path) -> None:
    """Use a fresh storage partition for each side of the handoff."""
    errors, downloads, requests = [], [], []

    def open_case():
        context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", offline=True, viewport={"width": 1440, "height": 1000})
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: requests.append(r.url) if r.url.startswith(("http:", "https:")) else None)
        page.on("download", lambda d: downloads.append(d.suggested_filename))
        def on_dialog(dialog):
            if dialog.type == "confirm":
                dialog.accept()
            else:
                errors.append(dialog.message)
                dialog.dismiss()

        page.on("dialog", on_dialog)
        page.goto(html.as_uri())
        page.locator("#basemap").select_option("blank")
        page.locator("#fdir").set_input_files(str(source))
        finish_load(page)
        enable_virtual_project_file(page)
        return context, page

    context, page = open_case()
    try:
        page.locator("#edcompose").fill("Synthetic original")
        page.locator("#edcompose").press("Enter")
        set_editmode(page, True)
        original = page.locator("#edlist .er[data-id='1'] .tx")
        original.focus()
        page.locator("#edtool [data-a=rep]").click()
        original.focus()
        page.locator("#edtool [data-a=del]").click()
        saved = save_project(page)
        cues = saved["state"]["A1"]
        assert len(cues) == 1 and cues[0]["id"] != 1 and not cues[0].get("repOf"), cues
        cues[0].update(st=0, origNo=1)  # as from an imported subtitle, so there is a line to confirm
    finally:
        context.close()

    context, page = open_case()
    try:
        open_project(page, "synthetic.vdr.json", saved)
        assert save_project(page)["state"]["A1"] == cues
        # Going to a line does not confirm it. The date and zone
        # remain visible even with the clock correction panel closed.
        page.locator("#nextReview").click()
        page.wait_for_function("!__vdrReview.player.seeking")
        assert page.evaluate("__vdrReview.player.paused")
        assert page.locator("#edlist .est.new").count() == 1 and page.locator("#nextReview").is_visible()
        assert "UTC+08:00" in page.locator("#clockDate").inner_text()
        page.locator("#tcbtn").click()
        assert page.locator("#sourceUtc").inner_text().endswith("Z")
        assert page.locator("#correctedUtc").inner_text() == page.locator("#sourceUtc").inner_text()
        page.locator("#tcbtn").click()
        # A long event list must keep its last row reachable without rendering
        # every row on every keystroke. Dates come from the synthetic recording.
        page.locator("#events").evaluate("""e => {
            e.value = Array.from({length: 505}, (_, i) =>
                new Date(__vdrReview.W0 + 5000 + i * 100).toISOString() + ' Synthetic note ' + i).join('\\n');
            e.dispatchEvent(new Event('input', {bubbles: true}));
        }""")
        reveal_control(page, "#eventList")
        page.locator('#eventList [data-step="1"]').click()
        assert "Synthetic note 504" in page.locator("#eventList tbody").inner_text()
        assert page.locator("#eventList tbody tr").count() <= 500
        # The match count and page must be rebuilt when filtering, even if
        # playback is paused on a row from a different page.
        page.locator('#eventList input[data-g="note"]').uncheck()
        assert not page.locator('#eventList tr.g-note').count()
        page.locator('#eventList input[data-g="note"]').check()
        assert page.locator('#eventList tr.g-note').count() > 0

        # Hold the archive open after decoding to exercise both cancellation
        # and a packaging failure without depending on a fast real-time click.
        reveal_control(page, "#exportWhole")
        tick_channels(page, "A1")
        page.evaluate("""() => {
            window.packOriginal = VDRProject.zipEntries;
            VDRProject.zipEntries = entries => new Promise(resolve => {
                window.resumePacking = () => resolve(window.packOriginal(entries));
            });
        }""")
        page.locator("#exportWhole").click()
        page.wait_for_function("typeof window.resumePacking === 'function'")
        for selector in ("#exportRange", "#exportWhole", "#exportVideo", "#exBundle"):
            assert page.locator(selector).is_disabled(), selector
        page.locator("#exportCancel").click()
        page.evaluate("window.resumePacking()")
        page.wait_for_function("document.querySelector('#exportstatus').textContent === VDRI18n.t('appui.exportCancelled')")
        assert page.locator("#exportCancel").is_hidden()
        assert page.locator("#exportWhole").is_enabled()
        assert not save_project(page, 1)["extra"]["transcription_exports"]
        page.evaluate("""() => {
            VDRProject.zipEntries = async () => { throw Error('synthetic packaging failure'); };
        }""")
        reveal_control(page, "#exBundle")
        page.locator("#exBundle").click()
        page.wait_for_function("document.querySelector('#exportstatus').textContent.includes('synthetic packaging failure')")
        assert not save_project(page, 2)["extra"]["transcription_exports"]
        assert page.locator("#exBundle").is_enabled()
        page.evaluate("() => { VDRProject.zipEntries = window.packOriginal; }")
        # The index is present and playback has already populated the cache.
        # A later read failure must not deliver a ZIP containing fabricated silence.
        page.evaluate("""() => {
            const read = File.prototype.arrayBuffer;
            window.restoreRead = () => { File.prototype.arrayBuffer = read; };
            File.prototype.arrayBuffer = function() {
                if (this.name.endsWith('.dat')) return Promise.reject(new Error("synthetic read failure"));
                return read.call(this);
            };
        }""")
        reveal_control(page, "#exportWhole")
        tick_channels(page, "A1")
        page.locator("#exportWhole").click()
        page.wait_for_function("document.querySelector('#exportstatus').textContent.includes('synthetic read failure')")
        assert not downloads and not requests and not errors, (downloads, requests, errors)
        assert not save_project(page, 3)["extra"]["transcription_exports"]
        # Retrying in the same tab must start a fresh verification and add
        # exactly one history row, even after all three unsuccessful attempts.
        page.evaluate("window.restoreRead()")
        reveal_control(page, "#exportWhole")
        with page.expect_download() as ready:
            page.locator("#exportWhole").click()
        assert ready.value.failure() is None
        # The list of sounds exported is no unsaved work; the next save takes it along.
        page.wait_for_function("name => document.getElementById('exportSaid').textContent.includes(name)", arg=ready.value.suggested_filename)
        assert not page.locator("#saveP.dirty").count()
        history = save_project(page, 4)["extra"]["transcription_exports"]
        assert len(history) == 1 and history[0]["channel"] == "A1"
        assert len(downloads) == 1 and not requests and not errors, (downloads, requests, errors)
        page.locator('#eventList input[data-g="note"]').uncheck()
        reveal_control(page, "#reviewHandoff")
        page.locator("#reviewHandoff").click()
        assert page.locator("#handoffDialog").is_visible()
        assert page.locator("#handoffPreview .audit-table tbody tr").count() == 2
        assert page.locator("#handoffPreview .audit-table tbody td").first.inner_text() == "1"
        # First what is still to do: the line from the subtitles is to be confirmed and has no speaker. What a button did is said here, in front of the page.
        assert not cues[0]["spk"]
        assert page.locator("#handoffPreview .audit-state li").all_inner_texts() == page.evaluate("['left','noSpeaker'].map(key=>VDRI18n.t('report.'+key,{n:1}))")
        with page.expect_download() as report:
            page.locator("#exReport").click()
        assert report.value.failure() is None
        page.wait_for_function("name => document.getElementById('handoffSaid').textContent.includes(name)", arg=report.value.suggested_filename)
        standalone = report.value.path().read_text(encoding="utf-8-sig")
        assert saved["recording_id"] in standalone and "<script" not in standalone.lower()
        assert "default-src 'none'" in standalone and "@page" in standalone
        with page.expect_download() as bundle:
            page.locator("#packNow").click()
        assert not page.locator("#handoffDialog").is_visible()
        assert not page.locator('#eventList input[data-g="note"]').is_checked()
        assert bundle.value.failure() is None
        inspect_handoff(bundle.value.path(), saved["recording_id"])
        assert len(downloads) == 3 and not requests and not errors, (downloads, requests, errors)

        # A note just outside this period goes into the case file. Both ways of cancelling return focus to
        # the export button. The next press must ask again, without a download or an audio export in between.
        page.locator("#events").evaluate("""e => {
            e.value += '\\n' + new Date(__vdrReview.W1 + 1000).toISOString() + ' Synthetic later note';
            e.dispatchEvent(new Event('input', {bubbles: true}));
        }""")
        reveal_control(page, "#exBundle")
        for cancel in ("Escape", "Enter"):
            page.locator("#exBundle").press("Enter")
            page.locator("#handoffDialog").wait_for()
            assert page.evaluate("document.activeElement.id") == "closeHandoff"
            assert page.locator("#handoffPreview .audit-state li").all_inner_texts()[:2] == page.evaluate(
                "['zipScope','zipNotes'].map(key=>VDRI18n.t('report.'+key,{n:1}))")
            page.keyboard.press(cancel)
            page.locator("#handoffDialog").wait_for(state="hidden")
            assert page.evaluate("document.activeElement.id") == "exBundle"
            assert page.locator("#exportCancel").is_hidden() and len(downloads) == 3
        assert not requests and not errors, (requests, errors)
    finally:
        context.close()


def main() -> None:
    from playwright.sync_api import sync_playwright

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, required=True)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="synthetic-integrity-") as temp, sync_playwright() as api:
        fixture = Path(temp)
        create_workbench_fixture(fixture)
        browser = api.chromium.launch(executable_path=BROWSERS["chrome"], headless=True, args=["--mute-audio"])
        try:
            exercise(browser, args.html.resolve(), fixture / "navigation")
        finally:
            browser.close()
    print("Offline case, cancellation, failure, retry, full timeline and handoff checksums passed")


if __name__ == "__main__":
    main()
