"""The map saved as a picture (src/map_picture.js) and the legend of the saved pictures (src/view_radar.js); the cases are in map_picture_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("map_picture_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_map_is_drawn_from_the_bottom_up_and_the_page_keeps_its_canvas():
    r = case("order")
    # The grid and its labels, the shapes in their own order, stations, ships, names; words and signs have a light edge of their own.
    assert r["seen"] == ["clip", "grid", "LABEL", "LABEL", "track", "hull", "aid", "aid", "#fff", "ship", "#fff", "edge", "NAME"]
    assert r["edge"]["line"] == [[0, 0], [300, 200]], "nothing is drawn outside the map"
    assert r["track"]["line"] == [[101, 42], [103, 44]] and (r["track"]["alpha"], r["track"]["dash"]) == (0.3, [4])
    assert all(look == [1, 0] for look in r["after"]), "the look of the last shape does not stay"
    assert r["back"] == ["its own", "its own", False]
    assert case("failing") == ["no", "its own", False]


def test_ships_point_where_they_head_and_stations_keep_their_shape():
    r = case("signs")
    assert r["north"] == [[50, 51.5], [54.6, 68.5], [45.4, 68.5]]
    assert r["east"] == [[58.5, 60], [41.5, 64.6], [41.5, 55.4]]
    assert r["dot"] == [[[50, 60, 5]], 0.45], "a dot without a heading, pale after an old report"
    assert r["aid"] == [["#fff", 4.5, [], [50, 60], 0.45], ["aid", 1.8, [3, 2], [50, 60], 0.45]]


def test_words_stand_where_they_are_on_the_page():
    r = case("words")
    assert r["two"] == [["box", "#fff", [[10, 20], [110, 60]]], ["stroke", "edge", [[10.5, 20.5], [109.5, 59.5]]],
                        ["text", "ONE", [[17, 31]]], ["text", "TWO", [[17, 49]]]]
    # The two bars of the scale share a line: one has no line above, the other none below.
    assert r["top"][2] == [[10.5, 20.5], [10.5, 59.5], [109.5, 59.5], [109.5, 20.5]]
    assert r["bottom"][2] == [[10.5, 59.5], [10.5, 20.5], [109.5, 20.5], [109.5, 59.5]]
    assert r["bare"] == [["halo", "ONE", [[17, 40]]], ["text", "ONE", [[17, 40]]]]


def test_the_basemap_goes_under_the_rest_and_a_missing_tile_is_left_out():
    r = case("ground")
    assert r["painted"][1:] == [["image", "destination-over", "one", [[-20, 0], [492, 512]]], ["box", "destination-over", "#dfeef3", [[0, 0], [600, 400]]]]
    assert r["after"] == "source-over"


def test_a_picture_says_when_one_of_its_hulls_is_estimated():
    assert case("estimated") == {"yes": [True] * 4, "no": [False] * 4}


def test_the_legend_has_lines_and_signs_and_wraps():
    keys, none = case("legend")
    assert keys == [84, [["a", [], [[16, 28], [52, 28]]], ["OWN", None, [[62, 37]]], ["b", [8, 6], [[122, 28], [158, 28]]], ["NOTE", None, [[168, 37]]],
                         ["SIGN", None, [[34, 64]]], ["SHIPS", None, [[62, 73]]]]]
    assert none[1] == []
