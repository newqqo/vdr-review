"""Finding conning moves (src/view_moves.js) on synthetic sentences; the cases are in moves_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("moves_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def times(hits):
    return [(h["t"], h["to"]) for h in hits]


def test_an_order_and_its_answer_are_one_place():
    r = case("telegraph")
    assert list(r) == ["allSteps", "astern", "step-4", "step-3", "step-2", "step0", "step4"]  # only steps that occur
    steps = [hit for key, hits in r.items() if key.startswith("step") for hit in hits]
    assert r["allSteps"] == sorted(steps, key=lambda hit: hit["t"])  # no second copy of the astern orders
    full, slow, half = r["astern"]
    assert (full["t"], full["to"], full["order"], full["answer"], full["peak"]) == (100, 161, 100, 103, -4)
    assert (slow["t"], slow["order"], slow["answer"], slow["alone"]) == (300, 300, None, True)
    assert (half["t"], half["order"], half["answer"], half["alone"]) == (500, None, 500, False)
    assert r["step-4"] == [full] and not any(h["who"] for h in r["astern"])


def test_every_order_has_its_own_answer():
    r = case("pairs")   # [from, to, order, answer, not answered]
    assert r["soon"] == [[100, 105, 100, 101, False], [108, 301, 108, 109, False]]
    # Answered after five seconds each: nearer to the next order, which has an answer of its own.
    assert r["late"] == [[100, 109, 100, 105, False], [108, 301, 108, 113, False]]
    assert r["second"] == [[100, 104, 100, None, True], [108, 301, 108, 109, False]]
    # The answer lever stood there already: nothing was left to answer.
    assert r["stood"] == [[100, 301, 100, 103, False], [125, 300, 125, None, False]]
    # An answer that may come after the period is not missing.
    assert r["cut"] == [[[598.5, 600, 598.5, None, False]], [[598.5, 700, 598.5, 600.5, False]]]
    # An order without an answer leaves the answers of the following ones where they belong, and one given while its order stood is not the next one's.
    assert r["skipped"] == [[100, 105, 100, None, True], [160, 165, 160, 160, False], [240, 245, 240, 240, False], [340, 345, 340, 340, False]]
    assert r["slowly"] == [[80, 95, 80, 92, False], [100, 300, 100, None, True]]
    assert r["passed"] == [[100, 402, 100, 102, False]]
    assert r["apart"] == [[100, 150, 100, 102, False], [400, 600, None, 400, False]]


def test_astern_in_steps_names_the_first_step_and_when_the_highest_came():
    r = case("steps")
    [hit] = r["astern"]
    assert (hit["t"], hit["order"], hit["answer"]) == (99, 100, 99) and (hit["first"], hit["peak"], hit["at"]) == (-1, -3, 240)
    [late] = r["late"]  # already astern when the window begins
    assert (late["t"], late["already"], late["first"], late["peak"], late["at"]) == (100, True, -1, -3, 150)
    # An answer recorded before its order is not called simultaneous.
    assert [key for key, _ in r["replied"]] == ["moves.answered", "moves.early", "moves.both", "moves.both", "moves.answered"]
    assert [values["seconds"] for _, values in r["replied"]][:2] == [1, 1] and r["replied"][4][1]["seconds"] == 2.6


def test_a_lever_moved_before_the_window_still_applies_at_its_start():
    assert [(h["t"], h["to"], h["already"], h["who"]) for h in case("before")] == [(100, 131, True, [])]


def test_two_engines_are_one_place_and_one_engine_is_named():
    r = case("engines")
    assert times(r) == [(100, 140), (300, 330)]
    assert [h["who"] for h in r] == [[], ["telegraphd2|2"]]


def test_engines_ordered_or_answered_differently_are_not_one_place():
    r = case("apart")
    seen = lambda hits: [(h["t"], h["who"], h["first"], h["peak"], h["answer"], h["alone"]) for h in hits]
    # One answers, the other never does, in either order.
    assert seen(r["silent"]) == [(100, ["telegraphd2|1"], -3, -3, 103, False), (105, ["telegraphd2|2"], -3, -3, None, True)]
    assert seen(r["silentFirst"]) == [(95, ["telegraphd2|2"], -3, -3, None, True), (100, ["telegraphd2|1"], -3, -3, 103, False)]
    # Dead slow astern on one and full astern on the other is not one lever moved up.
    assert seen(r["steps"]) == [(100, ["telegraphd2|1"], -1, -1, 103, False), (105, ["telegraphd2|2"], -4, -4, 107, False)]
    # The same order on both, answered at different times: the later answer counts.
    assert seen(r["same"]) == [(100, [], -3, -3, 110, False)] and r["same"][0]["order"] == 101


def test_propulsion_orders_are_found_without_a_telegraph():
    r = case("demand")
    one = r["one"]
    assert one["keys"] == ["demandAstern", "demandStop", "reverse"]
    assert times(one["astern"]) == [(90, 150)] and one["astern"][0]["peak"] == -60
    # A few revolutions either side of zero are stop, so an order of -2 rpm ends the astern one; the engine itself is listed apart from its order.
    assert times(one["stop"]) == [(60, 90), (150, 200)] and times(one["reverse"]) == [(110, 160)]
    assert times(r["twin"]["astern"]) == [(60, 90)] and r["twin"]["astern"][0]["who"] == []
    # A period with only astern orders is still astern, unlike a shaft that always turns that way.
    assert times(r["astern"]) == [(0, 59)]
    # Orders count towards the busy periods only where no telegraph was recorded.
    assert r["busy"] == [[5, 0]] and r["withBells"] == [] and r["none"] == ["reverse"]


def test_an_engine_speed_inferred_to_be_the_order_is_found_like_an_order():
    r = case("inferred")
    # The order goes astern at 90 s and the shaft follows at 100 s: the order is listed by itself, the shaft as reversed.
    assert r["plain"] == {"inferredAstern": [[90, 150, -40]], "inferredStop": [[60, 90, 1], [150, 199, 0]], "reverse": [[100, 160, -38]]}
    # Two speeds of which neither is known to be the order are only shafts, and real orders come first.
    assert list(r["unknown"]) == ["reverse"]
    assert "inferredAstern" not in r["withBells"] and "astern" in r["withBells"]
    assert "inferredAstern" not in r["withDemands"] and "demandAstern" in r["withDemands"]
    assert r["busy"] == [[3, 0]]


def test_moves_within_thirty_seconds_join_the_first_match_without_searching_the_whole_past():
    r = case("grouped")
    assert r["count"] == 450
    assert r["first"] == [[0, 31000, 6, []], [90000, 1000, 5, ["0"]], [120001, 1000, 6, ["1"]]]
    assert r["both"] == [[0, 21000, 9, []], [10000, 1000, 7, ["0"]]]
    assert r["reads"] < 50000, "two series of 600 readings need no scan of all earlier groups"


def test_a_large_rudder_angle_is_one_place_until_it_eases():
    r = case("rudder")
    assert [(h["t"], h["to"], h["peak"]) for h in r["stbd"]] == [(20, 60, 35), (100, 109, 32), (200, 210, 32)]
    assert [(h["t"], h["to"], h["peak"]) for h in r["port"]] == [(80, 90, -33)]
    assert r["keys"] == ["stbd", "port"]  # no telegraph and no shaft in the recording
    assert r["small"] == [["stbd", 15, [[20, 50, 17]]], ["port", 10, []]]


def test_a_shaft_that_always_turns_negative_is_not_reversed():
    assert [(h["t"], h["to"], h["peak"], h["who"]) for h in case("shafts")["reverse"]] == [(130, 160, -60, ["rpmd6|S|1"])]
    assert [(h["t"], h["to"], h["peak"]) for h in case("shafts")["clutch"]] == [(0, 100, -80)]


def test_the_orders_say_which_way_a_shaft_turns_ahead():
    r = case("harbour")
    astern = [15, 405]
    # Mostly astern: by the way the shaft mostly turned, the ahead part would be the reversed one.
    assert r["bells"] == [[*astern, -60, []]] and r["other"] == [[*astern, 60, []]]
    assert r["twin"] == [[*astern, -60, []]]       # two shafts that turn opposite ways, astern together
    assert r["prc"] == [[*astern, -60, []]]        # a few revolutions of either sign are an order to stop
    assert r["idle"] == r["bells"]                 # a second lever that stands at stop says nothing
    # Nothing says it: against the way the shaft mostly turned, as before.
    assert r["none"] == r["stopped"] == [[412, 485, 60, []]]
    # A shaft that turns one way for ahead and astern: only the pitch goes astern, and without a pitch in the recording nothing does.
    assert [x[:3] for x in r["pitched"]] == [[*astern, -40]] and r["oneWay"] == []


def test_rudder_movements_count_from_ten_degrees():
    r = case("helm")
    assert r == {"still": [], "small": [], "there": [20, 40], "ramp": [20], "zigzag": [20, 23, 26]}


def test_busy_periods_do_not_overlap_and_sound_changes_their_rank():
    r = case("busy")
    first, second = [970, 1270, 0, 8], [2370, 2670, 3, 2]
    assert r == {"list": [first, second], "plain": [first, second], "heard": [second, first]}


def test_a_busy_period_counts_all_its_moves():
    assert case("whole") == [[[85, 385, 5]], [[200, 500, 6]]]


def test_port_manoeuvres_do_not_push_out_a_later_event():
    r = case("crowded")
    assert r[-1] == [8970, 3] and len([p for p in r if p[0] < 1800]) == 2


def test_an_own_condition_is_one_place_until_the_value_stays_away():
    r = case("own")
    # 16 m for 10 s between 14 m and 12 m does not split the place, a minute without reports does; the lowest depth is given.
    assert [x[:3] for x in r["shallow"]] == [[60, 120, "12.0 m"], [300, 319, "9.0 m"]]
    assert [x[:3] for x in r["deep"]] == [[0, 60, "30.0 m"], [120, 199, "40.0 m"]]
    assert r["late"][0][0] == 100 and r["late"][0][3] is True and r["late"][1][3] is False  # already so when the window starts
    assert [x[0] for x in r["stbd"]] == [40] and [x[0] for x in r["port"]] == [80]  # the order of 30 degrees does not count beside the actual angle
    assert [x[0] for x in r["either"]] == [40, 80] and r["none"] == [] and len(r["ordersOnly"]) == 1
    # Eased from 22 to 5 degrees for 5 s and put back is one place. Through midships to the other side and back within 6 s is two, whichever side is asked for.
    assert r["eased"] == [[0, 45, "conn.portSide(24.0°)"]]
    assert r["swung"] == [[[0, 20, "conn.portSide(22.0°)"], [26, 45, "conn.portSide(24.0°)"]]] * 2
    # Both engines slowed down together: one place with the lowest speed. One alone is named.
    assert r["engines"][0][:3] == [100, 140, "40.0 rpm"] and r["engines"][0][4] == [] and len(r["engines"][1][4]) == 1
    assert r["sides"] == {"rudder": ["stbd", "port", "either"], "depth": ["over", "under"]}


def test_speeds_are_values_to_look_for():
    r = case("own")
    assert r["speeds"] == [["sog", "conn.of(plot.key.sog|kn)", 72, 15]]  # with the last report before the window; nothing for a speed that was not recorded
    assert r["fast"] == [[60, 100, 12.5]]


def test_the_first_condition_is_near_what_was_recorded():
    r = case("own")
    assert r["usual"] == {"rudder": ["either", 20], "rpmS": ["over", 81], "depth": ["under", 10], "sog": ["over", 11]}
    assert r["slow"] == ["over", 3]  # 3.4 kn: one decimal below 5


def test_the_largest_losses_of_speed_are_listed_in_time_order():
    r = case("falls")
    t, to, before, after = r["sharp"][0]
    assert 299 <= t <= 301 and 303 <= to <= 305 and (before, after) == (8, 4.6), r["sharp"]
    # A slow loss of 1.2 kn a minute is 0.4 kn within 20 s: each place a minute from the others.
    assert len(r["sharp"]) == 5 and all(600 <= x[0] < 900 and x[2] - x[3] < 0.6 for x in r["sharp"][1:])
    assert r["late"] == [] and r["rest"] == []
    assert r["wrong"] == [], "one wrong report"
    assert r["gap"] == [] and len(r["slowReports"]) == 1, "a gap counts only for an instrument that reports slowly"
    assert r["many"] == [700, 900, 1100, 1300, 1500], "the five largest of eight, each larger than the one before"
    assert r["choices"] == [[["slowing", "speed", 5]], [["slowing", "speed", 0]], []]


def test_overlapping_sound_is_counted_once():
    assert case("covered") == [30, 3, 0]


def test_a_rudder_report_that_stands_still_hides_no_busy_period():
    alone, first, last = case("still")
    assert alone == first == last == [[85, 9]], (alone, first, last)


def test_rudder_moved_by_the_autopilot_is_no_operation():
    r = case("autopilot")
    # Without a word about who steered, everything counts: the sea hides the four movements by hand behind its own.
    assert r["silent"] == [[0, 15], [310, 14]], r
    assert r["hand"] == r["track"] == r["override"] == [[1170, 8]], r
    # Steered by an order of the rudder angle from outside, or one of two instruments says by hand: it counts. Always on the autopilot: nothing does.
    assert r["rudder"] == r["two"] == r["silent"] and r["always"] == [], r
    # A steering mode is taken to last 2 minutes after its last report, and no longer than the instrument itself says that it has none.
    assert r["stopped"] == [[390, 9], [1170, 8]] and r["blank"] == [[290, 15], [1170, 8]], r


def test_levers_sent_in_turn_are_found_once():
    r = case("turns")
    assert {k: [h["t"] for h in v] for k, v in r.items()} == {"allSteps": [0, 1, 200], "astern": [], "step0": [1], "step3": [200], "step4": [0]}


def test_an_order_heard_every_ten_seconds_says_between_which_reports_it_was_given():
    r = case("heard")
    assert r["ten"].startswith("at 160 event.between(150     |160     )conn.sepc14 FULL ASTERN")
    # Heard every second, or only when the lever is moved: the time of the place is that of the order.
    assert r["second"].startswith("at 155 c14 FULL ASTERN") and r["moved"].startswith("at 155 c14 FULL ASTERN")


def test_the_losses_of_speed_can_be_asked_for_beside_the_curves():
    assert case("asked") == {"hidden": [False, True], "revealed": ["conningDetails"], "chosen": "slowing", "places": 1}


def test_an_own_condition_can_be_set_for_every_value_drawn_as_a_curve():
    r = case("offered")
    assert r["keys"] == ["sog", "rudder", "thruster1", "rot", "depth"] and r["found"] == [30]
