"""HA-input -> public-state matrix for derive().

Casa owns no house mode (0.2.11): the backend turns one raw HA
snapshot (alarm panel, persons, contacts, motion events) into
the public state, and the frontend derives the situation from
that alone (frontend/test/state-matrix.test.mjs). These tests
sweep the input dimensions and assert the derived persons and
exceptions, plus that no mode ever appears or is remembered.
"""

import copy
import itertools
import json

import pytest

from app import main

ALARMS = [
    "disarmed", "armed_home", "armed_away", "armed_night",
    "armed_custom_bypass", "arming", "pending", "disarming",
    "triggered", "unavailable", "unknown", None,
]
# (person state, minutes since change, counts as home)
PRESENCE = [
    ("home", 300, True),
    ("not_home", 5, True),    # grace: sleeping phone
    ("not_home", 90, False),
    ("unknown", 90, False),
]
# (contact open, minutes since change, exception expected)
CONTACTS = [(False, 300, False), (True, 5, False), (True, 25, True)]
# (minutes since motion event, exception expected)
MOTIONS = [(95, False), (2, True)]


@pytest.fixture(autouse=True)
def clean_preferences():
    """derive() reads preferences; pin them, restore after."""
    saved = copy.deepcopy(main.app_state)
    main.app_state["settings"] = dict(main.DEFAULT_SETTINGS)
    main.app_state["dismissed"] = {}
    main.app_state["snoozed_until"] = None
    yield
    main.app_state.clear()
    main.app_state.update(saved)


def raw_state(alarm, presence, contact, motion_minutes, target=None):
    raw = main._mock_raw()
    raw["alarm"] = None if alarm is None else {
        **raw["alarm"], "state": alarm, "target": target,
        "delay": None}
    person_state, person_age, _ = presence
    raw["persons"] = [
        {"entity_id": "person.anna", "name": "Anna",
         "state": person_state, "since": main._iso(person_age)},
        {"entity_id": "person.ben", "name": "Ben",
         "state": "not_home", "since": main._iso(300)},
    ]
    contact_open, contact_age, _ = contact
    for item in raw["contacts"]:
        item.update(open=False, since=main._iso(300))
    raw["contacts"][1].update(open=contact_open,
                              since=main._iso(contact_age))
    for event in raw["motion_events"]:
        event["at"] = main._iso(370)
    raw["motion_events"][0]["at"] = main._iso(motion_minutes)
    raw["waste"] = {"label": "Papier", "in_days": 1}
    return raw


def expected_exceptions(alarm, contact, motion_minutes):
    expected = {}
    if motion_minutes < main.MOTION_EXCEPTION_S / 60:
        expected["motion"] = (
            "needs" if str(alarm).startswith("armed")
            or alarm == "pending" else "hint")
    if contact[2]:
        expected["contact"] = "needs"
    if alarm in ("triggered", "unavailable", "unknown"):
        expected["alarm"] = "needs"
    return expected


def test_derive_matrix_alarm_presence_contact_motion():
    checked = 0
    for alarm, presence, contact, (motion_minutes, _) in itertools.product(
            ALARMS, PRESENCE, CONTACTS, MOTIONS):
        raw = raw_state(alarm, presence, contact, motion_minutes)
        before = json.dumps(raw, sort_keys=True)
        state = main.derive(raw)
        label = f"{alarm} {presence} {contact} motion={motion_minutes}"
        checked += 1

        # Pure derivation, no house mode in or out.
        assert json.dumps(raw, sort_keys=True) == before, label
        assert "mode" not in state, label
        assert "mode_since" not in state, label
        assert set(main.app_state) == {
            "settings", "app_links", "dismissed", "snoozed_until"}, label
        if alarm is None:
            assert state["alarm"] is None, label
        else:
            assert state["alarm"]["state"] == alarm, label

        # Presence grace never overrides an away-armed panel:
        # just after leaving, phones are still inside the grace
        # window but nobody is home.
        expected_home = presence[2] and not (
            alarm == "armed_away" and presence[0] != "home")
        assert state["persons"][0]["home"] is expected_home, label
        assert state["persons"][1]["home"] is False, label

        by_kind = {e["kind"]: e["severity"]
                   for e in state["exceptions"]}
        assert by_kind == expected_exceptions(
            alarm, contact, motion_minutes), label
        # Waste is a slot, never an exception.
        assert state["waste"] == {"label": "Papier", "in_days": 1}, label
    assert checked == len(ALARMS) * len(PRESENCE) * len(CONTACTS) \
        * len(MOTIONS)


def test_derive_threshold_boundaries():
    # Presence grace and exception thresholds are strict ages:
    # just inside counts, just outside does not.
    raw = raw_state("disarmed", ("not_home", 29, True),
                    (True, 14, False), 29)
    state = main.derive(raw)
    assert state["persons"][0]["home"] is True
    assert {e["kind"] for e in state["exceptions"]} == {"motion"}

    raw = raw_state("disarmed", ("not_home", 31, False),
                    (True, 16, True), 31)
    state = main.derive(raw)
    assert state["persons"][0]["home"] is False
    assert {e["kind"] for e in state["exceptions"]} == {"contact"}


@pytest.mark.parametrize(("alarm", "target", "expected"), [
    ("armed_away", None, False),
    ("arming", "armed_away", False),
    ("arming", "away", False),
    ("arming", "armed_home", True),
    ("armed_home", None, True),
    ("disarmed", None, True),
])
def test_presence_grace_yields_to_away_panel(alarm, target, expected):
    # Both phones left five minutes ago: inside the grace
    # window, but an away panel is the stronger HA truth.
    raw = raw_state(alarm, ("not_home", 5, True),
                    (False, 300, False), 95, target=target)
    raw["persons"][1].update(state="not_home", since=main._iso(5))
    state = main.derive(raw)
    assert [p["home"] for p in state["persons"]] == [expected, expected]

    # A person HA actually reports home stays home even while
    # armed away; only the grace inference is suppressed.
    raw["persons"][0].update(state="home", since=main._iso(5))
    assert main.derive(raw)["persons"][0]["home"] is True


def test_preferences_gate_exceptions_not_situation_inputs():
    raw = raw_state("armed_away", PRESENCE[2], CONTACTS[2], 2)
    main.app_state["settings"]["exc_motion"] = False
    main.app_state["settings"]["exc_contacts"] = False
    state = main.derive(raw)
    assert state["exceptions"] == []
    # The HA inputs themselves stay visible for headline/cards.
    assert state["alarm"]["state"] == "armed_away"
    assert state["contacts"][1]["open"] is True

    main.app_state["settings"] = dict(main.DEFAULT_SETTINGS)
    motion = next(e for e in main.derive(raw)["exceptions"]
                  if e["kind"] == "motion")
    main.app_state["dismissed"][motion["id"]] = main._iso(0)
    kinds = {e["kind"] for e in main.derive(raw)["exceptions"]}
    assert kinds == {"contact"}

    main.app_state["dismissed"] = {}
    main.app_state["snoozed_until"] = main._iso(-60)  # future
    kinds = {e["kind"] for e in main.derive(raw)["exceptions"]}
    assert kinds == {"contact"}
