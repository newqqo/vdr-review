"""Make the README picture: the synthetic sample opened in the built tool, English interface.

Loads the folder that sample_export.py writes (the same content as vdr-review-sample.zip), seeks to a moment with
speech, an alarm and both screens, and saves one PNG. Rerun it when the interface changes. Synthetic data only:
the script never takes a path to a recording.
"""
from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sample_export as SAMPLE  # noqa: E402
from verify_furuno import finish_load, radar_ready, seek  # noqa: E402
from verify_longform import BROWSERS, ROOT, TAIPEI  # noqa: E402
from verify_multitrack import wait_waves  # noqa: E402

OUT = ROOT / "docs" / "vdr-review.png"
VIEWPORT = {"width": 1440, "height": 1000}
AT_S = 41  # the bridge is speaking, the CPA alarm has just sounded and both screens have a picture
# Lines typed where the synthetic speech is, so that the transcript is not empty. The sample has no words: these are made up.
LINES = [(4, "Synthetic sample: these lines are made up."), (8, "Half ahead."), (21, "Half ahead, sir."), (33.5, "Starboard fifteen."), (41, "Starboard fifteen. Fifteen of starboard wheel on.")]
MAX_BYTES = 1024 * 1024  # check_public.py rejects larger files


def capture(browser, html: Path, folder: Path, out: Path) -> dict:
    context = browser.new_context(timezone_id=TAIPEI, locale="en-US", viewport=VIEWPORT, device_scale_factor=1)
    page = context.new_page()
    page.set_default_timeout(60000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(html.resolve().as_uri())
        page.locator("#fdir").set_input_files(str(folder))
        finish_load(page)
        assert page.evaluate("document.documentElement.lang") == "en", "the picture shows the English interface"
        assert page.locator("#radarDetails").evaluate("e => e.open"), "the screens start open"
        page.locator("#radarTabs [data-k='all']").click()
        for number, (at, line) in enumerate(LINES, 1):
            seek(page, SAMPLE.T0 * 1000 + round(at * 1000))
            page.locator("#edcompose").fill(line)
            page.locator("#edcompose").press("Enter")
            page.wait_for_function("n => document.querySelectorAll('#edlist .tx').length === n", arg=number)
        seek(page, SAMPLE.T0 * 1000 + AT_S * 1000)
        radar_ready(page, 2)
        # The nearest AIS target as the other vessel, both voice channels, and a map wide enough for both ships.
        nearest = page.eval_on_selector("#other", "s => s.options[1]?.value")
        assert nearest, "the sample has AIS targets near the own ship"
        page.eval_on_selector("#other", "(s, v) => { s.value = v; s.dispatchEvent(new Event('change', {bubbles: true})); }", nearest)
        page.locator("#toolDock [data-tab=wave]").click()
        wait_waves(page, 2)
        for _ in range(3):
            page.locator(".leaflet-control-zoom-out").click()
            page.wait_for_timeout(600)  # let each zoom animation finish, or the next click is ignored
        page.mouse.move(0, VIEWPORT["height"] - 1)
        out.parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(out))
        assert not errors, errors
    finally:
        context.close()
    size = out.stat().st_size
    assert size <= MAX_BYTES, f"{out.name} is {size} bytes; check_public.py allows {MAX_BYTES}"
    return {"path": str(out), "bytes": size}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()
    from playwright.sync_api import sync_playwright
    with tempfile.TemporaryDirectory() as scratch, sync_playwright() as playwright:
        folder = SAMPLE.write_folder(Path(scratch))
        browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True, args=["--mute-audio"], timeout=30000)
        try:
            print(capture(browser, args.html, folder, args.out), flush=True)
        finally:
            browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
