// HA-input -> UI emulator (no browser, no stored house mode).
//
// Casa's Home is a pure function of the HA state plus the clock
// (homeView in casa/frontend/src/logic.js, exactly what main.jsx
// renders). This script feeds HA snapshots through it:
//
//   node scripts/state_emulator.mjs
//     Prints an emulated household day (external changes only:
//     Ring schedule, segment, leaving, motion, entry delay) and
//     a sweep summary over alarm x time x presence x contact x
//     exception severity.
//
//   node scripts/state_emulator.mjs --alarm armed_home \
//     --time 23:30 --home false --open --motion needs
//     Emulates one HA snapshot. --alarm accepts every panel
//     state (plus "none"); arming takes --target armed_away;
//     --motion is none|hint|needs; --day sat for Saturday.
import { homeView } from "../casa/frontend/src/logic.js";

const SETTINGS = {
  leave_lights: true, leave_heating: true, night_lights: true,
  arrive_lights: true, exc_motion: true, exc_contacts: true,
  exc_waste: true, app_links: true,
};

function haState({ alarm = "disarmed", target = null, home = true,
                   open = false, motion = "none" } = {}) {
  const exceptions = motion === "none" ? [] : [{
    id: "motion:front", kind: "motion", severity: motion,
    title: "Bewegung · Haustür",
  }];
  if (alarm === "triggered" || alarm === "unavailable"
      || alarm === "unknown")
    exceptions.push({ id: "alarm", kind: "alarm",
                      severity: "needs",
                      title: "Alarm nicht verfügbar" });
  return {
    persons: [{ name: "Anna", home }, { name: "Ben", home: false }],
    alarm: alarm === "none" ? null
      : { state: alarm, target, delay: null, since: null },
    contacts: [{ name: "Terrassentür", kind: "door", open }],
    exceptions,
    lights_on: 3, lights_total: 6, temp: 22.0,
    weather: { temp: 6.8, condition: "rainy" },
    waste: { label: "Papier", in_days: 2 },
    settings: SETTINGS,
  };
}

const wed = (h, m = 0) => new Date(2026, 11, 30, h, m);
const sat = (h, m = 0) => new Date(2026, 11, 26, h, m);
const clock = (date) => date.toLocaleTimeString("de-DE",
  { hour: "2-digit", minute: "2-digit" });

function describe(label, input, date) {
  const view = homeView(haState(input), date);
  const cards = view.cards.map((c) =>
    c.className.includes("primary") ? `[${c.title}]` : c.title)
    .join(" · ");
  return { label, time: clock(date), situation: view.situation,
           headline: view.headline.join(" "),
           primary: view.primary, cards };
}

function printRows(rows) {
  console.log("| Schritt | Zeit | Lage | Headline | Primär | Karten |");
  console.log("|---|---|---|---|---|---|");
  for (const r of rows)
    console.log(`| ${r.label} | ${r.time} | ${r.situation} | `
      + `${r.headline} | ${r.primary} | ${r.cards} |`);
}

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

if (args.length) {
  const [h, m] = (flag("time", "12:00")).split(":").map(Number);
  const date = (flag("day") === "sat" ? sat : wed)(h, m || 0);
  printRows([describe("HA-Snapshot", {
    alarm: flag("alarm", "disarmed"),
    target: flag("target"),
    home: flag("home", "true") !== "false",
    open: args.includes("--open"),
    motion: flag("motion", "none"),
  }, date)]);
} else {
  const day = [
    ["Abends zu Hause", wed(20), { alarm: "disarmed" }],
    ["Ring-Zeitplan scharf Zuhause", wed(23, 30),
     { alarm: "armed_home" }],
    ["Tiefnachts scharf", wed(2),
     { alarm: "armed_home", home: false }],
    ["Aus zum Lüften", wed(2, 10), { alarm: "disarmed" }],
    ["Wieder scharf (Segment)", wed(2, 20),
     { alarm: "armed_home" }],
    ["Zeitplan deaktiviert morgens", wed(7, 45),
     { alarm: "disarmed" }],
    ["Verlassen, Austrittszeit", wed(8, 5),
     { alarm: "arming", target: "armed_away", home: false }],
    ["Abwesend gesichert", wed(8, 6),
     { alarm: "armed_away", home: false }],
    ["Bewegung bei Abwesend", wed(10),
     { alarm: "armed_away", home: false, motion: "needs" }],
    ["Ankommen, Eingangszeit", wed(18), { alarm: "pending" }],
    ["Zu Hause, Alarm aus", wed(18, 1), { alarm: "disarmed" }],
  ];
  printRows(day.map(([label, date, input]) =>
    describe(label, input, date)));

  // Sweep: the same dimensions the matrix tests assert. A
  // stored mode smuggled into the input must change nothing.
  const alarms = ["disarmed", "armed_home", "armed_away",
    "armed_night", "armed_custom_bypass", "pending",
    "disarming", "triggered", "unavailable", "unknown", "none"];
  const times = [wed(2), wed(7, 45), wed(12), wed(20),
                 wed(23, 30), sat(7), sat(10)];
  const counts = {};
  let total = 0;
  for (const alarm of alarms)
    for (const date of times)
      for (const home of [true, false])
        for (const open of [false, true])
          for (const motion of ["none", "hint", "needs"]) {
            const input = haState({ alarm, home, open, motion });
            const view = homeView(input, date);
            const withMode = homeView(
              { ...input, mode: "night" }, date);
            if (JSON.stringify(withMode) !== JSON.stringify(view))
              throw new Error(`stored mode leaked: ${alarm}`);
            counts[view.situation] = (counts[view.situation] || 0) + 1;
            total += 1;
          }
  console.log(`\nSweep: ${total} HA-Snapshots, Lagen `
    + Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(", ")
    + "; gespeicherter Modus ohne Wirkung.");
}
