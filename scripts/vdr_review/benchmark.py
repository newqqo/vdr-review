"""Compare two trusted local VDR review builds on the same synthetic cases.

Run from the repository. No downloads and no actual case data. The Node
harness evaluates JavaScript embedded in each HTML file, so only give it
builds you trust. The workloads in bench/ simulate browser APIs, excluding real layout.
"""
# SPDX-License-Identifier: MIT
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
from statistics import median
import struct
import subprocess
import time
from uuid import uuid4

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
# One fresh Node process per group and build. Each side sees the same input
# files, pseudorandom stream, action sequence and synthetic build metadata.
CASES = {
    "media": ("media", "audio", "longWave"),
    "quiet": ("quiet",),
    "waves": ("waves=60",),
    "ranges": ("ranges=60", "coverage=60"),
    "memory": ("memory=60",),
    "index": ("index=60",),
    "folders": ("folders={fixtures}",),
    "paths": ("paths=60",),
    "alignment": ("alignment=60",),
    "navigation": ("nav=6",),
    "stamped": ("stamped=6",),
    "csv": ("csv=100000", "overlays=60"),
    "track": ("track=24",),
    "screens": ("screens=80", "screenIndex=10000"),
    "largeScreens": ("largeScreens",),
    "scrub": ("scrub",),
    "overview": ("overview=5000",),
    "workbench": ("workbench",),
    "editor": ("editor=5000",),
    "partial": ("partial=10000",),
    "sequence": ("sequence=12",),
    "typing": ("typing=2500",),
    "merge": ("merge=2000",),
    "gaps": ("gaps",),
    "painting": ("painting",),
    "instruments": ("instruments=2500",),
    "errors": ("errors",),
    "export": ("export=120",),
    "codecs": ("codecs={fixtures}",),
    "prepared": ("prepared={fixtures}",),
    "mixed": ("mixed={fixtures}",),
    "formats": ("formats={fixtures}",),
    "vee": ("vee={fixtures}",),
    "session": ("session=90",),
}


def fixtures(folder: Path, cases: list[str]) -> None:
    """Generate each encoded input once. Disk use is independent of pairs."""
    if "folders" in cases:
        # Only the directory handles and file metadata are used here.
        for minute in range(360):
            hour, mm = divmod(minute, 60)
            p = folder / "tree" / "Audio" / f"20000101{hour:02d}{mm:02d}"
            p.mkdir(parents=True)
            for ch in ("A1", "A2", "C1", "C2"):
                (p / f"{ch}{mm:02d}0000.dat").write_bytes(bytes(32))
            (p / "skip.tmp").touch()
    if any(k in cases for k in ("codecs", "prepared", "mixed")):
        import dm100_fixture as dm
        import itu_fixture as itu
        import vee_fixture as vee

        (folder / "tone.mp2").write_bytes(dm.encode("ffmpeg", 440, 4167))
        (folder / "tone.mp3").write_bytes(vee.encode("ffmpeg", 440, 8334))
        (folder / "tone.speex").write_bytes(b"".join(dm.speex_stream(1, 15000)))
        (folder / "tone.g7221").write_bytes(itu.wave(itu.frames_for(1, 3000), range(20, 25)))
    if "formats" in cases:
        import furuno_fixture
        import hldb_fixture

        (folder / "tone.ogg").write_bytes(hldb_fixture.encode("ffmpeg", 440, hldb_fixture.RATE * 300, 0))
        furuno_fixture.make_extract(folder, blocks=240, folder="synthetic-furuno")
    if "vee" in cases:
        import vee_fixture as vee

        # Repeat a ten-period group, including false section markers, damaged
        # audio and two plain plus two tagged screens per period. Shift both clocks in each header.
        made = vee.make_export(folder)
        # Exercise the independent LongTerm directory, slot wrap, table and
        # settings in the same built page as the legacy indexing benchmark.
        with (folder / "longterm.vee").open("xb") as output:
            periods = [vee.sector_period(made, k, display=True) for k in range(11)]
            output.write(vee.sector_file(periods, "policies"))
        data = Path(made["file"]).read_bytes()
        group = bytearray(data[512:])
        starts = [group.index(vee.period_header(k)) for k in range(vee.PERIODS)]
        with (folder / "four-hours.vee").open("xb") as output:
            output.write(data[:512])
            for i in range(96):
                for k, offset in enumerate(starts):
                    sec = int(vee.period_start(k).timestamp()) + i * vee.PERIODS * vee.PERIOD_S
                    struct.pack_into("<I", group, offset + 24, sec)
                    struct.pack_into("<I", group, offset + 32, sec + 45)
                output.write(group)


def run(build: Path, case: str, folder: Path) -> dict:
    args = [token.format(fixtures=folder) for token in CASES[case]]
    options = ["--expose-gc"] if case == "memory" else []
    result = subprocess.run(["node", *options, str(HERE / "bench" / "measure.cjs"), str(build), *args],
                            cwd=ROOT, check=True, stdout=subprocess.PIPE, encoding="utf-8")
    sample = json.loads(result.stdout)
    if not sample["outputs"] or not sample["times"] or not all(
        math.isfinite(x) and x >= 0 for x in sample["times"].values()
    ):
        raise ValueError(f"missing results or invalid measurement for {case}")
    return sample


def compare(builds: dict[str, Path], case: str, folder: Path, pairs: int) -> dict:
    results = {}
    samples = []
    for i in range(pairs):
        for side in (list(builds) if i % 2 == 0 else list(reversed(builds))):
            start = time.perf_counter()
            sample = run(builds[side], case, folder)
            outputs = sample.pop("outputs")
            if not results:
                results = outputs
            elif results != outputs:
                changes = sorted(k for k in results.keys() | outputs.keys()
                                 if k not in outputs or k not in results or outputs[k] != results[k])
                raise ValueError(f"different outputs for {case} pair {i+1} {side} in {', '.join(changes)}")
            samples.append({"side": side, "pair": i + 1, **sample})
            print(f"{case:12} {i+1}/{pairs} {side:6} {time.perf_counter()-start:.2f}s", flush=True)
    names = sorted(set.intersection(*(set(s["times"]) for s in samples)))
    if not names:
        raise ValueError(f"no comparable measurements for {case}")
    summary = {}
    for name in names:
        before, after = [median(s["times"][name] for s in samples if s["side"] == side) for side in builds]
        summary[name] = {"before": before, "after": after, "ratio": before / after if after else None}
        print(f"  {name:24} {before:11.3f} {after:11.3f} ms  {before/after:.2f}x" if after else f"  {name} below resolution",
              flush=True)
    return {"outputs": results, "samples": samples, "medians": summary}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--scratch", required=True, type=Path, help="existing directory for temporary synthetic files")
    parser.add_argument("--pairs", type=int, default=6)
    parser.add_argument("--cases", choices=list(CASES), nargs="+", default=list(CASES))
    parser.add_argument("--json", type=Path, help="new file for raw samples, checks and medians")
    args = parser.parse_args()
    if args.pairs < 1 or not args.scratch.is_dir():
        parser.error("provide at least one pair and an existing scratch directory")
    if args.json and args.json.exists():
        parser.error("choose a new results file")
    builds = {"before": args.before.resolve(strict=True), "after": args.after.resolve(strict=True)}
    result = {"node": subprocess.check_output(["node", "--version"], encoding="utf-8").strip(),
              "html_sha256": {k: hashlib.sha256(v.read_bytes()).hexdigest() for k, v in builds.items()},
              "pairs": args.pairs, "cases": {}}
    parent = args.scratch.resolve(strict=True)
    folder = parent / ("bench-" + uuid4().hex)
    folder.mkdir()
    try:
        fixtures(folder, args.cases)
        for case in dict.fromkeys(args.cases):
            result["cases"][case] = compare(builds, case, folder, args.pairs)
    finally:
        if folder.resolve() == folder and folder.parent == parent:
            shutil.rmtree(folder)
    if args.json:
        with args.json.open("x", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
            f.write("\n")


if __name__ == "__main__":
    main()
