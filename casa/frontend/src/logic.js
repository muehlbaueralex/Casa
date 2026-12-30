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

export const alarmLabel = (state) => ({
  disarmed: "Aus", armed_home: "Scharf · Zuhause",
  armed_away: "Scharf · Abwesend", triggered: "Ausgelöst",
  arming: "Wird scharf", pending: "Wird scharf",
}[state] || "Status unbekannt");

export function headline(state) {
  const exc = state.exceptions?.length || 0;
  if (exc > 0 && state.mode === "home")
    return exc === 1
      ? ["Eine Sache", "braucht dich."]
      : [`${exc} Dinge`, "brauchen dich."];
  if (state.mode === "away")
    return ["Niemand zu Hause.", "Haus ist gesichert."];
  if (state.mode === "night") return ["Gute Nacht.", "Haus ist ruhig."];
  const someoneHome = state.persons?.some((p) => p.home);
  return someoneHome
    ? ["Alles in Ordnung.", "Du bist zu Hause."]
    : ["Alles in Ordnung.", "Niemand zu Hause."];
}

export function subline(state) {
  const parts = [];
  if (state.mode === "away" && state.mode_since)
    parts.push(`Seit ${timeLabel(state.mode_since)}`);
  parts.push(`Alarm ${alarmLabel(state.alarm?.state).toLowerCase()}`);
  const temp = fmtTemp(state.temp);
  if (temp) parts.push(temp);
  parts.push(state.lights_on > 0
    ? `${state.lights_on} Lampen an` : "Alle Lampen aus");
  return parts.join(" · ");
}

export function checklist(state) {
  const open = (state.contacts || []).filter((c) => c.open);
  return [
    { icon: "win", title: open.length
        ? open.map((c) => `${c.name} offen`).join(", ")
        : "Fenster und Türen",
      sub: open.length ? "Vor dem Verlassen schließen" : "Alle geschlossen",
      state: open.length ? "Offen" : "Zu", cls: open.length ? "warn" : "ok" },
    { icon: "bulb", title: "Licht",
      sub: state.lights_on > 0
        ? `${state.lights_on} Lampen an, gehen aus` : "Bereits aus",
      state: "Auto", cls: "ok" },
    { icon: "thermo", title: "Heizung", sub: "Abwesend 20,0°",
      state: "Auto", cls: "ok" },
    { icon: "shield", title: "Alarm", sub: "Wird scharf · Abwesend",
      state: "Auto", cls: "ok" },
  ];
}
