"""Casa - minimal Home Assistant control center.

Presence, alarm, cameras and exceptions at a glance. The HA
setup defines the structure (persons, alarm panel, cameras,
contacts are discovered); Casa keeps no mapping and no house
state of its own. The situation is derived from the current HA
alarm/person state and the time of day, so external changes
(Ring schedule, automations, another app) are followed at once.
Only preferences (settings, app links, dismissed exceptions)
persist locally. Presence is a hint, never an auto switch.
"""
import asyncio
import copy
import gzip
import hashlib
import json
import os
import random
import time
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel

BASE = Path(__file__).parent
HA_API = os.getenv("HA_API_URL", "http://supervisor/core/api")
HA_WS_URL = os.getenv("HA_WS_URL") or (
    HA_API.replace("http://", "ws://").replace("https://", "wss://")
    .removesuffix("/api") + "/websocket")
TOKEN = os.getenv("SUPERVISOR_TOKEN", "")
OPTIONS_FILE = os.getenv("OPTIONS_FILE", "/data/options.json")
STATE_FILE = Path(os.getenv("STATE_FILE", "/data/casa-state.json"))
AWAY_TEMP = 20.0
PRESENCE_GRACE_S = 30 * 60  # sleeping phones drop off WiFi
CONTACT_EXCEPTION_S = 15 * 60
MOTION_EXCEPTION_S = 30 * 60

# The alarm step is the core of every house action and has no
# toggle: without it Verlassen/Nacht/Ankommen would promise a
# situation the derived state can never reach. Only the light
# and heating steps are optional preferences.
DEFAULT_SETTINGS = {
    "leave_lights": True, "leave_heating": True,
    "night_lights": True, "arrive_lights": True,
    "exc_motion": True, "exc_contacts": True, "exc_waste": True,
    "app_links": True,
}
MAX_APP_LINKS = 2  # footer rows; Home never scrolls, exceptions included
# Ring-style exit delay in mock mode: arm_away passes through
# `arming` (button progress), arm_home/disarm are immediate.
MOCK_EXIT_DELAY_S = float(os.getenv("MOCK_EXIT_DELAY", "30"))
# Ring/HA state lags the service call by seconds. Casa waits for
# confirmation instead of reading one stale state right after
# the call and falsely declaring rejection (segment bounced
# Zuhause -> Inaktiv -> Zuhause, 2026-12-31).
ALARM_CONFIRM_TIMEOUT_S = float(
    os.getenv("CASA_ALARM_CONFIRM_TIMEOUT_S", "8"))
ALARM_CONFIRM_POLL_S = 0.3
MOCK_ALARM_LAG_S = float(os.getenv("MOCK_ALARM_LAG", "0"))
# Last alarm target Casa itself requested. HA's `arming` state
# does not say where it is heading (no standard next_state), so
# the button that is loading is the one Casa tapped. Only used
# while the panel really is in a transition state.
_alarm_request: dict[str, Any] = {"target": None, "at": 0.0}
_mock_alarm_gen = 0


def load_options() -> dict[str, Any]:
    try:
        return json.loads(Path(OPTIONS_FILE).read_text())
    except (OSError, ValueError):
        return {}


OPTS = load_options()
MOCK = bool(OPTS.get("mock_mode", os.getenv("MOCK_MODE") == "1"))
MOCK_SCENARIO = os.getenv("MOCK_SCENARIO", "home")

# ---------------------------------------------------------------- state
app_state: dict[str, Any] = {
    "settings": dict(DEFAULT_SETTINGS),
    "app_links": [],
    "dismissed": {}, "snoozed_until": None,
}
_lock = asyncio.Lock()


def clean_app_links(value: Any) -> list[dict[str, str]]:
    """Generic app-link slot: max MAX_APP_LINKS existing HA app
    panels, chosen in Settings. The stored title is the panel
    title (fixed app name); only the short description is
    editable.
    Nothing app-specific is hardcoded here."""
    if not isinstance(value, list):
        return []
    links, seen = [], set()
    for item in value:
        if not isinstance(item, dict):
            continue
        path = str(item.get("path") or "").strip().strip("/")
        if not path or path in seen or "/" in path or " " in path:
            continue
        seen.add(path)
        links.append({
            "path": path[:80],
            "title": str(item.get("title") or path)[:32],
            "sub": str(item.get("sub") or "")[:48],
        })
        if len(links) >= MAX_APP_LINKS:
            break
    return links


def load_state() -> None:
    try:
        saved = json.loads(STATE_FILE.read_text())
    except (OSError, ValueError):
        return
    if isinstance(saved.get("settings"), dict):
        for key in DEFAULT_SETTINGS:
            if isinstance(saved["settings"].get(key), bool):
                app_state["settings"][key] = saved["settings"][key]
    app_state["app_links"] = clean_app_links(saved.get("app_links"))
    if isinstance(saved.get("dismissed"), dict):
        app_state["dismissed"] = saved["dismissed"]
    app_state["snoozed_until"] = saved.get("snoozed_until")
    # Migration (0.2.11): older versions persisted a house mode
    # that drifted against external alarm changes. Rewrite the
    # file without it so no house state survives on disk.
    if "mode" in saved or "mode_since" in saved:
        save_state()


def save_state() -> None:
    try:
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        STATE_FILE.write_text(json.dumps({
            key: app_state[key]
            for key in ("settings", "app_links", "dismissed",
                        "snoozed_until")}))
    except OSError:
        pass


load_state()

# ------------------------------------------------------------------ mock
def _iso(minutes_ago: float) -> str:
    return (datetime.now(UTC) - timedelta(minutes=minutes_ago)).isoformat()


def _mock_now(scenario: str) -> str:
    """Scenario clock for time-derived behaviour (deep-night dim)."""
    hour = {"night": 2, "night-off": 2, "away": 10, "armed": 20,
            "arming": 10, "pending": 18, "away-recent": 14,
            "arming-recent": 14}.get(scenario)
    now = datetime.now().astimezone()
    if hour is not None:
        now = now.replace(hour=hour, minute=0, second=0, microsecond=0)
    return now.isoformat()


def _mock_raw() -> dict:
    """Deterministic mock in the exact shape the HA template returns.
    Generic names only (public repo). Scenario via MOCK_SCENARIO."""
    scenario = MOCK_SCENARIO
    away = scenario in ("away", "away-recent")
    recent_away = scenario in ("away-recent", "arming-recent")
    # night-off: deep night, alarm disarmed (ventilating).
    night = scenario in ("night", "night-off")
    exc = scenario == "exceptions"
    triggered = scenario == "triggered"
    arming = scenario in ("arming", "arming-recent")
    pending = scenario == "pending"
    return {
        "persons": [
            {"entity_id": "person.anna", "name": "Anna",
             "state": "not_home" if away or recent_away else "home",
             "since": _iso(5 if recent_away else 420 if away else 95)},
            {"entity_id": "person.ben", "name": "Ben",
             "state": "home" if night or scenario == "partner" else "not_home",
             "since": _iso(5 if recent_away else 300 if night else 240)},
        ],
        "alarm": {"entity_id": "alarm_control_panel.home",
                  "name": "Ring Alarm",
                  "state": ("triggered" if triggered else
                            "arming" if arming else
                            "pending" if pending else
                            "armed_away" if away else
                            "armed_home" if scenario in ("night", "armed")
                            else "disarmed"),
                  "target": "armed_away" if arming else None,
                  "delay": MOCK_EXIT_DELAY_S if arming or pending else None,
                  "code_required": False,
                  "since": _iso(0 if arming or pending else
                                5 if recent_away else
                                420 if away else 60)},
        "contacts": [
            {"entity_id": "binary_sensor.front_door", "name": "Eingangstür",
             "kind": "door", "open": False, "since": _iso(180)},
            {"entity_id": "binary_sensor.terrace_door", "name": "Terrassentür",
             "kind": "door", "open": exc, "since": _iso(25 if exc else 180)},
            {"entity_id": "binary_sensor.kitchen_window",
             "name": "Küchenfenster", "kind": "window", "open": False,
             "since": _iso(180)},
            {"entity_id": "binary_sensor.bath_window", "name": "Gäste-WC",
             "kind": "window", "open": False, "since": _iso(180)},
        ],
        "keypad_motion": False,
        "cameras": [
            {"entity_id": f"camera.{slug}", "name": name, "available": True,
             "stream": True}
            for slug, name in [
                ("front_door", "Haustür"), ("front", "Vorderseite"),
                ("entry", "Eingang"), ("garden", "Garten"),
                ("basement", "Untergeschoss"), ("living", "Wohnzimmer")]],
        # Motion time comes from motion events, never from the camera
        # entity (its last_changed is the idle state, not the event).
        # Cameras without a motion event honestly report unknown.
        "motion_events": [
            {"entity_id": f"event.{slug}_bewegung", "name": f"{name} Bewegung",
             "at": _iso(mins)}
            for slug, name, mins in [
                ("front_door", "Haustür", 2 if exc or scenario in ("hint", "away") else 95),
                ("front", "Vorderseite", 5 if exc else 38),
                ("entry", "Eingang", 370)]],
        "lights_on": 0 if (away or night) else 3,
        "light_ids": [f"light.room_{i}" for i in range(6)],
        "climate_ids": ["climate.living", "climate.bedroom"],
        "temp": 20.0 if (away or night) else 22.0,
        "weather": {"temp": 9.9, "condition": "rainy"},
        "waste": {"label": "Papier", "in_days": 1 if exc else 2},
        "waste_start": None,
        "siren": {"entity_id": "switch.siren", "on": False},
        "chirps": {"entity_id": "switch.chirps", "on": True},
        "now": _mock_now(scenario),
        # HA update.* entities in state "on" (skipped/current = off).
        "updates": int(os.getenv("MOCK_UPDATES", "3")),
    }


mock_raw = _mock_raw()
if MOCK and not app_state["app_links"]:
    # Generic mock examples only; live selection is the user's.
    app_state["app_links"] = [
        {"path": "mock_light", "title": "Licht App", "sub": "Räume steuern"},
        {"path": "mock_heat", "title": "Heizung App", "sub": "Temperaturen"},
    ]

# ------------------------------------------------------------- HA access
# One template render returns everything Casa shows. It is the single
# source of truth; the websocket below is only a change trigger.
TEMPLATE = """
{% set ns = namespace(persons=[], contacts=[], cameras=[], lights=[],
                      climates=[], temps=[], motions=[], alarm=none,
                      weather=none, waste=none, siren=none, chirps=none,
                      keypad=false) %}
{% for s in states.person %}
  {% set ns.persons = ns.persons + [{'entity_id': s.entity_id,
    'name': s.name, 'state': s.state,
    'since': s.last_changed.isoformat()}] %}
{% endfor %}
{% for s in states.alarm_control_panel %}
  {% if ns.alarm is none %}
    {% set ns.alarm = {'entity_id': s.entity_id, 'name': s.name,
      'state': s.state, 'since': s.last_changed.isoformat(),
      'code_required': s.attributes.get('code_arm_required', false),
      'delay': s.attributes.get('delay'),
      'target': s.attributes.get('next_state')
        or s.attributes.get('arming_to')
        or s.attributes.get('target_state'),
      'delay_until': s.attributes.get('delay_until')
        or s.attributes.get('transitionDelayEndTimestamp')
        or s.attributes.get('transition_delay_end_timestamp')} %}
  {% endif %}
{% endfor %}
{% for s in states.binary_sensor %}
  {% set dc = s.attributes.get('device_class') %}
  {% if dc in ['door', 'window', 'opening'] %}
    {% set ns.contacts = ns.contacts + [{'entity_id': s.entity_id,
      'name': s.name, 'kind': 'door' if dc == 'door' else 'window',
      'open': s.state == 'on', 'since': s.last_changed.isoformat()}] %}
  {% endif %}
  {% if dc == 'motion' and 'keypad' in s.entity_id %}
    {% set ns.keypad = s.state == 'on' %}
  {% elif dc == 'motion' and s.state != 'unavailable' %}
    {% set ns.motions = ns.motions + [{'entity_id': s.entity_id,
      'name': s.name, 'at': s.last_changed.isoformat()}] %}
  {% endif %}
{% endfor %}
{% for s in states.event %}
  {% if s.attributes.get('device_class') == 'motion'
        and s.state not in ['unknown', 'unavailable'] %}
    {% set ns.motions = ns.motions + [{'entity_id': s.entity_id,
      'name': s.name, 'at': s.state}] %}
  {% endif %}
{% endfor %}
{% for s in states.camera %}
  {% set ns.cameras = ns.cameras + [{'entity_id': s.entity_id,
    'name': s.name, 'available': s.state != 'unavailable',
    'stream': true}] %}
{% endfor %}
{% for s in states.light %}
  {% set ns.lights = ns.lights + [s.entity_id] %}
{% endfor %}
{% for s in states.climate %}
  {% set ns.climates = ns.climates + [s.entity_id] %}
  {% if s.attributes.get('current_temperature') is number %}
    {% set ns.temps = ns.temps + [s.attributes.current_temperature] %}
  {% endif %}
{% endfor %}
{% for s in states.switch %}
  {% set nm = (s.entity_id ~ ' ' ~ s.name) | lower %}
  {% if ns.siren is none and ('siren' in nm) %}
    {% set ns.siren = {'entity_id': s.entity_id, 'on': s.state == 'on'} %}
  {% elif ns.chirps is none and ('chirp' in nm) %}
    {% set ns.chirps = {'entity_id': s.entity_id, 'on': s.state == 'on'} %}
  {% endif %}
{% endfor %}
{% for s in states.calendar %}
  {% set nm = (s.entity_id ~ ' ' ~ s.name ~ ' '
      ~ s.attributes.get('message', '')) | lower %}
  {% if ns.waste is none and ('papier' in nm or 'müll' in nm
      or 'muell' in nm or 'waste' in nm or 'abholung' in nm) %}
    {% set ns.waste = {'label': s.attributes.get('message') or s.name,
      'start': s.attributes.get('start_time')} %}
  {% endif %}
{% endfor %}
{% for s in states.weather %}
  {% if ns.weather is none %}
    {% set ns.weather = {'temp': s.attributes.get('temperature'),
                         'condition': s.state} %}
  {% endif %}
{% endfor %}
{{ {'persons': ns.persons, 'alarm': ns.alarm, 'contacts': ns.contacts,
    'keypad_motion': ns.keypad, 'cameras': ns.cameras,
    'motion_events': ns.motions,
    'lights_on': states.light | selectattr('state', 'eq', 'on')
      | list | count,
    'light_ids': ns.lights, 'climate_ids': ns.climates,
    'temp': (ns.temps | sum / ns.temps | count) if ns.temps else none,
    'weather': ns.weather, 'waste': ns.waste, 'siren': ns.siren,
    'updates': states.update | selectattr('state', 'eq', 'on')
      | list | count,
    'chirps': ns.chirps, 'now': now().isoformat()} | tojson }}
""".strip()

_client: httpx.AsyncClient | None = None


def _http() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(
            timeout=httpx.Timeout(connect=3, read=8, write=5, pool=3),
            headers={"Authorization": f"Bearer {TOKEN}"},
            limits=httpx.Limits(max_connections=20,
                                max_keepalive_connections=10,
                                keepalive_expiry=60),
        )
    return _client


async def _ha_post(path: str, payload: dict) -> httpx.Response:
    if not TOKEN:
        raise HTTPException(503, "SUPERVISOR_TOKEN missing")
    try:
        response = await _http().post(f"{HA_API}{path}", json=payload)
        response.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"Home Assistant nicht erreichbar: {exc}") from exc
    return response


async def ha_fetch() -> dict:
    if MOCK:
        return copy.deepcopy(mock_raw)
    response = await _ha_post("/template", {"template": TEMPLATE})
    try:
        return json.loads(response.text)
    except ValueError as exc:
        raise HTTPException(502, "Ungültige Antwort von Home Assistant") from exc


def batch_plan(plan: list[dict]) -> list[dict]:
    """Group identical service+data into one call with entity_id list."""
    grouped: dict[str, dict] = {}
    for item in plan:
        key = json.dumps([item["domain"], item["service"],
                          item.get("data", {})], sort_keys=True)
        if key not in grouped:
            grouped[key] = {"domain": item["domain"],
                            "service": item["service"],
                            "data": dict(item.get("data", {})),
                            "entity_id": []}
        grouped[key]["entity_id"].append(item["entity_id"])
    return list(grouped.values())


async def _call(call: dict) -> str | None:
    data = dict(call["data"], entity_id=call["entity_id"])
    if MOCK:
        _mock_service(call["domain"], call["service"], data)
        return None
    try:
        await _ha_post(f"/services/{call['domain']}/{call['service']}", data)
        return None
    except HTTPException as exc:
        return f"{call['domain']}.{call['service']}: {exc.detail}"


async def run_plan(plan: list[dict]) -> list[str]:
    """Batched, parallel dispatch; returns partial-failure messages."""
    if not plan:
        return []
    results = await asyncio.gather(*(_call(c) for c in batch_plan(plan)))
    schedule_flush()
    return [r for r in results if r]


async def _mock_finish_arming(gen: int) -> None:
    await asyncio.sleep(MOCK_EXIT_DELAY_S)
    if gen != _mock_alarm_gen or not mock_raw["alarm"]:
        return  # disarmed/changed during the exit delay
    if mock_raw["alarm"]["state"] == "arming":
        mock_raw["alarm"].update(
            state=mock_raw["alarm"].get("target") or "armed_away",
            target=None, delay=None, since=_iso(0))
        schedule_flush()


def _mock_apply_alarm(service: str) -> None:
    if service == "alarm_arm_away" and MOCK_EXIT_DELAY_S > 0:
        # Ring exit delay: `arming` first, armed_away only
        # after the countdown — the button shows progress.
        mock_raw["alarm"].update(
            state="arming", target="armed_away",
            delay=MOCK_EXIT_DELAY_S, since=_iso(0))
        try:
            asyncio.get_running_loop().create_task(
                _mock_finish_arming(_mock_alarm_gen))
        except RuntimeError:
            pass
    else:
        # Zuhause and Inaktiv are immediate (no exit delay).
        mock_raw["alarm"].update(
            state={"alarm_arm_away": "armed_away",
                   "alarm_arm_home": "armed_home",
                   "alarm_disarm": "disarmed"}.get(
                       service, mock_raw["alarm"]["state"]),
            target=None, delay=None, since=_iso(0))


def _mock_service(domain: str, service: str, data: dict) -> None:
    global _mock_alarm_gen
    ids = data.get("entity_id", [])
    if domain == "alarm_control_panel" and mock_raw["alarm"]:
        if service != "alarm_disarm" and any(
                c["open"] for c in mock_raw["contacts"]):
            return  # Ring-like rejection: open contact, state returns
        _mock_alarm_gen += 1
        gen = _mock_alarm_gen
        if MOCK_ALARM_LAG_S > 0:
            # Stale-state simulation: panel confirms late, the
            # old state stays readable in between.
            async def _lagged() -> None:
                await asyncio.sleep(MOCK_ALARM_LAG_S)
                if gen == _mock_alarm_gen:
                    _mock_apply_alarm(service)
                    schedule_flush()
            try:
                asyncio.get_running_loop().create_task(_lagged())
            except RuntimeError:
                _mock_apply_alarm(service)
            return
        _mock_apply_alarm(service)
    elif domain == "light":
        mock_raw["lights_on"] = len(ids) if service == "turn_on" else 0
    elif domain == "switch":
        for key in ("siren", "chirps"):
            if mock_raw[key] and mock_raw[key]["entity_id"] in ids:
                mock_raw[key]["on"] = service == "turn_on"


# ------------------------------------------------------- live push (SSE)
CACHE_TTL = 0.75
HEARTBEAT_S = 15.0
REGISTRY_EVENTS = {"entity_registry_updated", "area_registry_updated",
                   "device_registry_updated"}


def _sse_frame(event: str, data: bytes, frame_id: int | None = None) -> bytes:
    head = f"id: {frame_id}\n" if frame_id is not None else ""
    return f"{head}event: {event}\ndata: ".encode() + data + b"\n\n"


class Hub:
    """SSE subscribers; slow clients keep only the newest frame."""

    def __init__(self) -> None:
        self.clients: set[asyncio.Queue] = set()

    def broadcast(self, frame: bytes) -> None:
        for queue in list(self.clients):
            try:
                queue.put_nowait(frame)
            except asyncio.QueueFull:
                while not queue.empty():
                    queue.get_nowait()
                queue.put_nowait(frame)


hub = Hub()


class Debouncer:
    """Trailing debounce with max wait."""

    def __init__(self, fn, delay: float = 0.2, max_wait: float = 1.0) -> None:
        self._fn = fn
        self._delay = delay
        self._max_wait = max_wait
        self._task: asyncio.Task | None = None
        self._first = 0.0
        self._at = 0.0

    def trigger(self) -> None:
        now = time.monotonic()
        if self._task is None or self._task.done():
            self._first = now
            self._at = now + self._delay
            self._task = asyncio.get_running_loop().create_task(self._run())
        else:
            self._at = min(now + self._delay, self._first + self._max_wait)

    async def _run(self) -> None:
        while True:
            wait = self._at - time.monotonic()
            if wait <= 0:
                break
            await asyncio.sleep(wait)
        self._task = None
        await self._fn()


def _age_s(iso: str | None) -> float | None:
    if not iso:
        return None
    try:
        return (datetime.now(UTC)
                - datetime.fromisoformat(iso)).total_seconds()
    except ValueError:
        return None


_MOTION_NOISE = {"bewegung", "motion", "klingel", "ding", "kamera",
                 "camera", "live", "view", "ring"}


def _norm_name(name: str) -> set[str]:
    cleaned = "".join(ch if ch.isalnum() else " " for ch in name.lower())
    return {w for w in cleaned.split() if w not in _MOTION_NOISE}


def match_motion(cameras: list[dict], motions: list[dict]) -> list[dict]:
    """Attach last-motion time from motion events, matched by name.

    The camera entity's own last_changed is its idle state, not the
    last event — using it made the snapshot age a lie. A camera
    without a matching motion event honestly gets None (unknown).
    """
    result = []
    for cam in cameras:
        cam_words = _norm_name(cam.get("name", ""))
        best_score, best_at = 0, None
        for motion in motions:
            words = _norm_name(motion.get("name", ""))
            if not cam_words or not words:
                continue
            if cam_words == words:
                score = 3
            elif cam_words <= words or words <= cam_words:
                score = 2
            elif cam_words & words:
                score = 1
            else:
                continue
            at = motion.get("at")
            if score > best_score or (score == best_score and at
                                      and (best_at is None or at > best_at)):
                best_score, best_at = score, at
        result.append(dict(cam, last_motion=best_at))
    return result


def public_alarm(raw_alarm: dict | None) -> dict | None:
    """Alarm for the wire: transition target + delay, honest.

    HA has no standard remaining-time attribute. Integrations
    that report `delay` (Alarmo/manual) or an end timestamp give
    a real countdown; Ring reports only `arming`, so the UI
    shows indeterminate button progress instead of fake seconds.
    The target comes from panel attributes when present, else
    from the request Casa itself just made."""
    if not raw_alarm:
        return None
    alarm = dict(raw_alarm)
    target = alarm.get("target")
    target = {"away": "armed_away", "home": "armed_home",
              "armed_away": "armed_away", "armed_home": "armed_home",
              "disarmed": "disarmed"}.get(str(target or ""))
    if not target and alarm.get("state") in ("arming", "disarming") \
            and time.monotonic() - _alarm_request["at"] < 600:
        target = _alarm_request["target"]
    alarm["target"] = target if alarm.get("state") in (
        "arming", "disarming") else None
    delay = alarm.get("delay")
    alarm["delay"] = float(delay) if isinstance(delay, (int, float)) \
        and delay > 0 else None
    if alarm.get("state") not in ("arming", "pending"):
        alarm["delay"] = None
        alarm["delay_until"] = None
    return alarm


def derive(raw: dict) -> dict:
    """Raw HA shape -> public state. Pure, unit-tested."""
    settings = app_state["settings"]
    alarm = public_alarm(raw.get("alarm"))
    alarm_state = (alarm or {}).get("state")
    # Armed (or arming) away is stronger evidence than WiFi
    # presence lag: just after leaving, both phones can still be
    # inside the sleeping-phone grace window, but the panel
    # already says nobody should be home. Grace must not paint
    # them green or turn the headline into "someone is home".
    away_armed = alarm_state == "armed_away" or (
        alarm_state == "arming"
        and (alarm or {}).get("target") == "armed_away")
    persons = []
    for person in raw.get("persons", []):
        home = person["state"] == "home"
        age = _age_s(person.get("since"))
        # Grace: recently-away still counts home (sleeping phone),
        # except while the panel is armed/arming away.
        if not home and not away_armed and age is not None \
                and age < PRESENCE_GRACE_S:
            home = True
        persons.append({"id": person["entity_id"], "name": person["name"],
                        "home": home, "since": person.get("since")})
    cameras = match_motion(raw.get("cameras", []),
                           raw.get("motion_events", []))
    exceptions = []
    snoozed = (_age_s(app_state.get("snoozed_until")) or 1) < 0
    if settings["exc_motion"] and not snoozed:
        for cam in cameras:
            age = _age_s(cam.get("last_motion"))
            if age is not None and 0 <= age < MOTION_EXCEPTION_S:
                exc_id = f"motion:{cam['entity_id']}:{cam['last_motion']}"
                if exc_id not in app_state["dismissed"]:
                    exceptions.append({
                        "id": exc_id, "kind": "motion",
                        "title": f"Bewegung · {cam['name']}",
                        "sub": "Ring", "at": cam["last_motion"],
                        "camera_id": cam["entity_id"],
                        # Motion needs attention while the panel
                        # is armed (away or home/night); disarmed
                        # at home it is only someone walking past.
                        "severity": "needs" if str(alarm_state).startswith(
                            "armed") or alarm_state == "pending"
                        else "hint"})
                break
    if settings["exc_contacts"]:
        for contact in raw.get("contacts", []):
            age = _age_s(contact.get("since"))
            if contact["open"] and age is not None \
                    and age >= CONTACT_EXCEPTION_S:
                exceptions.append({
                    "id": f"contact:{contact['entity_id']}",
                    "kind": "contact",
                    "contact_kind": contact.get("kind", "window"),
                    "title": f"{contact['name']} offen",
                    "sub": "Türkontakt" if contact.get("kind") == "door"
                           else "Fensterkontakt",
                    "at": contact["since"], "severity": "needs"})
    if alarm and alarm.get("state") in ("triggered", "unavailable", "unknown"):
        exceptions.append({
            "id": "alarm", "kind": "alarm",
            "title": "Alarm ausgelöst" if alarm["state"] == "triggered"
                     else "Alarm nicht verfügbar",
            "sub": alarm.get("name", "Alarm"), "at": alarm.get("since"),
            "severity": "needs"})
    # Waste (Papier) is not an exception: Home shows it in its own
    # slot under the exceptions, app links stay the footer.
    waste = raw.get("waste")
    if waste and waste.get("in_days") is None and waste.get("start"):
        try:
            start = datetime.fromisoformat(
                str(waste["start"]))
            if start.tzinfo is None:
                start = start.replace(tzinfo=UTC)
            days = (start.date() - datetime.now(UTC).date()).days
            waste = ({"label": waste.get("label") or "Müll",
                      "in_days": days} if 0 <= days <= 3 else None)
        except ValueError:
            waste = None
    elif waste and waste.get("in_days") is not None:
        waste = {"label": waste.get("label") or "Müll",
                 "in_days": waste["in_days"]}
    return {
        "persons": persons, "alarm": alarm,
        "contacts": raw.get("contacts", []),
        "keypad_motion": raw.get("keypad_motion", False),
        "cameras": cameras,
        "lights_on": raw.get("lights_on", 0),
        "lights_total": len(raw.get("light_ids", [])),
        "temp": raw.get("temp"), "weather": raw.get("weather"),
        "waste": waste, "siren": raw.get("siren"),
        "chirps": raw.get("chirps"), "settings": settings,
        "exceptions": exceptions,
        "updates": max(0, int(raw.get("updates") or 0)),
        "app_links": app_state["app_links"],
        "mock": MOCK,
    }


class StateStore:
    """Derived + serialized state cache, singleflight renders."""

    def __init__(self) -> None:
        self.body = b""
        self.body_gz = b""
        self.etag = ""
        self.version = 0
        self.at = 0.0
        self.dirty = True
        self.live = MOCK
        self.raw: dict = {}
        self.state: dict = {}
        self._gen = 0
        self._task: asyncio.Task | None = None

    def mark_dirty(self) -> None:
        self.dirty = True
        self._gen += 1

    def set_live(self, live: bool) -> None:
        if live == self.live:
            return
        self.live = live
        self.mark_dirty()
        hub.broadcast(_sse_frame("health", json.dumps({"live": live}).encode()))
        schedule_flush()

    async def refresh(self, force: bool = False) -> bool:
        if not force and not self.dirty \
                and time.monotonic() - self.at < CACHE_TTL:
            return False
        if self._task is None or self._task.done():
            self._task = asyncio.get_running_loop().create_task(
                self._refresh_once())
        return await asyncio.shield(self._task)

    async def _refresh_once(self) -> bool:
        gen = self._gen
        self.raw = await ha_fetch()
        self.state = derive(self.raw)
        payload = dict(self.state, live=self.live)
        body = json.dumps(payload, separators=(",", ":"),
                          ensure_ascii=False).encode()
        etag = hashlib.sha256(body).hexdigest()[:32]
        changed = etag != self.etag
        self.at = time.monotonic()
        if self._gen == gen:
            self.dirty = False
        if changed:
            self.body = body
            self.body_gz = gzip.compress(body, 6)
            self.etag = etag
            self.version += 1
        return changed


store = StateStore()


async def _flush() -> None:
    try:
        changed = await store.refresh(force=True)
    except HTTPException:
        return
    if changed:
        hub.broadcast(_sse_frame("state", store.body, store.version))


_debouncer = Debouncer(_flush)


def schedule_flush() -> None:
    store.mark_dirty()
    if hub.clients:
        _debouncer.trigger()


def backoff_delay(attempt: int, rand: float) -> float:
    return min(30.0, (2 ** min(attempt, 5)) * (0.5 + rand))


RELEVANT_DOMAINS = {"person", "alarm_control_panel", "binary_sensor",
                    "camera", "light", "climate", "weather",
                    "switch", "event", "update"}


def ws_event_relevant(message: dict) -> bool:
    event = message.get("event") or {}
    if event.get("event_type") in REGISTRY_EVENTS:
        return True
    if event.get("event_type") != "state_changed":
        return False
    entity_id = (event.get("data") or {}).get("entity_id", "")
    return entity_id.split(".")[0] in RELEVANT_DOMAINS


async def _ws_once() -> None:
    import websockets

    async with websockets.connect(HA_WS_URL, max_size=2 ** 22) as ws:
        await ws.recv()  # auth_required
        await ws.send(json.dumps({"type": "auth", "access_token": TOKEN}))
        auth = json.loads(await ws.recv())
        if auth.get("type") != "auth_ok":
            raise ConnectionError(f"HA websocket auth failed: {auth.get('type')}")
        await ws.send(json.dumps({"id": 1, "type": "subscribe_events",
                                  "event_type": "state_changed"}))
        store.set_live(True)
        async for raw in ws:
            try:
                message = json.loads(raw)
            except ValueError:
                continue
            if ws_event_relevant(message):
                schedule_flush()


async def _ws_loop() -> None:
    attempt = 0
    while True:
        try:
            await _ws_once()
            attempt = 0
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - reconnect loop
            print(f"Casa: HA websocket down ({exc}), reconnecting")
        store.set_live(False)
        attempt += 1
        await asyncio.sleep(backoff_delay(attempt, random.random()))


class LatestWins:
    """Coalesce bursts per key: only the newest run executes."""

    def __init__(self) -> None:
        self._pending: dict[str, Any] = {}
        self._running: set[str] = set()

    async def run(self, key: str, fn):
        self._pending[key] = fn
        if key in self._running:
            return None
        self._running.add(key)
        result = None
        try:
            while key in self._pending:
                current = self._pending.pop(key)
                result = await current()
        finally:
            self._running.discard(key)
        return result


latest = LatestWins()

# ------------------------------------------------------------------- app
@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = None
    if not MOCK and TOKEN:
        task = asyncio.create_task(_ws_loop())
    yield
    if task:
        task.cancel()


app = FastAPI(title="Casa", lifespan=lifespan)


def _state_response(request: Request) -> Response:
    if request.headers.get("if-none-match") == store.etag and store.etag:
        return Response(status_code=304, headers={"ETag": store.etag})
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(store.body_gz, media_type="application/json",
                        headers={"Content-Encoding": "gzip",
                                 "ETag": store.etag,
                                 "Cache-Control": "no-cache"})
    return Response(store.body, media_type="application/json",
                    headers={"ETag": store.etag,
                             "Cache-Control": "no-cache"})


@app.get("/api/state")
async def get_state(request: Request):
    await store.refresh()
    return _state_response(request)


@app.get("/api/events")
async def get_events(request: Request):
    queue: asyncio.Queue = asyncio.Queue(maxsize=4)
    hub.clients.add(queue)

    async def stream():
        try:
            await store.refresh()
            yield _sse_frame("state", store.body, store.version)
            while True:
                try:
                    frame = await asyncio.wait_for(queue.get(), HEARTBEAT_S)
                    yield frame
                except TimeoutError:
                    yield b": heartbeat\n\n"
        finally:
            hub.clients.discard(queue)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache",
                                      "X-Accel-Buffering": "no"})


class ActionIn(BaseModel):
    action: str
    code: str | None = None


class AlarmIn(BaseModel):
    mode: str  # disarmed | armed_home | armed_away
    code: str | None = None


class AppLinkIn(BaseModel):
    path: str
    title: str = ""
    sub: str = ""


class SettingsIn(BaseModel):
    settings: dict[str, bool] = {}
    app_links: list[AppLinkIn] | None = None


class ExceptionIn(BaseModel):
    id: str
    snooze: bool = False


class SwitchIn(BaseModel):
    which: str  # siren | chirps
    on: bool


def _is_night(raw: dict) -> bool:
    """Deep night from HA state: armed-home panel or HA clock."""
    if (raw.get("alarm") or {}).get("state") in (
            "armed_home", "armed_night"):
        return True
    try:
        hour = datetime.fromisoformat(str(raw.get("now"))).hour
    except ValueError:
        return False
    return hour >= 22 or hour < 5


def _action_plan(action: str, raw: dict, code: str | None) -> list[dict]:
    """Explicit target states per house action.

    The alarm step always runs (it is what makes the derived
    situation change); light/heating steps honour settings."""
    s = app_state["settings"]
    plan: list[dict] = []
    alarm = raw.get("alarm")
    alarm_data = {"code": code} if code else {}

    def alarm_call(service: str) -> None:
        # Already in the target state: skip the redundant call.
        target = {"alarm_arm_away": "armed_away",
                  "alarm_arm_home": "armed_home",
                  "alarm_disarm": "disarmed"}[service]
        if alarm and alarm.get("state") != target:
            plan.append({"domain": "alarm_control_panel",
                         "service": service,
                         "entity_id": alarm["entity_id"],
                         "data": alarm_data})

    def lights_off() -> None:
        plan.extend({"domain": "light", "service": "turn_off",
                     "entity_id": eid, "data": {}}
                    for eid in raw.get("light_ids", []))

    if action == "leave":
        alarm_call("alarm_arm_away")
        if s["leave_lights"]:
            lights_off()
        if s["leave_heating"]:
            plan += [{"domain": "climate", "service": "set_temperature",
                      "entity_id": eid, "data": {"temperature": AWAY_TEMP}}
                     for eid in raw.get("climate_ids", [])]
    elif action == "night":
        alarm_call("alarm_arm_home")
        if s["night_lights"]:
            lights_off()
    elif action in ("arrive", "wake"):
        alarm_call("alarm_disarm")
        if action == "arrive" and s["arrive_lights"]:
            plan += [{"domain": "light", "service": "turn_on",
                      "entity_id": eid, "data": {"brightness_pct": 40}}
                     for eid in raw.get("light_ids", [])[:2]]
    elif action == "all_off":
        lights_off()
    elif action == "all_on":
        # At night "Alles an" must not blast full brightness:
        # armed-home panel or deep night by HA's clock.
        data = {"brightness_pct": 25} if _is_night(raw) else {}
        plan += [{"domain": "light", "service": "turn_on",
                  "entity_id": eid, "data": data}
                 for eid in raw.get("light_ids", [])]
    return plan


# Alarm truth (blind test 0.2.7): the derived situation only
# changes when the alarm actually took the requested state. The
# alarm step runs first and alone; on rejection nothing else
# runs — Casa never claims "gesichert" over a disarmed panel.
EXPECTED_ALARM = {"leave": "armed_away", "night": "armed_home",
                  "arrive": "disarmed", "wake": "disarmed"}


@app.post("/api/action")
async def post_action(body: ActionIn):
    if body.action not in (*EXPECTED_ALARM, "all_off", "all_on"):
        raise HTTPException(400, "Unbekannte Aktion")
    await store.refresh()
    plan = _action_plan(body.action, store.raw, body.code)
    alarm_steps = [c for c in plan
                   if c["domain"] == "alarm_control_panel"]
    rest = [c for c in plan if c["domain"] != "alarm_control_panel"]
    failures: list[str] = []
    if alarm_steps:
        _alarm_request.update(target=EXPECTED_ALARM.get(body.action),
                              at=time.monotonic())
        failures = await run_plan(alarm_steps)
        expected = EXPECTED_ALARM.get(body.action)
        if not failures and expected \
                and not await wait_for_alarm(expected):
            reason = alarm_reject_reason(store.raw, expected)
            failures = [reason or
                        "Alarmstatus nicht bestätigt, bitte prüfen"]
    if failures:
        # Remaining steps not run: no false calm, and no local
        # mode that could claim otherwise.
        return {"ok": False, "failures": failures,
                "state": dict(store.state, live=store.live)}
    failures = await run_plan(rest)
    await store.refresh(force=True)
    return {"ok": not failures, "failures": failures,
            "state": dict(store.state, live=store.live)}


def alarm_confirmed(raw: dict, requested: str) -> bool:
    """Panel took the intent: final state, or its transition."""
    current = (raw.get("alarm") or {}).get("state")
    if current == requested:
        return True
    return current == ("disarming" if requested == "disarmed"
                       else "arming")


async def wait_for_alarm(requested: str) -> bool:
    """Poll until the panel confirms, deadline, or triggered.

    One immediate read after the service call races Ring's
    cloud lag and invents rejections; confirmation polling
    with a bounded deadline is the standard reconciliation.
    """
    deadline = time.monotonic() + ALARM_CONFIRM_TIMEOUT_S
    while True:
        await store.refresh(force=True)
        if alarm_confirmed(store.raw, requested):
            return True
        current = (store.raw.get("alarm") or {}).get("state")
        if current == "triggered" or time.monotonic() >= deadline:
            return False
        await asyncio.sleep(ALARM_CONFIRM_POLL_S)


def alarm_reject_reason(raw: dict, requested: str) -> str | None:
    """Why the panel did not take the requested state, if it didn't."""
    alarm = raw.get("alarm") or {}
    current = alarm.get("state")
    if not current or current == requested \
            or current in ("arming", "pending", "disarming"):
        return None  # transition accepted, exit/entry delay running
    open_names = [c["name"] for c in raw.get("contacts", []) if c["open"]]
    if open_names:
        reason = f"{', '.join(open_names)} offen"
    elif alarm.get("code_required"):
        reason = "Code erforderlich"
    else:
        reason = "Anlage hat abgelehnt, Status in Ring prüfen"
    label = {"disarmed": "Aus", "armed_home": "Scharf",
             "armed_away": "Scharf"}.get(current, current)
    return f"Alarm bleibt {label}: {reason}"


@app.post("/api/alarm")
async def post_alarm(body: AlarmIn):
    await store.refresh()
    alarm = store.raw.get("alarm")
    if not alarm:
        raise HTTPException(404, "Kein Alarm in Home Assistant")
    service = {"disarmed": "alarm_disarm", "armed_home": "alarm_arm_home",
               "armed_away": "alarm_arm_away"}.get(body.mode)
    if not service:
        raise HTTPException(400, "Unbekannter Alarm-Modus")
    data = {"code": body.code} if body.code else {}
    _alarm_request.update(target=body.mode, at=time.monotonic())
    failures = await run_plan([{"domain": "alarm_control_panel",
                                "service": service,
                                "entity_id": alarm["entity_id"],
                                "data": data}])
    if not failures and not await wait_for_alarm(body.mode):
        reason = alarm_reject_reason(store.raw, body.mode)
        failures = [reason or
                    "Alarmstatus nicht bestätigt, bitte prüfen"]
    return {"ok": not failures, "failures": failures,
            "state": dict(store.state, live=store.live)}


@app.post("/api/switch")
async def post_switch(body: SwitchIn):
    await store.refresh()
    target = store.raw.get(body.which)
    if body.which not in ("siren", "chirps") or not target:
        raise HTTPException(404, "Schalter nicht vorhanden")
    failures = await run_plan([{"domain": "switch",
                                "service": "turn_on" if body.on else "turn_off",
                                "entity_id": target["entity_id"],
                                "data": {}}])
    await store.refresh(force=True)
    return {"ok": not failures, "failures": failures,
            "state": dict(store.state, live=store.live)}


@app.post("/api/settings")
async def post_settings(body: SettingsIn):
    async with _lock:
        for key, value in body.settings.items():
            if key in DEFAULT_SETTINGS:
                app_state["settings"][key] = bool(value)
        if body.app_links is not None:
            app_state["app_links"] = clean_app_links(
                [link.model_dump() for link in body.app_links])
        save_state()
    schedule_flush()
    await store.refresh(force=True)
    return {"ok": True, "state": dict(store.state, live=store.live)}


@app.post("/api/exception")
async def post_exception(body: ExceptionIn):
    async with _lock:
        app_state["dismissed"][body.id] = _iso(0)
        if body.snooze:
            app_state["snoozed_until"] = (
                datetime.now(UTC) + timedelta(hours=1)).isoformat()
        save_state()
    schedule_flush()
    await store.refresh(force=True)
    return {"ok": True, "state": dict(store.state, live=store.live)}


_snapshot_cache: dict[str, tuple[float, bytes, str]] = {}
_snapshot_locks: dict[str, asyncio.Lock] = {}
SNAPSHOT_TTL = 60.0  # last-event image; frontend versions by motion time


@app.get("/api/camera/{entity_id}/snapshot")
async def camera_snapshot(entity_id: str):
    """Proxy the last-event snapshot; tokens never reach the frontend.

    Cached 60 s in the backend (singleflight per camera, so six
    parallel grid tiles share one HA/Ring round-trip each) and
    cacheable by the browser: the frontend versions the URL by
    last-motion time, so a new motion busts both caches.
    """
    if not entity_id.startswith("camera."):
        raise HTTPException(400, "Keine Kamera")
    headers = {"Cache-Control": "private, max-age=300"}
    if MOCK:
        svg = (b"<svg xmlns='http://www.w3.org/2000/svg' width='640' "
               b"height='360'><defs><linearGradient id='g' x1='0' y1='0' "
               b"x2='1' y2='1'><stop offset='0' stop-color='#3a4a3f'/>"
               b"<stop offset='1' stop-color='#141a16'/></linearGradient>"
               b"</defs><rect width='640' height='360' fill='url(#g)'/>"
               b"</svg>")
        return Response(svg, media_type="image/svg+xml", headers=headers)
    cached = _snapshot_cache.get(entity_id)
    if cached and time.monotonic() - cached[0] < SNAPSHOT_TTL:
        return Response(cached[1], media_type=cached[2], headers=headers)
    if not TOKEN:
        raise HTTPException(503, "SUPERVISOR_TOKEN missing")
    lock = _snapshot_locks.setdefault(entity_id, asyncio.Lock())
    async with lock:  # singleflight: waiters reuse the fresh cache
        cached = _snapshot_cache.get(entity_id)
        if cached and time.monotonic() - cached[0] < SNAPSHOT_TTL:
            return Response(cached[1], media_type=cached[2],
                            headers=headers)
        try:
            response = await _http().get(
                f"{HA_API}/camera_proxy/{entity_id}")
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise HTTPException(
                502, f"Snapshot nicht verfügbar: {exc}") from exc
        media = response.headers.get("content-type", "image/jpeg")
        _snapshot_cache[entity_id] = (
            time.monotonic(), response.content, media)
        return Response(response.content, media_type=media,
                        headers=headers)


# ------------------------------------------------------------- live view
# Native HA/Ring WebRTC. Casa relays only the signaling over its own
# websocket with the supervisor token (never in the frontend); media
# flows peer-to-peer browser <-> Ring/go2rtc, not through Ingress.
# On demand only: one session while the detail screen is open,
# closed on leave — a permanent Ring stream blocks motion events
# and drains battery cameras. Talk (HA 2026.12 Labs preview) is
# step two; this is recvonly.

def ha_webrtc_offer(entity_id: str, offer_sdp: str, msg_id: int) -> dict:
    return {"id": msg_id, "type": "camera/webrtc/offer",
            "entity_id": entity_id, "offer": offer_sdp}


def ha_webrtc_candidate(entity_id: str, session_id: str,
                        candidate: dict, msg_id: int) -> dict:
    return {"id": msg_id, "type": "camera/webrtc/candidate",
            "entity_id": entity_id, "session_id": session_id,
            "candidate": candidate}


def parse_ha_webrtc_event(message: dict) -> dict | None:
    """HA subscription event -> client message, or None to ignore."""
    if message.get("type") != "event":
        return None
    event = message.get("event") or {}
    if event.get("type") not in ("session", "answer", "candidate", "error"):
        return None
    return event


def client_config_payload(result: dict | None) -> dict:
    result = result or {}
    configuration = result.get("configuration") or {
        key: result[key] for key in ("iceServers", "iceTransportPolicy")
        if key in result}
    return {"type": "config", "configuration": configuration,
            "dataChannel": result.get("dataChannel")}


@app.websocket("/api/camera/{entity_id}/live")
async def camera_live(client: WebSocket, entity_id: str):
    await client.accept()
    if not entity_id.startswith("camera."):
        await client.close(code=4400)
        return
    if MOCK:
        await client.send_json({"type": "error", "code": "mock",
                                "message": "Live nur mit Home Assistant"})
        await client.close()
        return
    await store.refresh()
    known = {c["entity_id"] for c in store.raw.get("cameras", [])}
    if entity_id not in known or not TOKEN:
        await client.send_json({"type": "error", "code": "unknown_camera",
                                "message": "Kamera nicht gefunden"})
        await client.close()
        return
    import websockets

    session_id: str | None = None
    pending: list[dict] = []
    next_id = 10
    offer_id: int | None = None
    try:
        async with websockets.connect(HA_WS_URL, max_size=2 ** 22) as ha:
            await ha.recv()  # auth_required
            await ha.send(json.dumps(
                {"type": "auth", "access_token": TOKEN}))
            auth = json.loads(await ha.recv())
            if auth.get("type") != "auth_ok":
                raise ConnectionError("HA websocket auth failed")
            await ha.send(json.dumps(
                {"id": 1, "type": "camera/webrtc/get_client_config",
                 "entity_id": entity_id}))
            while True:  # client config result (skip anything else)
                message = json.loads(await asyncio.wait_for(ha.recv(), 10))
                if message.get("id") == 1:
                    break
            if not message.get("success"):
                await client.send_json(
                    {"type": "error", "code": "no_webrtc",
                     "message": "Kamera unterstützt kein WebRTC"})
                return
            await client.send_json(
                client_config_payload(message.get("result")))

            async def client_to_ha() -> None:
                nonlocal next_id, offer_id
                while True:
                    msg = await client.receive_json()
                    kind = msg.get("type")
                    if kind == "offer" and msg.get("sdp"):
                        offer_id = 2
                        await ha.send(json.dumps(ha_webrtc_offer(
                            entity_id, msg["sdp"], offer_id)))
                    elif kind == "candidate" and msg.get("candidate"):
                        if session_id:
                            next_id += 1
                            await ha.send(json.dumps(ha_webrtc_candidate(
                                entity_id, session_id, msg["candidate"],
                                next_id)))
                        else:  # held until HA names the session
                            pending.append(msg["candidate"])
                    elif kind == "close":
                        return

            async def ha_to_client() -> None:
                nonlocal session_id, next_id
                async for raw in ha:
                    try:
                        message = json.loads(raw)
                    except ValueError:
                        continue
                    if message.get("type") == "result" \
                            and not message.get("success"):
                        await client.send_json(
                            {"type": "error", "code": "offer_failed",
                             "message": "Live-Start abgelehnt"})
                        return
                    event = parse_ha_webrtc_event(message)
                    if not event:
                        continue
                    if event["type"] == "session":
                        session_id = event.get("session_id")
                        for candidate in pending:
                            next_id += 1
                            await ha.send(json.dumps(ha_webrtc_candidate(
                                entity_id, session_id, candidate, next_id)))
                        pending.clear()
                    await client.send_json(event)
                    if event["type"] == "error":
                        return

            tasks = [asyncio.create_task(client_to_ha()),
                     asyncio.create_task(ha_to_client())]
            try:
                done, _ = await asyncio.wait(
                    tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:  # surface real errors, not disconnects
                    if task.exception() and not isinstance(
                            task.exception(),
                            (WebSocketDisconnect, ConnectionError)):
                        raise task.exception()
            finally:
                for task in tasks:
                    task.cancel()
                if offer_id is not None:  # ends HA's camera session
                    try:
                        await ha.send(json.dumps(
                            {"id": 99, "type": "unsubscribe_events",
                             "subscription": offer_id}))
                    except Exception:  # noqa: BLE001, S110 - best effort close
                        pass
    except (WebSocketDisconnect, ConnectionError, TimeoutError):
        pass
    except Exception as exc:  # noqa: BLE001 - honest fallback, no hang
        try:
            await client.send_json({"type": "error", "code": "relay_failed",
                                    "message": f"Live nicht verfügbar: {exc}"})
        except Exception:  # noqa: BLE001, S110
            pass
    finally:
        try:
            await client.close()
        except Exception:  # noqa: BLE001, S110
            pass


# ---------------------------------------------------------------- static
_static_cache: dict[str, tuple[bytes, bytes, str]] = {}
_MEDIA = {".js": "text/javascript", ".css": "text/css",
          ".html": "text/html", ".svg": "image/svg+xml",
          ".png": "image/png", ".ico": "image/x-icon"}


def _serve_static(path: Path, request: Request, immutable: bool) -> Response:
    key = str(path)
    if key not in _static_cache:
        raw = path.read_bytes()
        _static_cache[key] = (raw, gzip.compress(raw, 9),
                              _MEDIA.get(path.suffix,
                                         "application/octet-stream"))
    raw, raw_gz, media = _static_cache[key]
    headers = {"Cache-Control": "public, max-age=31536000, immutable"
               if immutable else "no-cache"}
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(raw_gz, media_type=media,
                        headers=dict(headers, **{"Content-Encoding": "gzip"}))
    return Response(raw, media_type=media, headers=headers)


@app.get("/{full_path:path}")
async def static_files(full_path: str, request: Request):
    static = BASE / "static"
    if full_path.startswith("assets/"):
        target = static / full_path
        if target.is_file() and static in target.resolve().parents:
            return _serve_static(target, request, immutable=True)
        raise HTTPException(404, "Nicht gefunden")
    index = static / "index.html"
    if not index.is_file():
        return JSONResponse({"app": "Casa", "mock": MOCK})
    return _serve_static(index, request, immutable=False)
