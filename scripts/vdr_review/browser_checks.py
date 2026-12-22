"""Run the browser checks in groups, against one built page: `python browser_checks.py --html <page> [group ...]`.

Every check opens Chrome through Playwright on synthetic recordings only. All checks of a group run even when one
fails, so one run shows everything that is broken. CI runs the groups side by side (.github/workflows/vdr-browser.yml).
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
GROUPS = {
    "formats": (("verify_furuno.py",), ("verify_hldb.py",), ("verify_dm100.py",), ("verify_vee.py",), ("verify_itu.py",)),
    "interface": (("smoke_browser.py",), ("verify_i18n.py",), ("verify_update.py",)),
    "workbench": (("verify_workbench.py",), ("verify_workbench.py", "--layout-only"), ("verify_workbench.py", "--cue-click-only")),
    "layout": (("verify_layout.py",), ("verify_multitrack.py",)),
    "long": (("verify_longform.py", "--fractional-offset", "--whole-export"),),
    "picture": (("readme_screenshot.py", "--out", "output/playwright/vdr-review.png"), ("manual_pictures.py", "--out", "output/playwright/manual")),
    # These two also run in the main CI job and before a release.
    "sample": (("verify_integrity.py",), ("verify_sample.py",)),
}


def run(html: Path, names: list[str], call=subprocess.call) -> list[str]:
    """Run every check of the named groups and return the ones that failed."""
    failed = []
    for script, *options in (check for name in names for check in GROUPS[name]):
        label = " ".join((script, *options))
        print(f"\n=== {label}", flush=True)
        start = time.monotonic()
        code = call([sys.executable, str(HERE / script), "--html", str(html), *options])
        print(f"=== {label}: {'passed' if code == 0 else f'FAILED ({code})'}, {time.monotonic() - start:.0f} s", flush=True)
        if code:
            failed.append(label)
    return failed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("groups", nargs="*", metavar="group", help="one or more of: " + ", ".join(GROUPS) + " (default: all)")
    parser.add_argument("--html", type=Path, required=True)
    args = parser.parse_args()
    unknown = sorted(set(args.groups) - set(GROUPS))
    if unknown:
        parser.error("unknown group: " + ", ".join(unknown))
    failed = run(args.html.resolve(), args.groups or list(GROUPS))
    print("\nFailed: " + "; ".join(failed) if failed else "\nAll browser checks passed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
