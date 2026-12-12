"""Offline browser regressions for saving, selecting sources, and refusing partial exports."""
from __future__ import annotations

import argparse
from pathlib import Path
import shutil
import tempfile

from verify_furuno import finish_load
from verify_longform import BROWSERS, enable_virtual_project_file, reveal_control, save_project
from verify_workbench import create_workbench_fixture, upload_project


def exercise(browser, html: Path, source: Path) -> None:
    """Use a fresh storage partition for each side of the handoff."""
    errors, downloads, requests = [], [], []

    def open_case():
        context = browser.new_context(offline=True, viewport={"width": 1440, "height": 1000})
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
        reveal_control(page, "#editmode")
        page.locator("#editmode").check()
        original = page.locator("#edlist .er[data-id='1'] .tx")
        original.focus()
        page.locator("#edtool [data-a=rep]").click()
        original.focus()
        page.locator("#edtool [data-a=del]").click()
        saved = save_project(page)
        cues = saved["state"]["A1"]
        assert len(cues) == 1 and cues[0]["id"] != 1 and not cues[0].get("repOf"), cues
    finally:
        context.close()

    context, page = open_case()
    try:
        upload_project(page, "synthetic.vdr.json", saved)
        reveal_control(page, "#projectImportReplace")
        page.locator("#projectImportReplace").click()
        page.locator("#projectImportPanel").wait_for(state="hidden")
        assert save_project(page)["state"]["A1"] == cues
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
        page.locator("#exportChannel").select_option("A1")
        page.evaluate("""() => {
            window.packOriginal = VDRProject.zipEntries;
            VDRProject.zipEntries = entries => new Promise(resolve => {
                window.resumePacking = () => resolve(window.packOriginal(entries));
            });
        }""")
        page.locator("#exportWhole").click()
        page.wait_for_function("typeof window.resumePacking === 'function'")
        for selector in ("#exportRange", "#exportWhole", "#exWav", "#exBundle"):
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
        page.locator("#exportChannel").select_option("A1")
        page.locator("#exportWhole").click()
        page.wait_for_function("document.querySelector('#exportstatus').textContent.includes('synthetic read failure')")
        assert not downloads and not requests and not errors, (downloads, requests, errors)
        assert not save_project(page, 3)["extra"]["transcription_exports"]
        # Retrying in the same tab must start a fresh verification and add
        # exactly one history row, even after all three unsuccessful attempts.
        page.evaluate("window.restoreRead()")
        with page.expect_download() as ready:
            page.locator("#exportWhole").click()
        assert ready.value.failure() is None
        history = save_project(page, 4)["extra"]["transcription_exports"]
        assert len(history) == 1 and history[0]["channel"] == "A1"
        assert len(downloads) == 1 and not requests and not errors, (downloads, requests, errors)
    finally:
        context.close()


def main() -> None:
    from playwright.sync_api import sync_playwright

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, required=True)
    args = parser.parse_args()
    chrome = shutil.which("google-chrome") or BROWSERS["chrome"]
    with tempfile.TemporaryDirectory(prefix="synthetic-integrity-") as temp, sync_playwright() as api:
        fixture = Path(temp)
        create_workbench_fixture(fixture)
        browser = api.chromium.launch(executable_path=chrome, headless=True, args=["--mute-audio"])
        try:
            exercise(browser, args.html.resolve(), fixture / "navigation")
        finally:
            browser.close()
    print("Offline handoff, event filters, cancellation, packaging and failed-source checks passed")


if __name__ == "__main__":
    main()
