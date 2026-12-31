import os

os.environ.setdefault("MOCK_MODE", "1")
os.environ.setdefault("STATE_FILE", "/tmp/casa-test-state.json")

from app import main


def test_batch_plan_groups_identical():
    plan = [{"domain": "light", "service": "turn_off",
             "entity_id": f"light.x{i}", "data": {}} for i in range(8)]
    batched = main.batch_plan(plan)
    assert len(batched) == 1
    assert len(batched[0]["entity_id"]) == 8


def test_batch_plan_keeps_distinct():
    plan = [
        {"domain": "light", "service": "turn_off",
         "entity_id": "light.a", "data": {}},
        {"domain": "climate", "service": "set_temperature",
         "entity_id": "climate.a", "data": {"temperature": 20.0}},
    ]
    assert len(main.batch_plan(plan)) == 2


def test_derive_home_calm():
    state = main.derive(main._mock_raw())
    assert state["mode"] in main.MODES
    assert len(state["persons"]) == 2
    assert state["alarm"]["state"] in (
        "disarmed", "armed_home", "armed_away")


def test_presence_grace():
    raw = main._mock_raw()
    raw["persons"][0]["state"] = "not_home"
    raw["persons"][0]["since"] = main._iso(5)  # sleeping phone
    assert main.derive(raw)["persons"][0]["home"] is True
    raw["persons"][0]["since"] = main._iso(90)
    assert main.derive(raw)["persons"][0]["home"] is False


def test_open_contact_exception_after_threshold():
    raw = main._mock_raw()
    raw["contacts"][2]["open"] = True
    raw["contacts"][2]["since"] = main._iso(25)
    kinds = [e["kind"] for e in main.derive(raw)["exceptions"]]
    assert "contact" in kinds
    raw["contacts"][2]["since"] = main._iso(5)
    kinds = [e["kind"] for e in main.derive(raw)["exceptions"]]
    assert "contact" not in kinds


def test_motion_exception_and_dismiss():
    raw = main._mock_raw()
    raw["motion_events"][0]["at"] = main._iso(2)
    exc = [e for e in main.derive(raw)["exceptions"]
           if e["kind"] == "motion"]
    assert exc
    assert exc[0]["camera_id"] == "camera.front_door"
    main.app_state["dismissed"][exc[0]["id"]] = main._iso(0)
    try:
        kinds = [e["kind"] for e in main.derive(raw)["exceptions"]]
        assert "motion" not in kinds
    finally:
        main.app_state["dismissed"].pop(exc[0]["id"], None)


def test_mode_helper_wins():
    raw = main._mock_raw()
    raw["mode_helper"] = {"entity_id": "input_select.haus_modus",
                          "state": "Nacht", "options": ["Zuhause", "Nacht"]}
    assert main.derive(raw)["mode"] == "night"


def test_leave_plan_explicit_targets():
    raw = main._mock_raw()
    plan = main._mode_plan("leave", raw, None)
    services = {(p["domain"], p["service"]) for p in plan}
    assert ("alarm_control_panel", "alarm_arm_away") in services
    assert ("light", "turn_off") in services
    assert ("climate", "set_temperature") in services
    temps = [p["data"]["temperature"] for p in plan
             if p["domain"] == "climate"]
    assert temps
    assert all(t == 20.0 for t in temps)


def test_ws_relevance():
    msg = {"event": {"event_type": "state_changed",
                     "data": {"entity_id": "person.anna"}}}
    assert main.ws_event_relevant(msg) is True
    msg["event"]["data"]["entity_id"] = "sensor.unrelated"
    assert main.ws_event_relevant(msg) is False


def test_backoff_capped():
    assert main.backoff_delay(20, 1.0) <= 30.0


def test_lights_total_and_all_on_plan():
    raw = main._mock_raw()
    assert main.derive(raw)["lights_total"] == len(raw["light_ids"])
    plan = main._mode_plan("all_on", raw, None)
    assert plan
    assert all(p["service"] == "turn_on" for p in plan)


def test_alarm_reject_reason_open_door():
    raw = main._mock_raw()
    raw["contacts"][1]["open"] = True
    assert main.alarm_reject_reason(raw, "armed_away") == \
        "Alarm bleibt Aus: Terrassentür offen"
    raw["alarm"]["state"] = "armed_away"
    assert main.alarm_reject_reason(raw, "armed_away") is None


def test_contact_exception_kind():
    raw = main._mock_raw()
    raw["contacts"][1]["open"] = True
    raw["contacts"][1]["since"] = main._iso(25)
    exc = [e for e in main.derive(raw)["exceptions"]
           if e["kind"] == "contact"]
    assert exc[0]["contact_kind"] == "door"
    assert exc[0]["sub"] == "Türkontakt"


def test_motion_time_from_events_not_camera():
    state = main.derive(main._mock_raw())
    by_id = {c["entity_id"]: c for c in state["cameras"]}
    assert by_id["camera.front_door"]["last_motion"] is not None
    # No motion event for these: honestly unknown, never invented.
    assert by_id["camera.garden"]["last_motion"] is None
    assert by_id["camera.living"]["last_motion"] is None


def test_match_motion_prefers_exact_and_latest():
    cams = [{"entity_id": "camera.front", "name": "Vorderseite"},
            {"entity_id": "camera.front_door", "name": "Haustür"}]
    motions = [
        {"name": "Vorderseite Bewegung", "at": "2026-12-30T10:00:00+00:00"},
        {"name": "Haustür Bewegung", "at": "2026-12-30T11:00:00+00:00"},
        {"name": "Haustür Klingeln", "at": "2026-12-30T12:00:00+00:00"},
    ]
    matched = main.match_motion(cams, motions)
    assert matched[0]["last_motion"] == "2026-12-30T10:00:00+00:00"
    assert matched[1]["last_motion"] == "2026-12-30T11:00:00+00:00"


def test_webrtc_signaling_translation():
    offer = main.ha_webrtc_offer("camera.x", "v=0...", 2)
    assert offer == {"id": 2, "type": "camera/webrtc/offer",
                     "entity_id": "camera.x", "offer": "v=0..."}
    cand = main.ha_webrtc_candidate("camera.x", "s1", {"candidate": "c"}, 11)
    assert cand["type"] == "camera/webrtc/candidate"
    assert cand["session_id"] == "s1"
    event = {"type": "event", "id": 2,
             "event": {"type": "answer", "answer": "v=0..."}}
    assert main.parse_ha_webrtc_event(event)["answer"] == "v=0..."
    assert main.parse_ha_webrtc_event({"type": "result"}) is None
    payload = main.client_config_payload(
        {"configuration": {"iceServers": []}, "dataChannel": "x"})
    assert payload["configuration"] == {"iceServers": []}
    assert payload["dataChannel"] == "x"


def test_exception_severity_motion_home_hint_away_needs():
    raw = main._mock_raw()
    raw["motion_events"][0]["at"] = main._iso(2)
    main.app_state["mode"] = "home"
    exc = [e for e in main.derive(raw)["exceptions"] if e["kind"] == "motion"]
    assert exc[0]["severity"] == "hint"
    main.app_state["mode"] = "away"
    try:
        exc = [e for e in main.derive(raw)["exceptions"]
               if e["kind"] == "motion"]
        assert exc[0]["severity"] == "needs"
    finally:
        main.app_state["mode"] = "home"


def test_exception_severity_contact_needs_alarm_needs_waste_own_slot():
    raw = main._mock_raw()
    raw["contacts"][1].update(open=True, since=main._iso(25))
    raw["waste"] = {"label": "Papier", "in_days": 1}
    raw["alarm"]["state"] = "unavailable"
    by_kind = {e["kind"]: e["severity"]
               for e in main.derive(raw)["exceptions"]}
    assert by_kind["contact"] == "needs"
    assert "waste" not in by_kind  # Papier: own slot, no exception
    assert by_kind["alarm"] == "needs"


def test_app_links_generic_max_and_editable():
    clean_app_links = main.clean_app_links
    links = clean_app_links([
        {"path": "a1_light", "title": "Licht", "sub": "Räume steuern"},
        {"path": "/b2_heat/", "title": "", "sub": ""},
        {"path": "c3_music", "title": "Musik", "sub": "x"},
        {"path": "a1_light", "title": "Doppelt", "sub": ""},
        {"path": "bad path", "title": "Nein", "sub": ""},
    ])
    assert links == [
        {"path": "a1_light", "title": "Licht", "sub": "Räume steuern"},
        {"path": "b2_heat", "title": "b2_heat", "sub": ""},
    ]
    assert clean_app_links(None) == []


def test_updates_count_from_template_and_derive():
    assert "states.update" in main.TEMPLATE
    assert "selectattr('state', 'eq', 'on')" in main.TEMPLATE
    raw = main._mock_raw()
    raw["updates"] = 3
    assert main.derive(raw)["updates"] == 3
    raw["updates"] = 0
    assert main.derive(raw)["updates"] == 0
    msg = {"event": {"event_type": "state_changed",
                     "data": {"entity_id": "update.core"}}}
    assert main.ws_event_relevant(msg) is True


def test_waste_calendar_start_becomes_in_days():
    from datetime import UTC, datetime, timedelta
    raw = main._mock_raw()
    raw["waste"] = {"label": "Papier",
                    "start": (datetime.now(UTC)
                              + timedelta(days=1)).isoformat()}
    assert main.derive(raw)["waste"] == {"label": "Papier", "in_days": 1}
    raw["waste"] = {"label": "Papier",
                    "start": (datetime.now(UTC)
                              + timedelta(days=9)).isoformat()}
    assert main.derive(raw)["waste"] is None
    assert "states.calendar" in main.TEMPLATE
    assert "states.switch" in main.TEMPLATE


def test_helper_plan_separate_from_mode_plan():
    raw = main._mock_raw()
    raw["mode_helper"] = {"entity_id": "input_select.haus_modus",
                          "state": "Zuhause",
                          "options": ["Zuhause", "Abwesend", "Nacht"]}
    assert all(c["domain"] != "input_select"
               for c in main._mode_plan("leave", raw, None))
    assert main._helper_plan("leave", raw)[0]["data"] == {"option": "Abwesend"}


def test_all_on_dim_at_night():
    raw = main._mock_raw()
    main.app_state["mode"] = "night"
    try:
        plan = main._mode_plan("all_on", raw, None)
        assert all(p["data"] == {"brightness_pct": 25} for p in plan)
    finally:
        main.app_state["mode"] = "home"


def test_leave_rejected_alarm_keeps_mode():
    import asyncio
    main.mock_raw["contacts"][1]["open"] = True
    main.mock_raw["alarm"]["state"] = "disarmed"
    main.app_state["mode"] = "home"
    lights_before = main.mock_raw["lights_on"]
    old_timeout = main.ALARM_CONFIRM_TIMEOUT_S
    main.ALARM_CONFIRM_TIMEOUT_S = 0.4
    try:
        result = asyncio.run(main.post_action(main.ActionIn(action="leave")))
        assert result["ok"] is False
        assert "Terrassentür offen" in result["failures"][0]
        assert main.app_state["mode"] == "home"
        assert main.mock_raw["lights_on"] == lights_before
    finally:
        main.ALARM_CONFIRM_TIMEOUT_S = old_timeout
        main.mock_raw["contacts"][1]["open"] = False


def test_mock_arm_away_exit_delay_home_and_disarm_immediate():
    main.mock_raw["alarm"].update(state="disarmed", target=None, delay=None)
    main._mock_service("alarm_control_panel", "alarm_arm_away",
                       {"entity_id": ["alarm_control_panel.home"]})
    alarm = main.derive(main.mock_raw)["alarm"]
    assert alarm["state"] == "arming"  # not armed_away yet
    assert alarm["target"] == "armed_away"
    assert alarm["delay"] == main.MOCK_EXIT_DELAY_S
    # Inaktiv cancels the exit delay immediately.
    main._mock_service("alarm_control_panel", "alarm_disarm",
                       {"entity_id": ["alarm_control_panel.home"]})
    assert main.mock_raw["alarm"]["state"] == "disarmed"
    # Zuhause is immediate, no arming transition.
    main._mock_service("alarm_control_panel", "alarm_arm_home",
                       {"entity_id": ["alarm_control_panel.home"]})
    assert main.mock_raw["alarm"]["state"] == "armed_home"
    main._mock_service("alarm_control_panel", "alarm_disarm",
                       {"entity_id": ["alarm_control_panel.home"]})


def test_public_alarm_target_and_delay_attrs():
    assert "'delay': s.attributes.get('delay')" in main.TEMPLATE
    raw = main._mock_raw()
    raw["alarm"].update(state="arming", target="away", delay=30)
    alarm = main.derive(raw)["alarm"]
    assert alarm["target"] == "armed_away"
    assert alarm["delay"] == 30.0
    # No reported delay (Ring): stays None, UI progress is
    # indeterminate instead of invented seconds.
    raw["alarm"].update(delay=None, target=None)
    main._alarm_request.update(target="armed_away",
                               at=main.time.monotonic())
    alarm = main.derive(raw)["alarm"]
    assert alarm["target"] == "armed_away"  # Casa's own request
    assert alarm["delay"] is None
    raw["alarm"]["state"] = "armed_away"
    alarm = main.derive(raw)["alarm"]
    assert alarm["target"] is None
    assert alarm["delay"] is None


def test_alarm_confirmed_transitions():
    raw = main._mock_raw()
    raw["alarm"]["state"] = "disarmed"
    assert main.alarm_confirmed(raw, "armed_home") is False
    raw["alarm"]["state"] = "arming"
    assert main.alarm_confirmed(raw, "armed_home") is True
    assert main.alarm_confirmed(raw, "disarmed") is False
    raw["alarm"]["state"] = "disarming"
    assert main.alarm_confirmed(raw, "disarmed") is True


def test_alarm_late_confirmation_no_false_rejection():
    # Ring lag: state stays stale ~0.6 s after the call, then
    # confirms. wait_for_alarm must not declare rejection.
    import asyncio
    main.mock_raw["alarm"].update(state="disarmed", target=None)
    for c in main.mock_raw["contacts"]:
        c["open"] = False
    old_lag, old_timeout = main.MOCK_ALARM_LAG_S, \
        main.ALARM_CONFIRM_TIMEOUT_S
    main.MOCK_ALARM_LAG_S = 0.6
    main.ALARM_CONFIRM_TIMEOUT_S = 3.0
    try:
        result = asyncio.run(
            main.post_alarm(main.AlarmIn(mode="armed_home")))
        assert result["ok"] is True, result
        assert result["state"]["alarm"]["state"] == "armed_home"
    finally:
        main.MOCK_ALARM_LAG_S, main.ALARM_CONFIRM_TIMEOUT_S = \
            old_lag, old_timeout
        main.mock_raw["alarm"].update(state="disarmed", target=None)


def test_alarm_unconfirmed_times_out_with_reason():
    import asyncio
    main.mock_raw["alarm"].update(state="disarmed", target=None)
    main.mock_raw["contacts"][1]["open"] = True
    old_timeout = main.ALARM_CONFIRM_TIMEOUT_S
    main.ALARM_CONFIRM_TIMEOUT_S = 0.4
    try:
        result = asyncio.run(
            main.post_alarm(main.AlarmIn(mode="armed_home")))
        assert result["ok"] is False
        assert "Terrassentür offen" in result["failures"][0]
    finally:
        main.ALARM_CONFIRM_TIMEOUT_S = old_timeout
        main.mock_raw["contacts"][1]["open"] = False
