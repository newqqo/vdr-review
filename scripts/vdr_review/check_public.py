"""Check that every file git would publish is allowed in this public repository.

Each tracked (or addable untracked) file must match the public allowlist, be
UTF-8 text of modest size, and contain no local paths, personal e-mail
addresses or credentials. The only binary files allowed are the README
pictures under docs/: PNG with pixel data only, no text or metadata chunks. Case-specific terms such as vessel or person names,
MMSI, dates and internal system names must never be written into this public
script: list them, one case-insensitive regular expression per line, in the
untracked local/sensitive_patterns.txt. This checks the working tree, not
earlier commits, and is a guard against accidents, not a security audit.
"""
from __future__ import annotations

import argparse
import fnmatch
from pathlib import Path
import re
import struct
import subprocess
import sys
from typing import Iterable, NamedTuple, Sequence

ROOT = Path(__file__).resolve().parents[2]
LOCAL_PATTERNS = Path("local/sensitive_patterns.txt")
MAX_BYTES = 1024 * 1024
# A new kind of file needs a deliberate entry here; "*" stays inside one path segment.
ALLOWED = (
    ".github/workflows/*.yml", ".github/actions/*/action.yml", ".github/ISSUE_TEMPLATE/*.yml", ".github/pull_request_template.md",
    ".gitignore", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "LICENSE", "README.md", "README.zh-TW.md", "pytest.ini",
    "scripts/vdr_audio_export.py",
    "scripts/vdr_review/*.py", "scripts/vdr_review/*.md", "scripts/vdr_review/requirements-test.txt",
    "scripts/vdr_review/check_types.js", "scripts/vdr_review/types/*.d.ts",
    "scripts/vdr_review/VERSION",
    "scripts/vdr_review/src/*.html", "scripts/vdr_review/src/*.js",
    "scripts/vdr_review/wasm/*.js",
    "scripts/vdr_review/bench/*.cjs",
    "scripts/vdr_review/vendor/leaflet/LICENSE",
    "scripts/vdr_review/vendor/speex/COPYING",
    "scripts/vdr_review/vendor/speex/NOTICE.md",
    "scripts/vdr_review/vendor/leaflet/leaflet.css",
    "scripts/vdr_review/vendor/leaflet/leaflet.js",
    "tests/test_vdr_*.py", "tests/g7221_encoder.js", "tests/g726_ref.js", "tests/vee_cases.cjs", "tests/trend_cases.cjs", "tests/nav_cases.cjs", "tests/heard_cases.cjs", "tests/typed_cases.cjs", "tests/moves_cases.cjs", "tests/alarms_cases.cjs", "tests/coverage_cases.cjs", "tests/gauge_cases.cjs", "tests/inputs_cases.cjs", "tests/engine_cases.cjs", "tests/ais_cases.cjs", "tests/listen_cases.cjs", "tests/stretch_cases.cjs", "tests/times_cases.cjs", "tests/mp4_cases.cjs", "tests/block_jobs_cases.cjs", "tests/targets_cases.cjs", "tests/report_cases.cjs", "tests/measure_cases.cjs", "tests/values_cases.cjs", "tests/events_cases.cjs", "tests/event_view_cases.cjs", "tests/export_cases.cjs", "tests/night_cases.cjs", "tests/areas_cases.cjs", "tests/load_cases.cjs", "tests/sound_cases.cjs",
    "tests/fixtures/h264_*.h264.b64", "tests/fixtures/h264_jm92_md5.json",
    "docs/*.png",
)
# Pictures made from synthetic data by readme_screenshot.py. Text and metadata chunks could carry
# anything (a path, a name, a date), so only the chunks that describe pixels are allowed.
IMAGES = ("docs/*.png",)
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
PNG_CHUNKS = frozenset({b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"sRGB", b"gAMA", b"cHRM", b"pHYs"})
RULES = (
    ("local path", re.compile(r"(?i)\b[a-z]:[\\/]+(?:users|documents and settings)[\\/]|(?<![\w.])/(?:Users|home)/[^/\s'\"]+/")),
    ("e-mail address", re.compile(r"[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")),
    ("private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("access token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{40,}|AKIA[0-9A-Z]{16}|xox[abposr]-[A-Za-z0-9-]{10,})\b")),
)
# GitHub noreply identities and RFC 2606 example names, including URL-userinfo test strings.
SAFE_EMAIL = re.compile(r"(?i)(?:^|[.@])example\.(?:com|net|org)(?:$|[.@])|\.(?:example|test|invalid)$|@users\.noreply\.github\.com$")


class Finding(NamedTuple):
    path: str
    line: int | None
    rule: str
    text: str = ""

    def __str__(self) -> str:
        where = self.path if self.line is None else f"{self.path}:{self.line}"
        return f"{where}: {self.rule}" + (f": {self.text}" if self.text else "")


def is_allowed(path: str) -> bool:
    # fnmatch's "*" also matches "/"; equal depth keeps every "*" inside one segment.
    return any(path.count("/") == pattern.count("/") and fnmatch.fnmatchcase(path, pattern)
               for pattern in ALLOWED)


def png_problem(data: bytes) -> str | None:
    """Return why a README picture is not allowed, or None."""
    if not data.startswith(PNG_SIGNATURE):
        return "not a PNG image"
    pos = len(PNG_SIGNATURE)
    while pos + 8 <= len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        if kind not in PNG_CHUNKS:
            return "PNG chunk " + kind.decode("latin-1") + " may carry text or metadata"
        pos += 12 + length
        if kind == b"IEND":
            return None if pos == len(data) else "data after the end of the PNG"
    return "truncated PNG"


def candidate_files(root: Path) -> list[str]:
    """Tracked files plus untracked files git would add; ignored files are excluded."""
    try:
        listing = subprocess.run(["git", "-C", str(root), "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                                 check=True, capture_output=True).stdout
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ValueError(f"cannot list files with git under {root}: {exc}") from exc
    return sorted({name for name in listing.decode("utf-8").split("\0") if name})


def load_patterns(path: Path) -> list[tuple[str, re.Pattern]]:
    """Read local rules; blank lines and # comments are ignored, a missing file means none."""
    if not path.is_file():
        return []
    rules = []
    for number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        try:
            pattern = re.compile(line, re.IGNORECASE)
        except re.error as exc:
            raise ValueError(f"{path.name}:{number}: invalid pattern: {exc}") from exc
        if pattern.search(""):
            raise ValueError(f"{path.name}:{number}: pattern matches empty text")
        rules.append((f"local pattern (line {number})", pattern))
    return rules


def scan_text(path: str, text: str, rules: Sequence[tuple[str, re.Pattern]]) -> list[Finding]:
    findings = []
    for number, line in enumerate(text.splitlines(), 1):
        for name, pattern in rules:
            for match in pattern.finditer(line):
                if name == "e-mail address" and SAFE_EMAIL.search(match.group()):
                    continue
                findings.append(Finding(path, number, name, match.group()[:80]))
    return findings


def check(root: Path, files: Iterable[str], local_rules: Sequence[tuple[str, re.Pattern]] = ()) -> list[Finding]:
    root, rules, findings = root.resolve(), (*RULES, *local_rules), []
    for name in files:
        file = root / name
        if not is_allowed(name):
            findings.append(Finding(name, None, "not in the public allowlist"))
        elif file.is_symlink():
            findings.append(Finding(name, None, "symbolic link"))
        elif not file.is_file():
            findings.append(Finding(name, None, "listed by git but missing from the working tree"))
        elif file.stat().st_size > MAX_BYTES:
            findings.append(Finding(name, None, f"larger than {MAX_BYTES} bytes"))
        elif any(name.count("/") == pattern.count("/") and fnmatch.fnmatchcase(name, pattern) for pattern in IMAGES):
            problem = png_problem(file.read_bytes())
            if problem:
                findings.append(Finding(name, None, problem))
        else:
            try:
                text = file.read_bytes().decode("utf-8-sig")
            except UnicodeDecodeError:
                findings.append(Finding(name, None, "not UTF-8 text"))
                continue
            if "\0" in text:
                findings.append(Finding(name, None, "binary content"))
                continue
            findings.extend(scan_text(name, text, rules))
    return findings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=ROOT, help="repository root")
    parser.add_argument("--patterns", type=Path, help=f"local pattern file (default: <root>/{LOCAL_PATTERNS.as_posix()})")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if args.patterns and not args.patterns.is_file():
        parser.error(f"pattern file not found: {args.patterns}")
    try:
        files = candidate_files(root)
        local_rules = load_patterns(args.patterns or root / LOCAL_PATTERNS)
    except ValueError as exc:
        parser.error(str(exc))
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="backslashreplace")
    findings = check(root, files, local_rules)
    for finding in findings:
        print(finding)
    scope = f"{len(local_rules)} local patterns" if local_rules else "no local patterns (generic checks only)"
    print(f"{len(files)} files checked, {scope}, {len(findings)} findings")
    return 1 if findings else 0


if __name__ == "__main__":
    raise SystemExit(main())
