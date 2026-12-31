import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { actionSub, agoLabel, alarmDelayLeft, alarmLabel, alarmProgress,
         alarmIntent, alarmRejectToast, alarmTarget, checklist, countdownLabel,
         reconcileAlarmIntent,
         contactKind, appPanels, exceptionSummary, headline, hintExceptions,
         isStale, lightsAction, MAX_APP_LINKS, needsExceptions, livePill,
         motionLabel, personsHome, primaryAction, selectedAppLinks, unselectedAppPanels,
         updatesCount, openContacts, openLabel, wasteSlot,
         navBack, navCurrent, navPush, pollInterval, subline, timeLabel,
         } from "./logic.js";

const I = {
  home: <><path d="M3 11 12 3l9 8" /><path d="M5 10v10h14V10" /></>,
  leave: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5M21 12H9" /></>,
  shield: <><path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6Z" /><path d="m9 12 2 2 4-4" /></>,
  bulb: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-4 10c.7.6 1 1.3 1 2h6c0-.7.3-1.4 1-2a6 6 0 0 0-4-10Z" /></>,
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" />,
  bell: <><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M10 21a2 2 0 0 0 4 0" /></>,
  win: <><rect x="4" y="3" width="16" height="18" rx="1" /><path d="M12 3v18M4 12h16" /></>,
  bin: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  check: <path d="m4 12 5 5L20 6" />,
  cam: <><rect x="3" y="7" width="13" height="10" rx="2" /><path d="m16 11 5-3v8l-5-3" /></>,
  back: <path d="m15 5-7 7 7 7" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  door: <><path d="M5 21V4a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v17" /><path d="M3 21h18" /></>,
  siren: <><path d="M6 16v-4a6 6 0 0 1 12 0v4" /><path d="M4 16h16v3H4z" /></>,
  thermo: <path d="M10 4a2 2 0 0 1 4 0v9.3a4.5 4.5 0 1 1-4 0Z" />,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 5-5.5 8-5.5s6.5 1.5 8 5.5" /></>,
  app: <><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" /></>,
  music: <><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>,
  gear: <><path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.1.1a2 2 0 0 1-2 .2l-.2-.1a2 2 0 0 0-2.8 1.4l-.1.4a2 2 0 0 0 .7 2.3l.1.1a2 2 0 0 1 .7 1.9v.2a2 2 0 0 1-.7 1.9l-.1.1a2 2 0 0 0-.7 2.3l.1.4a2 2 0 0 0 2.8 1.4l.2-.1a2 2 0 0 1 2 .2l.1.1a2 2 0 0 1 1 1.7V20a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.1-.1a2 2 0 0 1 2-.2l.2.1a2 2 0 0 0 2.8-1.4l.1-.4a2 2 0 0 0-.7-2.3l-.1-.1a2 2 0 0 1-.7-1.9v-.2a2 2 0 0 1 .7-1.9l.1-.1a2 2 0 0 0 .7-2.3l-.1-.4a2 2 0 0 0-2.8-1.4l-.2.1a2 2 0 0 1-2-.2l-.1-.1a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2Z" /><circle cx="12" cy="12" r="3" /></>,
};
const Icon = ({ n }) => <svg viewBox="0 0 24 24">{I[n]}</svg>;
const api = (path) => `${location.pathname.replace(/\/?$/, "/")}${path}`;

function useCasaState() {
  const [state, setState] = useState(() => {
    try {
      const raw = sessionStorage.getItem("casa-state");
      if (raw) {
        const { at, state: saved } = JSON.parse(raw);
        if (Date.now() - at <600000) return saved;
      }
    } catch { /* instant start is best-effort */ }
    return null;
  });
  const [live, setLive] = useState(false);
  const [lastSeen, setLastSeen] = useState(() => {
    try {
      const raw = sessionStorage.getItem("casa-state");
      if (raw) return JSON.parse(raw).at || null;
    } catch { /* ignore */ }
    return null;
  });
  const lastAction = useRef(0);
  const pending = useRef(null);
  const intent = useRef(null);
  const intentTimer = useRef(null);
  const onIntentTimeout = useRef(null);
  const rawState = useRef(null);

  const apply = useCallback((next, force = false) => {
    // Optimistic guard: never paint over a tap younger than 600 ms.
    if (!force && Date.now() - lastAction.current <600) {
      pending.current = next;
      setTimeout(() => {
        if (pending.current) apply(pending.current, true);
      }, 650);
      return;
    }
    pending.current = null;
    rawState.current = next;
    // Alarm intent reconciliation: a stale alarm state inside
    // the confirmation window never bounces the segment back.
    const rec = reconcileAlarmIntent(next, intent.current);
    intent.current = rec.intent;
    if (!rec.intent) clearTimeout(intentTimer.current);
    if (rec.timedOut || rec.failed)
      onIntentTimeout.current?.(next);
    next = rec.state;
    setState(next);
    setLastSeen(Date.now());
    try {
      sessionStorage.setItem("casa-state",
        JSON.stringify({ at: Date.now(), state: next }));
    } catch { /* ignore */ }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(api("api/state"));
      if (res.ok) apply(await res.json());
    } catch { /* keep last state */ }
  }, [apply]);

  useEffect(() => {
    refresh();
    const source = new EventSource(api("api/events"));
    source.addEventListener("state", (e) => {
      setLive(true);
      try { apply(JSON.parse(e.data)); } catch { /* ignore */ }
    });
    source.addEventListener("health", (e) => {
      try { setLive(!!JSON.parse(e.data).live); } catch { /* ignore */ }
    });
    source.onerror = () => setLive(false);
    const onVis = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    window.addEventListener("online", onVis);
    return () => {
      source.close();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      window.removeEventListener("online", onVis);
    };
  }, [apply, refresh]);

  useEffect(() => {
    // Polling fallback only: 5 s unhealthy, 60 s safety when live.
    const id = setInterval(() => { if (!document.hidden) refresh(); },
                           pollInterval(live));
    return () => clearInterval(id);
  }, [live, refresh]);

  const post = useCallback(async (path, body, optimistic, intentTarget) => {
    // Tap throttle: duplicate taps within 200 ms (~5/s) coalesce.
    if (Date.now() - lastAction.current <200) return { ok: true };
    lastAction.current = Date.now();
    if (intentTarget) {
      // Latest intent wins; deadline rolls back + toasts once.
      intent.current = alarmIntent(intentTarget);
      clearTimeout(intentTimer.current);
      intentTimer.current = setTimeout(() => {
        if (!intent.current || !rawState.current) return;
        const target = intent.current.target;
        intent.current = null;
        apply(rawState.current, true);
        onIntentTimeout.current?.(rawState.current, target);
      }, intent.current.deadline - Date.now());
    }
    if (optimistic) setState((s) => (s ? optimistic(s) : s));
    const started = Date.now();
    try {
      const res = await fetch(api(path), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (intentTarget && data.failures?.length) {
        intent.current = null;
        clearTimeout(intentTimer.current);
      }
      if (data.state) apply(data.state, true);
      // Reconcile behind the optimistic paint.
      setTimeout(refresh, Math.max(0, 900 - (Date.now() - started)));
      return data;
    } catch {
      setTimeout(refresh, 900);
      return { ok: false, failures: ["Nicht erreichbar"] };
    }
  }, [apply, refresh]);

  const [, setTick] = useState(0);
  const transitioning = ["arming", "pending", "disarming"]
    .includes(state?.alarm?.state);
  useEffect(() => {
    // 1 s tick only while an exit/entry delay counts down in the
    // button; otherwise the calm 15 s label refresh.
    const id = setInterval(() => setTick((t) => t + 1),
                           transitioning ? 1000 : 15000);
    return () => clearInterval(id);
  }, [transitioning]);
  return { state, live, lastSeen, stale: isStale(live, lastSeen),
           refresh, post, onIntentTimeout };
}

const Row = ({ icon, title, sub, right, cls = "", onClick }) => {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className={`row ${cls}`} onClick={onClick}>
      <div className="ic"><Icon n={icon} /></div>
      <div><b>{title}</b><small>{sub}</small></div>
      {right}
    </Tag>
  );
};
const Toggle = ({ on }) => <div className={`toggle ${on ? "on" : ""}`} />;
const State = ({ children, cls = "" }) =>
  <div className={`state ${cls}`}>{children}</div>;
const NavBack = ({ title, back }) => (
  <div className="nav">
    <button className="circle" onClick={back} aria-label="Zurück">
      <Icon n="back" /></button>
    <div className="title">{title}</div>
  </div>
);
const NavX = ({ title, home }) => (
  <div className="nav"><div className="title">{title}</div><div className="sp" />
    <button className="circle" onClick={home} aria-label="Schließen">
      <Icon n="x" /></button>
  </div>
);
const Persons = ({ persons }) => (
  <div className="presence">
    {(persons || []).map((p) => (
      <div key={p.id} className={`person ${p.home ? "" : "away"}`}>
        <div className="avatar">{p.name[0]}</div>{p.name}<div className="dot" />
      </div>
    ))}
  </div>
);

const camName=(n="")=>n.replace(/\s*Live-Ansicht$/,"").replace(/^Kamera\s+/,"");
const snapshotUrl = (cam) => api(
  `api/camera/${cam.entity_id}/snapshot?v=${encodeURIComponent(cam.last_motion || "")}`);
// Honest placeholder until the image paints, then fade in. The
// version query (last motion) lets browser + backend cache safely:
// a new motion busts the cache, repeats are instant.
function Snapshot({ cam }) {
  const [loaded, setLoaded] = useState(false);
  if (!cam?.entity_id) return null;
  return (<>
    {!loaded && <span className="snap-loading">Snapshot wird geladen</span>}
    <img src={snapshotUrl(cam)} alt="" loading="eager" decoding="async"
      className={loaded ? "on" : ""} onLoad={() => setLoaded(true)} />
  </>);
}
// Warm the browser cache while the overview is idle, so opening
// Kameras paints from cache instead of six Ring round-trips.
function useSnapshotPreload(cameras) {
  const key = (cameras || []).map((c) => c.entity_id + c.last_motion).join();
  useEffect(() => {
    const run = () => (cameras || []).forEach((cam) => {
      const img = new Image(); img.src = snapshotUrl(cam);
    });
    const id = window.requestIdleCallback
      ? requestIdleCallback(run, { timeout: 2000 }) : setTimeout(run, 600);
    return () => (window.cancelIdleCallback
      ? cancelIdleCallback(id) : clearTimeout(id));
  }, [key]); // eslint-disable-line
}

// Live view: native HA/Ring WebRTC, signaling relayed by the Casa
// backend (supervisor token stays there), media peer-to-peer.
// On demand only — the session closes when this screen unmounts or
// hides. Snapshot stays as poster; failure falls back honestly to
// snapshot + "In Ring öffnen", never an endless spinner.
function LiveView({ cam, mock, attempt, onStatus }) {
  const [status, setStatusState] = useState("connecting");
  const setStatus=(v)=>{setStatusState(v); onStatus?.(v);};
  const videoRef = useRef(null);

  useEffect(() => {
    setStatus("connecting");
    if (mock) { // deterministic states for screenshots (?live=…)
      const forced = new URLSearchParams(location.search).get("live");
      if (forced === "failed" || forced === "connecting") {
        setStatus(forced);
        return undefined;
      }
      const id = setTimeout(() => setStatus("live"), 700);
      return () => clearTimeout(id);
    }
    let pc = null;
    let ws = null;
    let closed = false;
    const remoteQueue = [];
    const fail = () => { if (!closed) setStatus("failed"); };
    const timeout = setTimeout(fail, 20000); // no first frame = fallback
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${location.host}`
      + api(`api/camera/${cam.entity_id}/live`));
    ws.onmessage = async (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      try {
        if (msg.type === "config") {
          pc = new RTCPeerConnection(msg.configuration || {});
          pc.addTransceiver("audio", { direction: "recvonly" });
          pc.addTransceiver("video", { direction: "recvonly" });
          if (msg.dataChannel) pc.createDataChannel(msg.dataChannel);
          pc.ontrack = (e) => {
            if (videoRef.current && e.streams[0])
              videoRef.current.srcObject = e.streams[0];
          };
          pc.onicecandidate = (e) => {
            if (e.candidate && ws.readyState === WebSocket.OPEN)
              ws.send(JSON.stringify(
                { type: "candidate", candidate: e.candidate.toJSON() }));
          };
          pc.onconnectionstatechange = () => {
            if (pc && ["failed", "closed"].includes(pc.connectionState))
              fail();
          };
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(JSON.stringify({ type: "offer", sdp: offer.sdp }));
        } else if (msg.type === "answer" && pc) {
          await pc.setRemoteDescription({ type: "answer", sdp: msg.answer });
          for (const candidate of remoteQueue.splice(0))
            await pc.addIceCandidate(candidate).catch(() => {});
        } else if (msg.type === "candidate" && pc) {
          const candidate = { sdpMid: "0", ...msg.candidate };
          if (pc.remoteDescription)
            await pc.addIceCandidate(candidate).catch(() => {});
          else remoteQueue.push(candidate);
        } else if (msg.type === "error") {
          fail();
        }
      } catch { fail(); }
    };
    ws.onerror = fail;
    ws.onclose = () => { if (!closed) fail(); };
    const onVis = () => { if (document.hidden) cleanup(); };
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onVis);
      try { ws?.send(JSON.stringify({ type: "close" })); } catch { /* gone */ }
      try { ws?.close(); } catch { /* gone */ }
      try { pc?.close(); } catch { /* gone */ }
    };
    document.addEventListener("visibilitychange", onVis);
    return cleanup;
  }, [cam.entity_id, mock, attempt]); // eslint-disable-line

  return (<>
    <div className={`live ${status}`}><i />{livePill(status)}</div>
    {mock && status === "live" && <div className="live-sim" />}
    {!mock && (
      <video ref={videoRef} autoPlay muted playsInline
        className={status === "live" ? "on" : ""}
        onPlaying={() => setStatus("live")} />
    )}
    {status === "connecting" && (
      <span className="snap-loading">Live wird verbunden …</span>)}
    {status === "failed" && (
      <span className="snap-loading">Live nicht verfügbar — Snapshot</span>)}
  </>);
}

// Generic app-link slot: existing HA app panels come from HA's
// panel registry in the parent frame (same origin through
// Ingress, also nested in the dashboard wrapper). Selection
// and description live in Casa settings (backend state); the
// app name is the panel title and stays fixed;
// nothing app-specific is hardcoded, no extra Supervisor
// permission. Panel gone = row gone, honestly.
const MOCK_PANELS = {
  mock_light: { url_path: "mock_light", title: "Licht App",
    component_name: "app", icon: "mdi:lightbulb-outline",
    config: { addon: "mock_light" } },
  mock_heat: { url_path: "mock_heat", title: "Heizung App",
    component_name: "app", icon: "mdi:home-thermometer-outline",
    config: { addon: "mock_heat" } },
  mock_music: { url_path: "mock_music", title: "Musik App",
    component_name: "app", icon: "mdi:speaker",
    config: { addon: "mock_music" } },
};

function discoverPanels() {
  let win = window;
  for (let depth = 0; depth < 5; depth += 1) {
    try {
      const panels = win.document
        .querySelector("home-assistant")?.hass?.panels;
      if (panels) return { win, panels };
    } catch { return null; }
    if (win.parent === win) break;
    win = win.parent;
  }
  return null;
}

function usePanels(mock) {
  const [panels, setPanels] = useState(mock ? MOCK_PANELS : {});
  useEffect(() => {
    if (!mock) setPanels(discoverPanels()?.panels || {});
  }, [mock]);
  return panels;
}

function openPath(path, mock, showToast) {
  if (mock) { showToast("Nur in Home Assistant verfügbar"); return; }
  const found = discoverPanels();
  if (!found) { showToast("Nur in Home Assistant verfügbar"); return; }
  const { win } = found;
  try {
    win.history.pushState({ from: win.location.pathname }, "",
                          `/${path}`);
    const event = new win.Event("location-changed",
      { bubbles: true, composed: true });
    event.detail = {};
    win.dispatchEvent(event);
  } catch {
    win.location.assign(`/${path}`);
  }
}

function openPanel(link, mock, showToast) {
  if (!mock) {
    const found = discoverPanels();
    const exists = appPanels(found?.panels)
      .some((p) => p.path === link.path);
    if (found && !exists) {
      showToast(`${link.title} nicht gefunden`); return;
    }
  }
  openPath(link.path, mock, showToast);
}

function Overview({ state, go, act, toast, showToast, stale, lastSeen,
                    refresh, post }) {
  const panels = usePanels(state.mock);
  const appLinks = state.settings.app_links
    ? selectedAppLinks(panels, state.app_links) : [];
  const [sheet, setSheet] = useState(false);
  const [, setMinute] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setMinute((m) => m + 1), 30000);
    return () => clearInterval(id);
  }, []);
  // Mock screenshots pin the clock (?hour=0.8); live uses now.
  const mockHour = state.mock
    ? Number(new URLSearchParams(location.search).get("hour")) : NaN;
  const clock = Number.isFinite(mockHour) && mockHour >= 0
    ? new Date(2026, 11, 30, Math.floor(mockHour),
               Math.round((mockHour % 1) * 60)) : new Date();
  const primary = primaryAction(state, clock);
  useSnapshotPreload(state.cameras);
  const [h1, h2] = headline(state);
  const open = openContacts(state);
  const lights = lightsAction(state);
  const lightsBtn = ["bulb", lights.title, lights.sub, "",
    () => act(lights.action)];
  const actions = state.mode === "away" ? [
    ["home", "Ankommen", actionSub(state, "arrive"), "primary", () => act("arrive")],
    ["shield", "Alarm", alarmLabel(state.alarm),
      state.alarm?.state?.startsWith("armed") ? "active"
        : ["arming", "pending"].includes(state.alarm?.state)
          ? "arming" : "", () => go("alarm")],
    ["moon", "Nacht", actionSub(state, "night"), "", () => act("night")],
    lightsBtn,
  ] : state.mode === "night" ? [
    ["home", "Aufstehen", actionSub(state, "wake"), "primary", () => act("wake")],
    ["shield", "Alarm", alarmLabel(state.alarm),
      state.alarm?.state?.startsWith("armed") ? "active"
        : ["arming", "pending"].includes(state.alarm?.state)
          ? "arming" : "", () => go("alarm")],
    lightsBtn,
    ["leave", "Verlassen", "Alarm scharf, alles aus", "", () => go("leave")],
  ] : [
    ["leave", "Verlassen", open.length
        ? `Erst ${open.map((c) => c.name).join(", ")} schließen`
        : actionSub(state, "leave"),
      "primary", () => go("leave")],
    ["shield", "Alarm", alarmLabel(state.alarm),
      ["arming", "pending"].includes(state.alarm?.state) ? "arming" : "",
      () => go("alarm")],
    lightsBtn,
    ["moon", "Nacht", actionSub(state, "night"), "", () => act("night")],
  ];
  const excIcon = (e) => e.kind === "contact"
    ? (e.contact_kind === "door" ? "door" : "win")
    : { motion: "bell", waste: "bin" }[e.kind] || "bell";
  return (
    <>
      <header>
        <div className="head-actions">
          {updatesCount(state) > 0 && (
            <button className="gear upd"
              onClick={() => openPath("config/updates", state.mock, showToast)}
              aria-label={`${updatesCount(state)} Updates verfügbar`}>
              <Icon n="download" />
              <span className="upd-badge">{updatesCount(state)}</span></button>
          )}
          {state.cameras.length > 0 && (
            <button className="gear" onClick={() => go("cameras")}
              aria-label={`Kameras, ${state.cameras.length} Kameras`}>
              <Icon n="cam" /></button>
          )}
          <button className="gear" onClick={() => go("settings")} aria-label="Einstellungen">
            <Icon n="gear" /></button>
        </div></header>
      <div className="status">
        <h1>{h1}<br /><span className="dim">{h2}</span></h1>
        {stale
          ? <button className="stale-line" onClick={refresh}>
              Stand unbekannt{lastSeen
                ? ` · zuletzt ${timeLabel(new Date(lastSeen).toISOString())}`
                : ""} · Erneut verbinden</button>
          : subline(state) && <div className="sub">{subline(state)}</div>}
        <Persons persons={state.persons} />
        {state.suggestion === "arrive" && (
          <button className="suggest" onClick={() => act("arrive")}>
            <div><b>Ankommen?</b><span>Jemand ist zu Hause, Modus ist Abwesend</span></div>
          </button>
        )}
      </div>
      <div className="actions">
        {actions.map(([icon, title, sub, cls, onClick]) => {
          const key = { Verlassen: "leave", Ankommen: "arrive",
            Aufstehen: "wake", Alarm: "alarm", Nacht: "night" }[title]
            || "lights";
          const finalCls = key === primary
            ? `${cls.replace("primary", "").trim()} primary`.trim()
            : cls.replace("primary", "").trim();
          return (
          <button key={title} className={`action ${finalCls}`} onClick={onClick}
            disabled={stale && title !== "Alarm"}>
            <div className="ic"><Icon n={icon} /></div>
            <div><b>{title}</b><span>{sub}</span></div>
          </button>
          );
        })}
      </div>
      {(() => {
        // Fit A (0.2.6): no captions on Home, exception/hint and
        // waste share one grouped list, app links are pills below.
        const summary = exceptionSummary(state);
        const waste = wasteSlot(state);
        if (!summary && !open.length && !waste) return null;
        const worst = summary?.worst;
        const title = worst ? worst.title : openLabel(state);
        const sub = summary
          ? `${summary.severity === "needs" ? "Braucht dich" : "Hinweis"}${summary.count > 1 ? ` · ${summary.count} Einträge` : ""}${worst.at ? ` · ${agoLabel(worst.at)}` : ""}`
          : "Bitte schließen";
        return (<>
          <div className="rows info-group">
            {(summary || open.length > 0) && (
              <Row icon={worst ? excIcon(worst) : "door"} title={title} sub={sub}
                cls={summary?.severity === "needs" || open.length ? "warn" : ""}
                right={worst?.kind === "motion" && summary.count === 1
                  ? <span className="done-btn" role="button" tabIndex={0}
                      aria-label="Erledigt"
                      onClick={(e) => { e.stopPropagation();
                        post("api/exception", { id: worst.id, snooze: false },
                          (st) => ({ ...st, exceptions: st.exceptions
                            .filter((x) => x.id !== worst.id) })); }}>
                      <Icon n="check" /></span>
                  : <div className="chev">›</div>}
                onClick={() => summary
                  ? (summary.count > 1 ? setSheet(true)
                     : go("exception", worst))
                  : go("leave")} />
            )}
            {waste && (
              <Row icon="bin" title={waste.title} sub={waste.sub}
                cls={waste.urgent ? "warn" : ""} />
            )}
          </div>
          {sheet && summary && (
            <div className="sheet-backdrop" onClick={() => setSheet(false)}>
              <div className="sheet" onClick={(e) => e.stopPropagation()}>
                <div className="sheet-head"><b>Ausnahmen</b>
                  <button className="circle" aria-label="Schließen"
                    onClick={() => setSheet(false)}><Icon n="x" /></button></div>
                {[["Braucht dich", needsExceptions(state)],
                  ["Hinweise", hintExceptions(state)]].map(([label, items]) =>
                  items.length > 0 && (<div key={label}>
                    <h2>{label}</h2>
                    <div className="rows">
                      {items.map((e) => (
                        <Row key={e.id} icon={excIcon(e)} title={e.title}
                          cls={e.severity === "needs" ? "warn" : ""}
                          sub={`${e.sub}${e.at ? ` · ${agoLabel(e.at)}` : ""}`}
                          right={<div className="chev">›</div>}
                          onClick={() => { setSheet(false);
                            go("exception", e); }} />
                      ))}
                    </div>
                  </div>))}
              </div>
            </div>
          )}
        </>);
      })()}
      {appLinks.length > 0 && (
        <nav className={`more-links${appLinks.length === 1 ? " single" : ""}`}
          aria-label="Mehr steuern">
          {appLinks.map((link) => (
            <button key={link.path} className="more-row"
              onClick={() => openPanel(link, state.mock, showToast)}>
              <span className="ic"><Icon n={link.icon} /></span>
              <span><b>{link.title}</b>
                <span className="more-sub">{link.sub}</span></span>
              <span className="chev">›</span>
            </button>
          ))}
        </nav>
      )}
      {toast}
    </>
  );
}

function Alarm({ state, back, post, toast, showToast }) {
  const alarm = state.alarm;
  // Local tap target: the loading button paints in the same frame,
  // before HA confirms `arming`. Zuhause/Inaktiv are immediate;
  // Abwesend runs the Ring exit delay as button progress.
  const [tapTarget, setTapTarget] = useState(null);
  const transitioning = ["arming", "pending", "disarming"]
    .includes(alarm?.state);
  const target = transitioning
    ? alarmTarget(alarm, tapTarget)
      || (alarm?.state === "disarming" ? "disarmed" : null)
    : tapTarget;
  useEffect(() => {
    if (!transitioning && alarm?.state === tapTarget) setTapTarget(null);
  }, [alarm?.state, tapTarget, transitioning]);
  const left = alarmDelayLeft(alarm);
  const progress = alarmProgress(alarm);
  const setAlarm = async (mode) => {
    if (!alarm || alarm.state === mode) return;
    if (transitioning && mode !== "disarmed") return;
    setTapTarget(mode);
    // Intent paints as transition, never as confirmed final
    // state: the target button pulses until Ring confirms,
    // stale states cannot bounce the segment back (0.2.10).
    const optimistic = (s) => ({ ...s, alarm: { ...s.alarm,
      state: mode === "disarmed" ? "disarming" : "arming",
      target: mode, delay: null, delay_until: null,
      since: new Date().toISOString() } });
    const data = await post("api/alarm", { mode }, optimistic, mode);
    const msg = alarmRejectToast(data.state || state, mode,
                                 data.failures || []);
    if (msg) { setTapTarget(null); showToast(msg); }
  };
  const big = alarm?.state === "arming" ? "Wird scharf"
    : alarm?.state === "pending" ? "Eingangszeit"
    : alarm?.state === "disarming" ? "Wird deaktiviert"
    : alarmLabel(alarm).split(" · ")[0];
  const bigDim = alarm?.state?.startsWith("armed")
      ? (alarm.state === "armed_home" ? "Zuhause" : "Abwesend")
    : alarm?.state === "arming" && target
      ? (target === "armed_home" ? "Zuhause" : "Abwesend")
    : "";
  const sub = !alarm ? "Kein Alarm gefunden"
    : alarm.state === "arming"
      ? target === "armed_away"
        ? left != null
          ? `Austrittszeit · noch ${countdownLabel(left)} · Haus jetzt verlassen`
          : "Austrittszeit läuft · Haus jetzt verlassen"
        : "Anlage bestätigt den Status"
    : alarm.state === "pending"
      ? left != null
        ? `Noch ${countdownLabel(left)} · Alarm jetzt deaktivieren`
        : "Alarm jetzt deaktivieren"
    : `${alarm.name}${alarm.since
        ? ` · seit ${timeLabel(alarm.since)}` : ""}`;
  return (
    <>
      <NavBack title="Alarm" back={back} />
      <div className="big">{big}
        {bigDim && <span className="dim"> · {bigDim}</span>}
      </div>
      <div className="sub">{sub}</div>
      {alarm && (
        <div className="seg" role="group" aria-label="Alarmstatus">
          {[["disarmed", "Inaktiv"], ["armed_home", "Zuhause"],
            ["armed_away", "Abwesend"]].map(([mode, label]) => {
            const loading = (transitioning && target === mode)
              || (alarm.state === "pending" && mode === "disarmed");
            const determinate = loading && progress != null;
            return (
            <button key={mode} onClick={() => setAlarm(mode)}
              disabled={transitioning && mode !== "disarmed"}
              className={`${alarm.state === mode ? "on" : ""}${
                loading ? " loading" : ""}${
                (alarm.state === "triggered" || alarm.state === "pending")
                  && mode === "disarmed" ? " danger" : ""}`}
              aria-busy={loading || undefined}
              aria-pressed={alarm.state === mode}
              aria-label={loading
                ? `${label}, ${alarm.state === "pending"
                    ? "Eingangszeit läuft"
                    : alarm.state === "disarming"
                      ? "wird deaktiviert" : "wird scharf"}${
                    left != null ? `, noch ${left} Sekunden` : ""}`
                : label}>
              {determinate && (
                <span className="seg-progress"
                  style={{ width: `${Math.round(progress * 100)}%` }} />)}
              <span className="seg-label">
                {label}
                {loading && left != null && (
                  <small>{countdownLabel(left)}</small>)}
              </span>
            </button>);
          })}
        </div>
      )}
      <h2>Sensoren</h2>
      <div className="rows compact">
        {state.contacts.map((c) => (
          <Row key={c.entity_id} icon={c.kind === "door" ? "door" : "win"}
            title={c.name} sub={`${contactKind(c)}kontakt`}
            right={<State cls={c.open ? "warn" : "ok"}>
              {c.open ? "Offen" : "Geschlossen"}</State>} />
        ))}
        <Row icon="person" title="Bewegung Eingang" sub="Keypad"
          right={<State>{state.keypad_motion ? "Bewegung" : "Ruhig"}</State>} />
      </div>
      {(state.siren || state.chirps) && (<>
        <h2>Signal</h2>
        <div className="rows compact">
          {state.siren && (
            <Row icon="siren" title="Sirene" sub="Alle Geräte"
              right={<Toggle on={state.siren.on} />}
              onClick={() => post("api/switch",
                { which: "siren", on: !state.siren.on },
                (s) => ({ ...s, siren: { ...s.siren, on: !s.siren.on } }))} />
          )}
          {state.chirps && (
            <Row icon="bell" title="Türklingel-Ton" sub="Chirps bei Öffnen"
              right={<Toggle on={state.chirps.on} />}
              onClick={() => post("api/switch",
                { which: "chirps", on: !state.chirps.on },
                (s) => ({ ...s, chirps: { ...s.chirps, on: !s.chirps.on } }))} />
          )}
        </div>
      </>)}
      {toast}
    </>
  );
}

function Cameras({ state, go, back }) {
  return (
    <>
      <NavBack title="Kameras" back={back} />
      <div className="sub" style={{ marginTop: 16 }}>
        {state.cameras.length} Kameras{
          state.cameras.some((c) => !c.available)
            ? ` · ${state.cameras.filter((c) => !c.available).length} nicht verfügbar`
            : ""}</div>
      <div className="cams">
        {state.cameras.map((cam) => {
          const recent = cam.last_motion
            && Date.now() - Date.parse(cam.last_motion) < 1800000;
          return (
            <button key={cam.entity_id} className="cam"
              onClick={() => go("camera", cam)}>
              <div className="snap">
                {recent && <div className="badge">BEWEGUNG</div>}
                <Snapshot cam={cam} />
                <Icon n="cam" />
              </div>
              <div className="meta"><b>{camName(cam.name)}</b>
                <small>{cam.available
                  ? motionLabel(cam)
                  : "Nicht verfügbar"}</small></div>
            </button>
          );
        })}
      </div>
      <div className="note">Tippen für Live-Bild.</div>
    </>
  );
}

function CameraDetail({ state, cam, go, back }) {
  const current = state.cameras.find((c) => c.entity_id === cam.entity_id)
    || { ...cam, name: camName(cam.name) || "Kamera" };
  const [attempt, setAttempt] = useState(0); const [liveStatus,setLiveStatus]=useState("connecting");
  return (
    <>
      <NavBack title={camName(current.name)} back={back} />
      <div className="hero">
        <Snapshot cam={current} />
        <LiveView cam={current} mock={state.mock} attempt={attempt} onStatus={setLiveStatus} />
        <div className="when">{current.last_motion
          ? `Letztes Ereignis ${timeLabel(current.last_motion)}`
          : "Letztes Ereignis unbekannt"}</div>
      </div>
      <div className="btnrow">
        <a className="btn ghost" href="https://ring.com" target="_blank"
          rel="noreferrer" style={{ textDecoration: "none" }}>In Ring öffnen</a>
        {liveStatus === "failed" && (
        <button className="btn ghost small"
          onClick={() => setAttempt((a) => a + 1)}>Live erneut</button>)}
      </div>
      <h2>Verlauf</h2>
      <div className="rows">
        <Row icon="person" title="Bewegung"
          sub={current.last_motion
            ? `${agoLabel(current.last_motion)} · Ring`
            : "Kein Ereignis in Home Assistant"}
          right={<State cls="warn">Zuletzt</State>} />
      </div>
      <div className="note">Live nur in dieser Ansicht, danach wird die
        Verbindung geschlossen. Sprechen folgt als nächster Schritt.</div>
      <footer><span>{current.available ? "Verbunden" : "Nicht verfügbar"}</span>
        <span /></footer>
    </>
  );
}

function Leave({ state, home, act }) {
  const open = openContacts(state);
  const openNames = open.map((c) => c.name).join(", ");
  const staying = personsHome(state);
  if (staying.length > 0 && !open.length) {
    const names = staying.map((p) => p.name).join(" und ");
    return (
      <>
        <NavX title="Verlassen" home={home} />
        <div className="big">{names} {staying.length > 1 ? "bleiben" : "bleibt"}<br />
          <span className="dim">zu Hause.</span></div>
        <Persons persons={state.persons} />
        <div className="sub" style={{ marginTop: 18 }}>
          {actionSub(state, "leave")} würde alle treffen.</div>
        <div className="spacer" />
        <button className="btn" onClick={home}>Nur ich gehe</button>
        <button className="btn ghost"
          onClick={() => act("leave", "home")}>
          Trotzdem alle verlassen</button>
      </>
    );
  }
  return (
    <>
      <NavX title="Verlassen" home={home} />
      <div className="big">{open.length ? "Fast bereit." : "Bereit."}<br />
        <span className="dim">{open.length
          ? `${openNames} ist offen.` : "Alles geprüft."}</span></div>
      <div className="rows" style={{ marginTop: 22 }}>
        {checklist(state).map((row) => (
          <Row key={row.title} icon={row.icon} title={row.title} sub={row.sub}
            cls={row.cls} right={<State cls={row.cls}>{row.state}</State>} />
        ))}
      </div>
      <div className="spacer" />
      <button className="btn" onClick={() => act("leave", "home")}>
        {open.length ? "Trotzdem verlassen" : "Verlassen"}</button>
      {open.length > 0 && (
        <button className="btn ghost" onClick={home}>
          {openNames} erst schließen</button>
      )}
    </>
  );
}

// One app-link entry in the iOS-style settings list: fixed app
// name, editable short description, red minus deletes the entry.
function AppLinkEntry({ link, panel, onSave, onRemove }) {
  const [sub, setSub] = useState(link.sub || "");
  useEffect(() => { setSub(link.sub || ""); }, [link.path, link.sub]);
  const save = () => {
    if (sub.trim() !== (link.sub || ""))
      onSave({ ...link, title: panel.title, sub: sub.trim() });
  };
  return (
    <div className="row app-link-row">
      <div className="ic"><Icon n={panel.icon} /></div>
      <b className="app-link-name">{panel.title}</b>
      <input className="app-link-sub" value={sub} maxLength={48}
        placeholder="App öffnen" aria-label={`Beschreibung ${panel.title}`}
        onChange={(e) => setSub(e.target.value)} onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />
      <button className="list-btn minus" onClick={onRemove}
        aria-label={`${panel.title} entfernen`}><Icon n="minus" /></button>
    </div>
  );
}

function Settings({ state, home, post }) {
  const s = state.settings;
  const panels = usePanels(state.mock);
  const available = appPanels(panels);
  const selected = (state.app_links || []).slice(0, MAX_APP_LINKS);
  const [picker, setPicker] = useState(false);
  const toggle = (key) => post("api/settings",
    { settings: { [key]: !s[key] } },
    (prev) => ({ ...prev, settings: { ...prev.settings, [key]: !s[key] } }));
  const saveLinks = (links) => post("api/settings",
    { settings: {}, app_links: links },
    (prev) => ({ ...prev, app_links: links }));
  const addLink = (panel) => {
    if (selected.length < MAX_APP_LINKS
        && !selected.some((l) => l.path === panel.path))
      saveLinks([...selected,
        { path: panel.path, title: panel.title, sub: panel.sub }]);
    setPicker(false);
  };
  const removeLink = (path) =>
    saveLinks(selected.filter((l) => l.path !== path));
  const panelFor = (link) => available.find((p) => p.path === link.path)
    || { path: link.path, title: link.title || link.path,
         sub: "App öffnen", icon: "app" };
  const choices = unselectedAppPanels(panels, selected);
  const groups = [
    ["Verlassen", [
      ["shield", "Alarm", "Scharf · Abwesend", "leave_alarm"],
      ["bulb", "Licht", "Alles aus", "leave_lights"],
      ["thermo", "Heizung", "Abwesend 20,0°", "leave_heating"]]],
    ["Nacht", [
      ["shield", "Alarm", "Scharf · Zuhause", "night_alarm"],
      ["bulb", "Licht", "Alles aus", "night_lights"]]],
    ["Ankommen & Aufstehen", [
      ["shield", "Alarm", "Aus", "arrive_alarm"],
      ["bulb", "Licht", "Nur bei Ankommen", "arrive_lights"]]],
  ];
  const exc = [
    ["bell", "Ring-Bewegung", "Bewegung an Zaun und Tür", "exc_motion"],
    ["win", "Offene Türen und Fenster", "Nach 15 Minuten", "exc_contacts"],
    ["bin", "Papier / Müll", "Eigener Slot unter Ausnahmen", "exc_waste"],
  ];
  return (
    <>
      <NavX title="Einstellungen" home={home} />
      <div className="scroll">
        {groups.map(([label, rows]) => (
          <div key={label}>
            <h2 style={{ marginTop: 18 }}>{label}</h2>
            <div className="rows">
              {rows.map(([icon, title, sub, key]) => (
                <Row key={key} icon={icon} title={title} sub={sub}
                  right={<Toggle on={s[key]} />}
                  onClick={() => toggle(key)} />
              ))}
            </div>
          </div>
        ))}
        <h2>Ausnahmen & Abholung</h2>
        <div className="rows">
          {exc.map(([icon, title, sub, key]) => (
            <Row key={key} icon={icon} title={title} sub={sub}
              right={<Toggle on={s[key]} />} onClick={() => toggle(key)} />
          ))}
        </div>
        <h2>App-Links</h2>
        <div className="rows">
          <Row icon="app" title="App-Links" sub="Auf Home anzeigen"
            right={<Toggle on={s.app_links} />}
            onClick={() => toggle("app_links")} />
          {s.app_links && selected.map((link) => (
            <AppLinkEntry key={link.path} link={link}
              panel={panelFor(link)}
              onSave={(edited) => saveLinks(selected.map(
                (l) => (l.path === edited.path ? edited : l)))}
              onRemove={() => removeLink(link.path)} />
          ))}
          {s.app_links && selected.length < MAX_APP_LINKS && (
            <button className="row app-link-add"
              onClick={() => setPicker(true)}>
              <span className="list-btn plus"><Icon n="plus" /></span>
              <b>App hinzufügen</b>
            </button>
          )}
        </div>
        {picker && (
          <div className="sheet-backdrop" onClick={() => setPicker(false)}>
            <div className="sheet" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-head"><b>App auswählen</b>
                <button className="circle" aria-label="Schließen"
                  onClick={() => setPicker(false)}><Icon n="x" /></button></div>
              <div className="rows" style={{ marginTop: 16 }}>
                {choices.length === 0 && (
                  <Row icon="app" title="Keine weiteren Apps"
                    sub="In Home Assistant als Panel anzeigen" />
                )}
                {choices.map((panel) => (
                  <Row key={panel.path} icon={panel.icon} cls="picker-row"
                    title={panel.title} sub="Hinzufügen"
                    right={<span className="list-btn plus">
                      <Icon n="plus" /></span>}
                    onClick={() => addLink(panel)} />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
      <footer><span>Modus wird manuell gesetzt</span><span>Version 0.2.8</span></footer>
    </>
  );
}

function ExceptionDetail({ exc, go, home, back, post }) {
  const done = async (snooze) => {
    await post("api/exception", { id: exc.id, snooze },
      (s) => ({ ...s, exceptions: s.exceptions.filter((e) => e.id !== exc.id) }));
    home();
  };
  return (
    <>
      <NavBack title="Ausnahme" back={back} />
      <div className="hero">
        {exc.kind === "motion" && <div className="badge">BEWEGUNG</div>}
        {exc.camera_id && (
          <Snapshot cam={{ entity_id: exc.camera_id, last_motion: exc.at }} />)}
        <Icon n="cam" />
        <div className="when">{exc.at ? timeLabel(exc.at) : ""}</div>
      </div>
      <div className="big" style={{ fontSize: 26, marginTop: 18 }}>{exc.title}</div>
      <div className="sub">{exc.sub}{exc.at ? ` · ${agoLabel(exc.at)}` : ""}</div>
      {exc.camera_id && (
        <button className="btn"
          onClick={() => go("camera", { entity_id: exc.camera_id,
                                        name: exc.title.split("· ")[1] || "Kamera" })}>
          Kamera öffnen</button>
      )}
      <div className="btnrow">
        <button className="btn ghost" onClick={() => done(false)}>Erledigt</button>
        <button className="btn ghost" onClick={() => done(true)}>1 Std. stumm</button>
      </div>
      <div className="spacer" />
    </>
  );
}

function App() {
  const { state, post, stale, lastSeen, refresh, onIntentTimeout } =
    useCasaState();
  const [stack, setStack] = useState(() => {
    const initial = location.hash.replace("#", "");
    if (initial.startsWith("camera:"))
      return [{ screen: "cameras", param: null },
              { screen: "camera",
                param: { entity_id: `camera.${initial.slice(7)}` } }];
    return initial && initial !== "home"
      ? [{ screen: initial, param: null }] : [];
  });
  const { screen, param } = navCurrent(stack);
  const [toastText, setToastText] = useState("");
  const go = (next, value = null) =>
    setStack((st) => navPush(st, next, value));
  const back = () => setStack((st) => navBack(st));
  const home = () => setStack([]);
  const toast = toastText ? <div className="toast">{toastText}</div> : null;
  const showToast = (text) => {
    setToastText(text);
    setTimeout(() => setToastText(""), 4200);
  };
  // Intent deadline expired / definitive contradiction: the
  // real state is already painted again, toast names why.
  onIntentTimeout.current = (real, target) => {
    const msg = alarmRejectToast(real, target || real.alarm?.state);
    showToast(msg || "Alarmstatus nicht bestätigt, bitte prüfen");
  };
  const act = async (action, next = null) => {
    // No optimistic house mode: the mode (and its calm headline)
    // only appears once the alarm really took the state. Lights
    // still paint same-frame.
    const alarmTargetFor = { leave: state.settings?.leave_alarm
                               && "armed_away",
                             night: state.settings?.night_alarm
                               && "armed_home",
                             arrive: state.settings?.arrive_alarm
                               && "disarmed",
                             wake: state.settings?.arrive_alarm
                               && "disarmed" }[action] || null;
    const data = await post("api/action", { action }, (s) => ({
      ...s,
      ...(action === "all_off" ? { lights_on: 0 } : {}),
      ...(action === "all_on"
        ? { lights_on: s.lights_total ?? s.lights_on } : {}),
      ...(alarmTargetFor && s.alarm ? { alarm: { ...s.alarm,
        state: alarmTargetFor === "disarmed" ? "disarming" : "arming",
        target: alarmTargetFor, delay: null, delay_until: null } } : {}),
    }), alarmTargetFor);
    if (data.failures?.length) showToast(data.failures[0]);
    if (next && data.ok !== false) go(next);
  };

  if (!state) return <div className="app" />;
  const props = { state, go, back, home, post, act, toast, showToast,
                  stale, lastSeen, refresh };
  return (
    <div className="app">
      {screen === "alarm" ? <Alarm {...props} />
        : screen === "cameras" ? <Cameras {...props} />
        : screen === "camera" && param ? <CameraDetail {...props} cam={param} />
        : screen === "leave" ? <Leave {...props} />
        : screen === "settings" ? <Settings {...props} />
        : screen === "exception" && param
          ? <ExceptionDetail {...props} exc={param} />
        : <Overview {...props} />}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
