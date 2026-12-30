"""Casa - minimal Home Assistant control center.

House mode, presence, alarm, cameras and exceptions at a glance.
The HA setup defines the structure (persons, alarm panel, cameras,
contacts are discovered); Casa keeps no mapping of its own. House
mode is manual truth (HA input_select helper when present, app
state otherwise); presence is only a hint, never an auto switch.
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
from fastapi import FastAPI, HTTPException, Request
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

DEFAULT_SETTINGS = {
    "leave_alarm": True, "leave_lights": True, "leave_heating": True,
    "night_alarm": True, "night_lights": True,
    "arrive_alarm": True, "arrive_lights": True,
    "exc_motion": True, "exc_contacts": True, "exc_waste": True,
}
MODES = ("home", "away", "night")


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
    "mode": "home", "mode_since": None,
    "settings": dict(DEFAULT_SETTINGS),
    "dismissed": {}, "snoozed_until": None,
}
_lock = asyncio.Lock()


def load_state() -> None:
    try:
        saved = json.loads(STATE_FILE.read_text())
    except (OSError, ValueError):
        return
    if saved.get("mode") in MODES:
        app_state["mode"] = saved["mode"]
        app_state["mode_since"] = saved.get("mode_since")
    if isinstance(saved.get("settings"), dict):
        for key in DEFAULT_SETTINGS:
            if isinstance(saved["settings"].get(key), bool):
                app_state["settings"][key] = saved["settings"][key]
    if isinstance(saved.get("dismissed"), dict):
        app_state["dismissed"] = saved["dismissed"]
    app_state["snoozed_until"] = saved.get("snoozed_until")


def save_state() -> None:
    try:
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        STATE_FILE.write_text(json.dumps(app_state))
    except OSError:
        pass


load_state()

# ------------------------------------------------------------------ mock
def _iso(minutes_ago: float) -> str:
    return (datetime.now(UTC) - timedelta(minutes=minutes_ago)).isoformat()


def _mock_raw() -> dict:
    """Deterministic mock in the exact shape the HA template returns.
    Generic names only (public repo). Scenario via MOCK_SCENARIO."""
    scenario = MOCK_SCENARIO
    away = scenario == "away"
    night = scenario == "night"
    exc = scenario == "exceptions"
    return {
        "persons": [
            {"entity_id": "person.anna", "name": "Anna",
             "state": "not_home" if away else "home",
             "since": _iso(420 if away else 95)},
            {"entity_id": "person.ben", "name": "Ben",
             "state": "home" if night else "not_home",
             "since": _iso(300 if night else 240)},
        ],
        "alarm": {"entity_id": "alarm_control_panel.home",
                  "name": "Ring Alarm",
                  "state": ("armed_away" if away else
                            "armed_home" if night else "disarmed"),
                  "code_required": False, "since": _iso(420 if away else 60)},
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
             "last_motion": _iso(mins)}
            for slug, name, mins in [
                ("front_door", "Haustür", 2 if exc else 95),
                ("front", "Vorderseite", 5 if exc else 38),
                ("entry", "Eingang", 370), ("garden", "Garten", 1500),
                ("basement", "Untergeschoss", 1500),
                ("living", "Wohnzimmer", 1500)]][:6],
        "lights_on": 0 if (away or night) else 3,
        "light_ids": [f"light.room_{i}" for i in range(6)],
        "climate_ids": ["climate.living", "climate.bedroom"],
        "temp": 20.0 if (away or night) else 22.0,
        "weather": {"temp": 9.9, "condition": "rainy"},
        "waste": {"label": "Papier", "in_days": 1 if exc else 2},
        "siren": {"entity_id": "switch.siren", "on": False},
        "chirps": {"entity_id": "switch.chirps", "on": True},
        "mode_helper": None,
    }


mock_raw = _mock_raw()
if MOCK and MOCK_SCENARIO in ("away", "night"):
    app_state["mode"] = MOCK_SCENARIO
    app_state["mode_since"] = _iso(420 if MOCK_SCENARIO == "away" else 100)

# ------------------------------------------------------------- HA access
# One template render returns everything Casa shows. It is the single
# source of truth; the websocket below is only a change trigger.
TEMPLATE = """
{% set ns = namespace(persons=[], contacts=[], cameras=[], lights=[],
                      climates=[], temps=[], alarm=none, weather=none,
                      waste=none, siren=none, chirps=none, helper=none,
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
      'code_required': s.attributes.get('code_arm_required', false)} %}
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
  {% endif %}
{% endfor %}
{% for s in states.camera %}
  {% set ns.cameras = ns.cameras + [{'entity_id': s.entity_id,
    'name': s.name, 'available': s.state != 'unavailable',
    'last_motion': s.last_changed.isoformat()}] %}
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
{% for s in states.weather %}
  {% if ns.weather is none %}
    {% set ns.weather = {'temp': s.attributes.get('temperature'),
                         'condition': s.state} %}
  {% endif %}
{% endfor %}
{% for s in states.input_select %}
  {% if 'modus' in s.entity_id or 'mode' in s.entity_id
        or 'casa' in s.entity_id %}
    {% set ns.helper = {'entity_id': s.entity_id, 'state': s.state,
      'options': s.attributes.get('options', [])} %}
  {% endif %}
{% endfor %}
{{ {'persons': ns.persons, 'alarm': ns.alarm, 'contacts': ns.contacts,
    'keypad_motion': ns.keypad, 'cameras': ns.cameras,
    'lights_on': states.light | selectattr('state', 'eq', 'on')
      | list | count,
    'light_ids': ns.lights, 'climate_ids': ns.climates,
    'temp': (ns.temps | sum / ns.temps | count) if ns.temps else none,
    'weather': ns.weather, 'waste': ns.waste, 'siren': ns.siren,
    'chirps': ns.chirps, 'mode_helper': ns.helper} | tojson }}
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


def _mock_service(domain: str, service: str, data: dict) -> None:
    ids = data.get("entity_id", [])
    if domain == "alarm_control_panel" and mock_raw["alarm"]:
        if service != "alarm_disarm" and any(
                c["open"] for c in mock_raw["contacts"]):
            return  # Ring-like rejection: open contact, state returns
        mock_raw["alarm"]["state"] = {
            "alarm_arm_away": "armed_away", "alarm_arm_home": "armed_home",
            "alarm_disarm": "disarmed"}.get(service, mock_raw["alarm"]["state"])
        mock_raw["alarm"]["since"] = _iso(0)
    elif domain == "light":
        mock_raw["lights_on"] = len(ids) if service == "turn_on" else 0
    elif domain == "switch":
        for key in ("siren", "chirps"):
            if mock_raw[key] and mock_raw[key]["entity_id"] in ids:
                mock_raw[key]["on"] = service == "turn_on"
    elif domain == "input_select" and mock_raw["mode_helper"]:
        mock_raw["mode_helper"]["state"] = data.get("option")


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


def derive(raw: dict) -> dict:
    """Raw HA shape -> public state. Pure, unit-tested."""
    settings = app_state["settings"]
    mode = app_state["mode"]
    helper = raw.get("mode_helper")
    if helper:
        mapping = {"Zuhause": "home", "Abwesend": "away", "Nacht": "night",
                    "home": "home", "away": "away", "night": "night"}
        mode = mapping.get(helper.get("state"), mode)
    persons = []
    for person in raw.get("persons", []):
        home = person["state"] == "home"
        age = _age_s(person.get("since"))
        # Grace: recently-away still counts home (sleeping phone).
        if not home and age is not None and age < PRESENCE_GRACE_S:
            home = True
        persons.append({"id": person["entity_id"], "name": person["name"],
                        "home": home, "since": person.get("since")})
    exceptions = []
    snoozed = (_age_s(app_state.get("snoozed_until")) or 1) < 0
    if settings["exc_motion"] and not snoozed:
        for cam in raw.get("cameras", []):
            age = _age_s(cam.get("last_motion"))
            if age is not None and 0 <= age < MOTION_EXCEPTION_S:
                exc_id = f"motion:{cam['entity_id']}:{cam['last_motion']}"
                if exc_id not in app_state["dismissed"]:
                    exceptions.append({
                        "id": exc_id, "kind": "motion",
                        "title": f"Bewegung · {cam['name']}",
                        "sub": "Ring", "at": cam["last_motion"],
                        "camera_id": cam["entity_id"]})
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
                    "at": contact["since"]})
    waste = raw.get("waste")
    if settings["exc_waste"] and waste and waste.get("in_days") == 1:
        exceptions.append({"id": "waste", "kind": "waste",
                           "title": f"{waste['label']} morgen",
                           "sub": "Abholung", "at": None})
    suggestion = None
    if mode == "away" and any(p["home"] for p in persons):
        suggestion = "arrive"
    return {
        "mode": mode, "mode_since": app_state["mode_since"],
        "persons": persons, "alarm": raw.get("alarm"),
        "contacts": raw.get("contacts", []),
        "keypad_motion": raw.get("keypad_motion", False),
        "cameras": raw.get("cameras", []),
        "lights_on": raw.get("lights_on", 0),
        "lights_total": len(raw.get("light_ids", [])),
        "temp": raw.get("temp"), "weather": raw.get("weather"),
        "waste": waste, "siren": raw.get("siren"),
        "chirps": raw.get("chirps"), "settings": settings,
        "exceptions": exceptions, "suggestion": suggestion,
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
                    "input_select", "switch", "event"}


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


class SettingsIn(BaseModel):
    settings: dict[str, bool]


class ExceptionIn(BaseModel):
    id: str
    snooze: bool = False


class SwitchIn(BaseModel):
    which: str  # siren | chirps
    on: bool


def _mode_plan(action: str, raw: dict, code: str | None) -> list[dict]:
    """Explicit target states per mode action, honouring settings."""
    s = app_state["settings"]
    plan: list[dict] = []
    alarm = raw.get("alarm")
    alarm_data = {"code": code} if code else {}

    def alarm_call(service: str) -> None:
        if alarm:
            plan.append({"domain": "alarm_control_panel",
                         "service": service,
                         "entity_id": alarm["entity_id"],
                         "data": alarm_data})

    def lights_off() -> None:
        plan.extend({"domain": "light", "service": "turn_off",
                     "entity_id": eid, "data": {}}
                    for eid in raw.get("light_ids", []))

    if action == "leave":
        if s["leave_alarm"]:
            alarm_call("alarm_arm_away")
        if s["leave_lights"]:
            lights_off()
        if s["leave_heating"]:
            plan += [{"domain": "climate", "service": "set_temperature",
                      "entity_id": eid, "data": {"temperature": AWAY_TEMP}}
                     for eid in raw.get("climate_ids", [])]
    elif action == "night":
        if s["night_alarm"]:
            alarm_call("alarm_arm_home")
        if s["night_lights"]:
            lights_off()
    elif action in ("arrive", "wake"):
        if s["arrive_alarm"]:
            alarm_call("alarm_disarm")
        if action == "arrive" and s["arrive_lights"]:
            plan += [{"domain": "light", "service": "turn_on",
                      "entity_id": eid, "data": {"brightness_pct": 40}}
                     for eid in raw.get("light_ids", [])[:2]]
    elif action == "all_off":
        lights_off()
    elif action == "all_on":
        plan += [{"domain": "light", "service": "turn_on",
                  "entity_id": eid, "data": {}}
                 for eid in raw.get("light_ids", [])]
    helper = raw.get("mode_helper")
    target = {"leave": "Abwesend", "night": "Nacht",
              "arrive": "Zuhause", "wake": "Zuhause"}.get(action)
    if helper and target:
        option = target if target in helper.get("options", []) else None
        if option:
            plan.append({"domain": "input_select",
                         "service": "select_option",
                         "entity_id": helper["entity_id"],
                         "data": {"option": option}})
    return plan


@app.post("/api/action")
async def post_action(body: ActionIn):
    targets = {"leave": "away", "night": "night",
               "arrive": "home", "wake": "home"}
    if body.action not in (*targets, "all_off", "all_on"):
        raise HTTPException(400, "Unbekannte Aktion")
    await store.refresh()
    failures = await run_plan(_mode_plan(body.action, store.raw, body.code))
    async with _lock:
        if body.action in targets:
            app_state["mode"] = targets[body.action]
            app_state["mode_since"] = _iso(0)
            save_state()
    await store.refresh(force=True)
    return {"ok": not failures, "failures": failures,
            "state": dict(store.state, live=store.live)}


def alarm_reject_reason(raw: dict, requested: str) -> str | None:
    """Why the panel did not take the requested state, if it didn't."""
    alarm = raw.get("alarm") or {}
    current = alarm.get("state")
    if not current or current == requested \
            or current in ("arming", "pending"):
        return None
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
    failures = await run_plan([{"domain": "alarm_control_panel",
                                "service": service,
                                "entity_id": alarm["entity_id"],
                                "data": data}])
    await store.refresh(force=True)
    if not failures:
        reason = alarm_reject_reason(store.raw, body.mode)
        if reason:
            failures = [reason]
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
