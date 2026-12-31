// Pure helpers, unit-tested with node --test.
export const pollInterval = (live) => (live ? 60000 : 5000);

export const fmtTemp = (t) =>
  t == null ? null : `${t.toFixed(1).replace(".", ",")}°`;

export function agoLabel(iso, now = Date.now()) {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (mins < 1) return "gerade eben";
  if (mins < 60) return `vor ${mins} Min.`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  return `vor ${Math.floor(hours / 24)} Tg.`;
}

export function timeLabel(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("de-DE",
    { hour: "2-digit", minute: "2-digit" });
}

const alarmState = (alarm) =>
  typeof alarm === "string" ? alarm : alarm?.state;

export const alarmTarget = (alarm, localTarget = null) => {
  const target = alarm?.target || alarm?.next_state || localTarget;
  return ["armed_home", "armed_away", "disarmed"].includes(target)
    ? target : null;
};

// Exit/entry delay countdown. Only integrations that report the
// delay length (Alarmo/manual `delay`) or an end timestamp give a
// real number; Ring via HA reports the `arming` state without a
// remaining time, so Casa shows an indeterminate progress bar in
// the button instead of inventing seconds.
export function alarmDelayLeft(alarm, now = Date.now()) {
  if (!alarm || !["arming", "pending"].includes(alarm.state)) return null;
  const until = alarm.delay_until;
  if (until != null) {
    const end = typeof until === "number"
      ? (until > 1e12 ? until : until * 1000)
      : Date.parse(until);
    if (Number.isFinite(end))
      return Math.max(0, Math.ceil((end - now) / 1000));
  }
  const delay = Number(alarm.delay);
  const since = Date.parse(alarm.since || "");
  if (Number.isFinite(delay) && delay > 0 && Number.isFinite(since))
    return Math.min(delay,
      Math.max(0, Math.ceil(delay - (now - since) / 1000)));
  return null;
}

export function alarmProgress(alarm, now = Date.now()) {
  const left = alarmDelayLeft(alarm, now);
  const delay = Number(alarm?.delay);
  if (left == null || !Number.isFinite(delay) || delay <= 0) return null;
  return Math.min(1, Math.max(0, 1 - left / delay));
}

export const countdownLabel = (seconds) => seconds == null ? ""
  : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function alarmLabel(alarm, now = Date.now()) {
  const state = alarmState(alarm);
  const left = typeof alarm === "object" ? alarmDelayLeft(alarm, now) : null;
  const count = left == null ? "" : ` · ${countdownLabel(left)}`;
  if (state === "arming") {
    const target = alarmTarget(alarm);
    const where = target === "armed_away" ? "Abwesend"
      : target === "armed_home" ? "Zuhause" : "";
    return `Wird scharf${where ? ` · ${where}` : ""}${count}`;
  }
  return {
    disarmed: "Aus", armed_home: "Scharf · Zuhause",
    armed_away: "Scharf · Abwesend", triggered: "Ausgelöst",
    pending: `Eingangszeit läuft${count}`,
    disarming: "Wird deaktiviert",
  }[state] || "Status unbekannt";
}

// Home alarm card colour follows the panel state alone, never
// the situation or the path that armed it (0.2.11): armed via
// Nacht, Verlassen or the Alarm segment all read green on Home.
export function alarmCardClass(alarm) {
  const state = alarmState(alarm);
  if (state?.startsWith("armed")) return "active";
  if (["arming", "pending"].includes(state)) return "arming";
  return "";
}

// Alarm intent a house action waits for. The alarm step is the
// core of every action (no toggle): it is what makes the
// derived situation change. Already in the target state means
// no intent: no pulse, no waiting — the backend skips the
// redundant call too.
export function alarmTargetForAction(state, action) {
  if (!state.alarm) return null;
  const target = { leave: "armed_away", night: "armed_home",
                   arrive: "disarmed", wake: "disarmed" }[action] || null;
  return target && state.alarm.state !== target ? target : null;
}

// Stateless situation (0.2.11): Casa owns no house mode. The
// situation is derived from the current HA alarm state, the
// persons and the time of day, so a Ring schedule, an HA
// automation or another app changing the panel is followed at
// once — the morning disarm ends the night by itself.
//   armed_away / entry delay / arming towards away -> away
//   armed_home in the night window (22-09)          -> night
//   everything else                                 -> home
// armed_home in the evening is "home, secured", not night;
// disarmed deep at night is home with the alarm off
// (ventilating), and Nacht is the way back.
export function situation(state, date = new Date()) {
  const alarm = state.alarm?.state;
  if (alarm === "armed_away" || alarm === "pending"
      || (alarm === "arming" && alarmTarget(state.alarm) === "armed_away"))
    return "away";
  const hour = date.getHours() + date.getMinutes() / 60;
  if (alarm === "armed_night"
      || (["armed_home", "armed_custom_bypass"].includes(alarm)
          && (hour >= 22 || hour < 9)))
    return "night";
  return "home";
}

export const isDeepNight = (date = new Date()) => {
  const hour = date.getHours() + date.getMinutes() / 60;
  return hour >= 22 || hour < 5;
};

export const openContacts = (state) =>
  (state.contacts || []).filter((c) => c.open);

export const contactKind = (c) => (c?.kind === "door" ? "Tür" : "Fenster");

export function openLabel(state) {
  const open = openContacts(state);
  if (!open.length) return "";
  return open.length === 1
    ? `${open[0].name} offen`
    : `${open.length} Kontakte offen`;
}

export function lightsAction(state) {
  const on = state.lights_on || 0;
  const total = state.lights_total ?? on;
  const lamp = (n) => (n === 1 ? "Lampe" : "Lampen");
  return on > 0
    ? { title: "Alles aus", action: "all_off",
        sub: total > on ? `${on} von ${total} ${lamp(total)} an`
                        : `${on} ${lamp(on)} an` }
    : { title: "Alles an", action: "all_on",
        sub: total ? `Alle ${total} ${lamp(total)} aus` : "Keine Lampen" };
}

// Intent-based reconciliation (0.2.10): Ring/HA state can lag
// the tap by seconds. A stale contradicting state (still
// "disarmed" right after tapping Zuhause) must never paint over
// the intent and bounce the segment back. The intent shows as
// an honest transition (arming/disarming, pulsing button) until the panel confirms, a real transition towards
// the target takes over, or the deadline expires — only then
// does Casa roll back to the real state and toast the reason.
// Latest intent wins: tapping Inaktiv during arming replaces it.
export const ALARM_INTENT_TIMEOUT_MS = 12000;

export function alarmIntent(target, now = Date.now()) {
  return { target, started: now,
           deadline: now + ALARM_INTENT_TIMEOUT_MS };
}

const intentTransition = (target) =>
  target === "disarmed" ? "disarming" : "arming";

export function reconcileAlarmIntent(state, intent, now = Date.now()) {
  if (!intent || !state?.alarm) return { state, intent: null };
  const current = state.alarm.state;
  const transition = intentTransition(intent.target);
  // Confirmed final state, or the panel's own transition towards
  // the target: real state wins, intent is done.
  if (current === intent.target
      || (current === transition
          && alarmTarget(state.alarm, intent.target) === intent.target))
    return { state, intent: null };
  // Definitive contradiction (triggered/unavailable) is never
  // hidden behind an intent.
  if (["triggered", "unavailable", "unknown"].includes(current))
    return { state, intent: null, failed: true };
  if (now >= intent.deadline)
    return { state, intent: null, timedOut: true };
  // Stale contradicting state inside the window: keep every
  // other field fresh, overlay only the pending transition.
  return { intent, state: { ...state, alarm: { ...state.alarm,
    state: transition, target: intent.target,
    delay: null, delay_until: null } } };
}

export function alarmRejectToast(state, requested, failures = []) {
  if (failures.length)
    return failures[0].startsWith("Alarm bleibt")
      ? failures[0] : `Alarm nicht übernommen: ${failures[0]}`;
  const current = state.alarm?.state;
  if (!current || current === requested
      || ["arming", "pending", "disarming"].includes(current)) return "";
  const open = openContacts(state);
  const reason = open.length
    ? `${open.map((c) => c.name).join(", ")} offen`
    : state.alarm?.code_required
      ? "Code erforderlich"
      : "Anlage hat abgelehnt, Status in Ring prüfen";
  return `Alarm bleibt ${alarmLabel(current).split(" · ")[0]}: ${reason}`;
}

export const needsExceptions = (state) =>
  (state.exceptions || []).filter((e) => e.severity !== "hint");
export const hintExceptions = (state) =>
  (state.exceptions || []).filter((e) => e.severity === "hint");
export function exceptionSummary(state) {
  const all = state.exceptions || [];
  if (!all.length) return null;
  const needs = needsExceptions(state);
  const worst = needs[0] || all[0];
  return { worst, count: all.length, needs: needs.length,
           severity: needs.length ? "needs" : "hint" };
}

// Waste (e.g. Papier) has its own slot under the exceptions on
// Home — it is a household appointment, not an exception and not
// a footer footnote. App links stay the footer below it.
export function wasteSlot(state) {
  if (!state.settings?.exc_waste || !state.waste) return null;
  const days = state.waste.in_days;
  const sub = days <= 0 ? "Abholung heute"
    : days === 1 ? "Abholung morgen"
    : `Abholung in ${days} Tagen`;
  return { title: state.waste.label || "Müll", sub,
           urgent: days <= 1 };
}

// Headline truth in every situation (blind test 0.2.7):
// exceptions and open contacts outrank the calm sentence, a
// triggered alarm outranks everything, and "gesichert/ruhig"
// only appears when the panel really is armed. Presence is a
// hint: nobody recognised is said as such, never as fact.
export function headline(state, now = Date.now()) {
  const alarm = state.alarm?.state;
  const date = new Date(now);
  if (alarm === "triggered") return ["Alarm ausgelöst.", "Bitte prüfen."];
  if (alarm === "pending") {
    const left = alarmDelayLeft(state.alarm, now);
    return ["Eingangszeit läuft.",
            left == null ? "Alarm jetzt deaktivieren."
                         : `Noch ${countdownLabel(left)} · deaktivieren.`];
  }
  if (alarm === "arming") {
    const left = alarmDelayLeft(state.alarm, now);
    const target = alarmTarget(state.alarm);
    return ["Alarm wird scharf.",
            left != null ? `Noch ${countdownLabel(left)} Austrittszeit.`
              : target === "armed_away" ? "Austrittszeit läuft."
              : "Einen Moment."];
  }
  if (alarm === "disarming")
    return ["Alarm wird deaktiviert.", "Einen Moment."];
  const exc = needsExceptions(state).length;
  const open = openContacts(state);
  if (open.length && !exc)
    return open.length === 1
      ? [`${open[0].name} ist offen.`, "Bitte schließen."]
      : [`${open.length} Kontakte sind offen.`, "Bitte schließen."];
  if (exc > 0)
    return exc === 1
      ? ["Eine Sache", "braucht dich."]
      : [`${exc} Dinge`, "brauchen dich."];
  const someoneHome = state.persons?.some((p) => p.home);
  const sit = situation(state, date);
  if (sit === "away")
    return someoneHome
      ? ["Jemand ist zu Hause.", "Alarm steht auf Abwesend."]
      : ["Niemand zu Hause.", "Haus ist gesichert."];
  if (sit === "night") return ["Gute Nacht.", "Haus ist ruhig."];
  // Home. Deep night with the alarm off (ventilating, or a
  // schedule disarmed early): say so, Nacht re-arms.
  if (alarm === "disarmed" && isDeepNight(date))
    return ["Alarm ist aus.", "Nacht läuft."];
  if (someoneHome) return ["Alles in Ordnung.", "Du bist zu Hause."];
  if (alarm?.startsWith("armed"))
    return ["Haus ist gesichert.", "Niemand erkannt."];
  if (alarm === "disarmed")
    return ["Niemand erkannt.", "Alarm ist aus."];
  return ["Alles in Ordnung.", "Anwesenheit unbekannt."];
}

// Who is still home — the partner guard on Verlassen names them
// instead of arming away over a sleeping partner.
export const personsHome = (state) =>
  (state.persons || []).filter((p) => p.home);

// Honest action subtitles from the active settings: Casa only
// promises steps that are switched on. The alarm step always
// runs when a panel exists; no heating claim where no heating
// step exists (Ankommen/Aufstehen restore no schedule).
export function actionSub(state, action) {
  const s = state.settings || {};
  const alarm = state.alarm ? {
    leave: "Alarm scharf", night: "Alarm Zuhause",
    arrive: "Alarm aus", wake: "Alarm aus",
  }[action] : null;
  const parts = {
    leave: [alarm, s.leave_lights && "Licht aus",
            s.leave_heating && "Heizung 20°"],
    night: [alarm, s.night_lights && "Licht aus"],
    arrive: [alarm, s.arrive_lights && "Licht an"],
    wake: [alarm],
  }[action] || [];
  return parts.filter(Boolean).join(", ") || "Keine Schritte aktiv";
}

// Stale state must look stale: offline or no fresh state for
// 90 s means Casa shows the last stand as unknown, not as calm.
export const STALE_MS = 90000;
export const isStale = (live, lastSeen, now = Date.now()) =>
  !live && (!lastSeen || now - lastSeen > STALE_MS);

// Subline carries only facts no card/headline already states:
// alarm and lamp counts live on their action cards, an open
// contact in headline + Verlassen + status (0.2.1 redundancy cut).
export function subline(state, date = new Date()) {
  const parts = [];
  // Away since = when the panel went armed_away (HA truth).
  if (situation(state, date) === "away" && state.alarm?.since)
    parts.push(`Seit ${timeLabel(state.alarm.since)}`);
  const temp = fmtTemp(state.temp);
  if (temp) parts.push(`${temp} drinnen`);
  const weather = weatherLabel(state.weather);
  if (weather) parts.push(weather);
  return parts.join(" · ");
}

// HA weather conditions are English enums; the UI is German.
// Unknown conditions are omitted, never shown raw.
export const weatherLabel = (weather) => {
  if (!weather) return "";
  const cond = {
    sunny: "Sonnig", "clear-night": "Klar", cloudy: "Bewölkt",
    partlycloudy: "Leicht bewölkt", rainy: "Regen",
    pouring: "Starkregen", snowy: "Schnee",
    "snowy-rainy": "Schneeregen", fog: "Nebel", windy: "Windig",
    "windy-variant": "Windig", hail: "Hagel",
    lightning: "Gewitter", "lightning-rainy": "Gewitter mit Regen",
  }[weather.condition];
  const temp = fmtTemp(weather.temp);
  return [temp ? `Draußen ${temp}` : "", cond || ""]
    .filter(Boolean).join(" · ");
};

export function checklist(state) {
  const open = (state.contacts || []).filter((c) => c.open);
  const s = state.settings || {};
  const rows = [
    { icon: open[0]?.kind === "door" ? "door" : "win",
      title: open.length
        ? open.map((c) => `${c.name} offen`).join(", ")
        : "Fenster und Türen",
      sub: open.length
        ? `${open.map(contactKind).join(" und ")} vor dem Verlassen schließen`
        : "Alle geschlossen",
      state: open.length ? "Offen" : "Zu", cls: open.length ? "warn" : "ok" },
  ];
  if (s.leave_lights) rows.push(
    { icon: "bulb", title: "Licht",
      sub: state.lights_on > 0
        ? `${state.lights_on} Lampen an, gehen aus` : "Bereits aus",
      state: "Auto", cls: "ok" });
  if (s.leave_heating) rows.push(
    { icon: "thermo", title: "Heizung", sub: "Abwesend 20,0°",
      state: "Auto", cls: "ok" });
  rows.push(
    { icon: "shield", title: "Alarm",
      sub: state.alarm?.state === "arming"
        ? alarmLabel(state.alarm)
        : state.alarm ? "Wird scharf · Abwesend" : "Kein Alarm in HA",
      state: state.alarm?.state === "arming" ? "Läuft"
        : state.alarm ? "Auto" : "—",
      cls: state.alarm ? "ok" : "" });
  return rows;
}

// Navigation is a stack: back returns to the previous screen
// (camera detail -> camera overview, or -> exception when opened
// from there), never blindly home. X/home resets the stack.
export const navPush = (stack, screen, param = null) =>
  screen === "home" ? [] : [...stack, { screen, param }];
export const navBack = (stack) => stack.slice(0, -1);
export const navCurrent = (stack) =>
  stack.length ? stack[stack.length - 1] : { screen: "home", param: null };

// Camera motion time comes from motion events; unknown stays honest.
export const motionLabel = (cam) => cam?.last_motion
  ? `Bewegung ${agoLabel(cam.last_motion)}`
  : "Bewegung unbekannt";

export const livePill = (status) => ({
  connecting: "VERBINDE …", live: "LIVE", failed: "SNAPSHOT",
}[status] || "SNAPSHOT");

// Generic app-link slot (0.2.4): existing HA app panels are
// discovered from HA's panel registry (hass.panels in the parent
// frame). Nothing app-specific is hardcoded. Settings is an
// iOS-style list: toggle, entries with a minus, a plus row that
// opens the picker, max MAX_APP_LINKS. The app name is the panel
// title and stays fixed; only the short description is editable
// (default "App öffnen").
export const MAX_APP_LINKS = 2;

const panelIcon = (panel) => {
  const icon = String(panel?.icon || "");
  if (/light|bulb/.test(icon)) return "bulb";
  if (/thermo|temperature|heating/.test(icon)) return "thermo";
  if (/music|speaker|audio/.test(icon)) return "music";
  if (/camera|video/.test(icon)) return "cam";
  return "app";
};

export function appPanels(panels = {}) {
  return Object.values(panels || {})
    .filter((p) => p?.url_path && p?.title
      && (p.component_name === "app" || p.config?.addon)
      && !String(p.config?.addon || p.url_path).toLowerCase()
        .endsWith("_casa")
      && String(p.title).toLowerCase() !== "casa")
    .map((p) => ({
      path: p.url_path,
      title: p.title,
      sub: "App öffnen",
      icon: panelIcon(p),
    }))
    .sort((a, b) => a.title.localeCompare(b.title, "de"));
}

// Panels the picker can still offer: existing apps that are not
// already selected.
export function unselectedAppPanels(panels, selected = []) {
  const chosen = new Set((selected || []).map((l) => l.path));
  return appPanels(panels).filter((p) => !chosen.has(p.path));
}

// Selected links that still exist as panels, in selection order.
// The name is always the panel title (fixed, never edited); the
// description is the user's text, defaulting when blank.
export function selectedAppLinks(panels, selected = []) {
  const available = new Map(appPanels(panels).map((p) => [p.path, p]));
  return (selected || []).slice(0, MAX_APP_LINKS).flatMap((link) => {
    const panel = available.get(link.path);
    if (!panel) return [];
    return [{
      path: panel.path,
      title: panel.title,
      sub: link.sub?.trim() || panel.sub,
      icon: panel.icon,
    }];
  });
}

// HA updates: update.* entities in state "on" (current or skipped
// is "off"). The header icon exists only when count > 0 and links
// to HA's own updates page; Casa shows, HA installs.
export const updatesCount = (state) =>
  Math.max(0, Math.trunc(state?.updates) || 0);

// Context primary action (0.2.9): card positions never move
// (muscle memory), only the white highlight follows the
// derived situation and the time of day. At 00:49 the sensible
// next step is Nacht, not Verlassen. Alarm trouble outranks
// the clock.
export function primaryAction(state, date = new Date()) {
  const alarm = state.alarm?.state;
  if (["triggered", "pending"].includes(alarm)) return "alarm";
  const sit = situation(state, date);
  if (sit === "away") return "arrive";
  const hour = date.getHours() + date.getMinutes() / 60;
  const weekend = [0, 6].includes(date.getDay());
  const sleepTime = hour >= 22 || hour < (weekend ? 9 : 5);
  if (sit === "night")
    return sleepTime ? "lights" : "wake";
  return sleepTime ? "night" : "leave";
}

// The complete Home view model, derived only from the HA state
// Casa received (alarm, persons, contacts, exceptions, lights,
// settings) plus the clock. main.jsx renders exactly this; the
// state-matrix tests and scripts/state_emulator.mjs assert it
// without a browser. There is deliberately no input for a stored
// house mode: adding one to the state must not change the view.
export function homeView(state, date = new Date()) {
  const sit = situation(state, date);
  const primary = primaryAction(state, date);
  const open = openContacts(state);
  const lights = lightsAction(state);
  const card = (key, icon, title, sub, cls = "") => ({
    key, icon, title, sub,
    className: [cls, key === primary ? "primary" : ""]
      .filter(Boolean).join(" "),
  });
  const alarmCard = card("alarm", "shield", "Alarm",
    alarmLabel(state.alarm, date.getTime()),
    alarmCardClass(state.alarm));
  const lightsCard = card("lights", "bulb", lights.title, lights.sub);
  const cards = sit === "away" ? [
    card("arrive", "home", "Ankommen", actionSub(state, "arrive")),
    alarmCard,
    card("night", "moon", "Nacht", actionSub(state, "night")),
    lightsCard,
  ] : sit === "night" ? [
    card("wake", "home", "Aufstehen", actionSub(state, "wake")),
    alarmCard,
    lightsCard,
    card("leave", "leave", "Verlassen", "Alarm scharf, alles aus"),
  ] : [
    card("leave", "leave", "Verlassen", open.length
      ? `Erst ${open.map((c) => c.name).join(", ")} schließen`
      : actionSub(state, "leave")),
    alarmCard,
    lightsCard,
    card("night", "moon", "Nacht", actionSub(state, "night")),
  ];
  return {
    situation: sit,
    headline: headline(state, date.getTime()),
    subline: subline(state, date),
    primary,
    cards,
    open,
    summary: exceptionSummary(state),
    waste: wasteSlot(state),
  };
}
