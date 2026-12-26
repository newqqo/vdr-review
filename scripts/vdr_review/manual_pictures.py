"""Make the manual pictures from the synthetic sample in each of the four interface languages.

They are made anew for every release and are not kept in the repository, so they always show the version they come
with. manual.py has the list of names. Each GUIDE*.md says where the pictures go. Synthetic data only: the
script never takes a path to a recording.
"""
from __future__ import annotations

import argparse
import base64
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import manual as MANUAL  # noqa: E402
import sample_export as SAMPLE  # noqa: E402
from readme_screenshot import AT_S, LINES, MAX_BYTES  # noqa: E402
from verify_furuno import finish_load, radar_ready, seek, wait_until  # noqa: E402
from verify_longform import BROWSERS, ROOT, TAIPEI, open_part  # noqa: E402

VIEWPORT = {"width": 1280, "height": 800}
SPOKEN = {
    "en": LINES,
    "zh": [(4, "合成範例：這些句子是虛構的。"), (8, "半速前進。"), (21, "半速前進，回覆。"), (33.5, "右舵十五。"), (41, "右舵十五，舵在右十五。")],
    "ja": [(4, "合成サンプルです。会話は架空のものです。"), (8, "半速前進。"), (21, "半速前進、了解。"), (33.5, "面舵十五度。"), (41, "面舵十五度、舵角右十五度。")],
    "zh-CN": [(4, "合成示例，以下内容均为虚构。"), (8, "半速前进。"), (21, "半速前进，收到。"), (33.5, "右舵十五。"), (41, "右舵十五，舵角右十五。")],
}
# What the numbers in a picture point at; the manual explains them in the same order. A number stands on the corner of
# its part; "^" puts it above the part and "<" to the left, where the corner would hide a letter or a digit.
TYPING = ("#playbackBar", "#mapPanel", "#radarDetails", "#toolDock", "#edlist", "#edcompose", "#saveP", "#layoutMenu > summary")
PLAYBAR = ("^#playbtn", "^#ch", "^#soundBox > summary", "^#edrate", "^#playMode", "^#clock", "^#tcbtn", "^.step-buttons", "^#mark", "^#go", "<#seekmap", "<#shipNow")
BADGES_JS = """selectors => { selectors.forEach((name, i) => { const at = /^[<^]/.exec(name)?.[0], r = document.querySelector(at ? name.slice(1) : name).getBoundingClientRect(), b = document.createElement('b');
  const x = at === '^' ? r.left + r.width / 2 - 9 : at === '<' ? r.left - 18 : r.left - 9, y = at === '^' ? r.top - 20 : at === '<' ? r.top : r.top - 9;
  b.className = 'manual-badge'; b.textContent = i + 1;
  b.style.cssText = `position:fixed;z-index:2147483647;width:18px;height:18px;border-radius:50%;background:#c92a2a;color:#fff;font:700 12px/18px sans-serif;text-align:center;box-shadow:0 0 0 1px #fff;left:${Math.max(1, x)}px;top:${Math.max(1, y)}px`;
  document.body.append(b); }); }"""
FRAME_JS = """async data => { const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)), video = document.createElement('video');
  video.muted = true; video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
  await new Promise((done, fail) => { video.onloadeddata = done; video.onerror = () => fail(Error(video.error.message)); });
  await new Promise(done => { video.onseeked = done; video.currentTime = 12.1; });
  const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
  canvas.getContext('2d').drawImage(video, 0, 0, 1280, 720); return canvas.toDataURL('image/png').split(',')[1]; }"""


def capture(browser, html: Path, folder: Path, out: Path, language: str) -> dict:
    locale = {"zh": "zh-TW", "en": "en-US", "ja": "ja-JP", "zh-CN": "zh-CN"}[language]
    context = browser.new_context(timezone_id=TAIPEI, locale=locale, viewport=VIEWPORT, device_scale_factor=1.5)
    page = context.new_page()
    page.set_default_timeout(60000)
    errors, made = [], {}
    page.on("pageerror", lambda error: errors.append(str(error)))

    def keep(name: str, data: bytes) -> None:
        assert name in MANUAL.PICTURES and name not in made, name
        assert len(data) <= MAX_BYTES, f"{name} is {len(data)} bytes"
        (out / MANUAL.picture_file(name, language)).write_bytes(data)
        made[name] = len(data)

    def shot(name: str, *around: str, badges=(), margin=8) -> None:
        """The whole window, or the part that holds the given elements."""
        viewport = page.viewport_size
        page.mouse.move(0, viewport["height"] - 1)
        page.wait_for_timeout(300)
        clip = None
        if around:
            boxes = [page.locator(selector).bounding_box() for selector in around]
            left, top = (max(0, min(b[k] for b in boxes) - margin) for k in ("x", "y"))
            right, bottom = (min(viewport[size], max(b[k] + b[size] for b in boxes) + margin) for k, size in (("x", "width"), ("y", "height")))
            clip = {"x": left, "y": top, "width": right - left, "height": bottom - top}
        page.evaluate(BADGES_JS, list(badges))
        keep(name, page.screenshot(clip=clip) if clip else page.screenshot())
        page.evaluate("() => document.querySelectorAll('.manual-badge').forEach(b => b.remove())")

    def at(second: float) -> None:
        seek(page, SAMPLE.T0 * 1000 + round(second * 1000))

    def layout(name: str) -> None:
        page.locator("#layoutMenu > summary").click()
        page.locator(f"#layoutNames [data-layout={name}]").click()
        radar_ready(page, 2) if name != "conning" else page.wait_for_timeout(500)

    try:
        page.goto(html.resolve().as_uri())
        assert page.evaluate("document.documentElement.lang") == MANUAL.WORDS[language]["lang"]
        page.locator("#fdir").set_input_files(str(folder))
        wait_until(page, lambda: page.locator("#dirsum").is_visible() and page.locator("#loadbtn").is_enabled(), "source index")
        shot("start", "#loadpane")
        finish_load(page)
        page.locator("#radarTabs [data-k='all']").click()
        for number, (second, line) in enumerate(SPOKEN[language], 1):
            at(second)
            page.locator("#edcompose").fill(line)
            page.locator("#edcompose").press("Enter")
            page.wait_for_function("n => document.querySelectorAll('#edlist .tx').length === n", arg=number)
        at(AT_S)
        nearest = page.eval_on_selector("#other", "s => s.options[1]?.value")
        page.eval_on_selector("#other", "(s, v) => { s.value = v; s.dispatchEvent(new Event('change', {bubbles: true})); }", nearest)
        for _ in range(3):
            page.locator(".leaflet-control-zoom-out").click()
            page.wait_for_timeout(600)  # let each zoom animation finish, or the next click is ignored
        radar_ready(page, 2)
        shot("typing", badges=TYPING)
        shot("playbar", "#playbackBar", badges=PLAYBAR, margin=16)
        page.locator("#toolDock [data-tab=event]").click()
        shot("events", "#toolDock", "#eventDetails")
        page.locator("#toolDock [data-tab=event]").click()
        # A clip: the sheet, and a picture of the video it makes. A click outside the sheet closes it.
        page.locator("#radarTabs [data-k='0']").click()
        # Long channel names wrap in some languages. Show the whole sheet, including the first export option.
        page.set_viewport_size({**VIEWPORT, "height": 1100})
        open_part(page)
        page.locator("#exportStart").fill("2030-01-01 16:00:30")
        page.locator("#exportEnd").fill("2030-01-01 16:00:45")
        page.locator("#exportEnd").blur()
        assert page.locator("#exportOptions .sheet-body").evaluate("el => el.scrollHeight <= el.clientHeight")
        shot("clip", "#exportOptions > summary", "#exportOptions > .sheet")
        with page.expect_download() as download:
            page.locator("#exportVideo").click()
        keep("video", base64.b64decode(page.evaluate(FRAME_JS, base64.b64encode(Path(download.value.path()).read_bytes()).decode())))
        page.wait_for_function("document.querySelector('#exportstatus').textContent === ''", timeout=30000)  # "Video downloaded" goes by itself
        page.set_viewport_size(VIEWPORT)
        page.locator("#radarTabs [data-k='all']").click()
        layout("conning")
        at(75)
        shot("conning")
        layout("overview")
        shot("overview")
        page.locator("#layoutMenu > summary").click()
        shot("layout", "#layoutMenu > summary", "#layoutMenu .layout-pop")
        assert set(made) == set(MANUAL.PICTURES), sorted(set(MANUAL.PICTURES) - set(made))
        assert not errors, errors
    finally:
        context.close()
    return made


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "manual")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright
    with tempfile.TemporaryDirectory() as scratch, sync_playwright() as playwright:
        folder = SAMPLE.write_folder(Path(scratch))
        browser = playwright.chromium.launch(executable_path=BROWSERS[args.browser], headless=True, args=["--mute-audio"], timeout=30000)
        try:
            for language in MANUAL.LANGUAGES:
                print(language, capture(browser, args.html, folder, args.out, language), flush=True)
        finally:
            browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
