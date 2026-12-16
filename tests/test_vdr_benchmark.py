"""Guard the alternating schedule, per-build medians and equality checks."""
# SPDX-License-Identifier: MIT
import importlib.util
from pathlib import Path
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("review_comparison", ROOT / "scripts" / "vdr_review" / "benchmark.py")
bench = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bench)


def test_balanced_pairs_and_medians(monkeypatch, tmp_path):
    visits = []
    durations = iter([10, 4, 50, 20, 12, 2, 1, 11])

    def sample(build, case, folder):
        visits.append(build)
        return {"outputs": {"hash": "same"}, "counts": {"work": len(visits)}, "times": {"read": next(durations)}}

    monkeypatch.setattr(bench, "run", sample)
    stats = bench.compare({"before": "A", "after": "B"}, "media", tmp_path, 4)
    assert "".join(visits) == "ABBAABBA"
    assert stats["medians"]["read"] == {"before": 11.5, "after": 3, "ratio": 11.5 / 3}
    assert [s["pair"] for s in stats["samples"]] == [1, 1, 2, 2, 3, 3, 4, 4]


def test_different_outputs_fail_even_if_only_one_repetition_changes(monkeypatch, tmp_path):
    values = iter(["a", "a", "a", "b"])
    monkeypatch.setattr(bench, "run", lambda *args: {"outputs": {"sha": next(values)}, "times": {"read": 1}})
    with pytest.raises(ValueError, match="pair 2 before in sha"):
        bench.compare({"before": "A", "after": "B"}, "media", tmp_path, 2)


def test_built_page_rejects_damaged_synthetic_inputs_in_each_language(tmp_path):
    page = tmp_path / "page.html"
    subprocess.run([sys.executable, str(bench.HERE / "build.py"), "--out", str(page)], check=True)
    result = bench.run(page, "errors", tmp_path)
    assert result["counts"]["diagnostics"] == 4 * 38
    assert list(result["outputs"]) == ["zh-TW", "en", "ja", "zh-CN"]
    assert len(set(result["outputs"].values())) == 4


def test_built_page_tracks_opaque_waveform_reuse_across_edits_and_resizes(tmp_path):
    page = tmp_path / "page.html"
    subprocess.run([sys.executable, str(bench.HERE / "build.py"), "--out", str(page)], check=True)
    sample = bench.run(page, "painting", tmp_path)
    frames = sample["outputs"]["frames"]
    assert len(frames) == 38
    assert frames[0] == frames[1]  # same instant and unchanged media
    assert frames[13] == frames[17]  # all four locales, back to the original
    assert len(set(frames)) == 36
    assert sample["counts"]["restores"] >= 4 * 8


def test_open_master_merge_and_repeat_preserve_the_second_save(tmp_path, monkeypatch):
    monkeypatch.setitem(bench.CASES, "merge", ("merge=160",))
    page = tmp_path / "page.html"
    subprocess.run([sys.executable, str(bench.HERE / "build.py"), "--out", str(page)], check=True)
    sample = bench.run(page, "merge", tmp_path)
    counts, files = sample["counts"], sample["outputs"]
    assert counts["before"] == 480
    assert counts["after"] == counts["before"] + counts["history"]["added"]
    assert files["merged"] != files["first"]
    assert files["duplicate"] == files["merged"]


def test_instrument_csv_with_receipt_times_and_a_clock_correction(tmp_path, monkeypatch):
    monkeypatch.setitem(bench.CASES, "instruments", ("instruments=96",))
    page = tmp_path / "page.html"
    subprocess.run([sys.executable, str(bench.HERE / "build.py"), "--out", str(page)], check=True)
    sample = bench.run(page, "instruments", tmp_path)
    assert sample["counts"]["cues"] == 384 and sample["counts"]["columns"] == 19
    exports = sample["outputs"]
    assert len({exports[k] for k in ("zh-TW", "en", "zh-CN", "ja")}) == 4
    assert exports["instrumentCsv"][2] != exports["correctedCsv"][2]


def test_built_page_drives_player_and_saves_complete_case(tmp_path):
    page = tmp_path / "page.html"
    subprocess.run([sys.executable, str(bench.HERE / "build.py"), "--out", str(page)], check=True)
    result = bench.run(page, "workbench", tmp_path)["outputs"]
    # Two visits to the same gap. The corresponding screen is unchanged.
    assert len(result["audio"]) == len(result["screens"]) == 6
    assert result["audio"][2] == result["audio"][-1]
    assert result["screens"][2] == result["screens"][-1]
    assert len(set(result["screens"])) == 5
    assert len(set(result["states"][-4:])) == 4
    assert result["exBundle"][1] > result["exportWhole"][1] > 240 * 14000 * 2
    assert result["saveP2"][1] > result["saveP"][1]  # export history


def test_playback_during_a_waveform_scan_keeps_a_single_active_decoder(tmp_path, monkeypatch):
    monkeypatch.setitem(bench.CASES, "session", ("session=2",))
    page = tmp_path / "page.html"
    subprocess.run([sys.executable, str(bench.HERE / "build.py"), "--out", str(page)], check=True)
    result = bench.run(page, "session", tmp_path)
    assert result["counts"] == {"records": 21600, "workers": 1, "requests": 1, "decoded": 13}
    assert result["times"]["sessionWave"] >= result["times"]["sessionSeekMax"] > 0
    assert len(result["outputs"]["session"]) == 64


def test_event_download_and_handoff_snapshot_survive_edits_and_clock_and_language_changes(tmp_path, monkeypatch):
    monkeypatch.setitem(bench.CASES, "sequence", ("sequence=1",))
    page = tmp_path / "page.html"
    subprocess.run([sys.executable, str(bench.HERE / "build.py"), "--out", str(page)], check=True)
    result = bench.run(page, "sequence", tmp_path)
    assert result["counts"]["deferred"]
    assert result["counts"]["events"] > 3000
    assert result["outputs"]["eventCsv"][1] == "text/csv"
    assert len(result["outputs"]["allEvents"]) == 64
