import assert from "node:assert/strict";
import test from "node:test";
import { homeView } from "../src/logic.js";

// HA-input -> UI state matrix (0.2.11 stateless round).
//
// Casa owns no house mode: Home is a pure function of the HA
// state it received (alarm panel, persons, contacts, derived
// exceptions, lights, settings) plus the clock. homeView() is
// exactly what main.jsx renders, so these tests emulate HA
// inputs and assert the rendered headline, primary action and
// cards without a browser. scripts/state_emulator.mjs prints
// the same derivation as a readable table.

const SETTINGS = {
  leave_lights: true, leave_heating: true, night_lights: true,
  arrive_lights: true, exc_motion: true, exc_contacts: true,
  exc_waste: true, app_links: true,
};

const CONTACT = { name: "Terrassentür", kind: "door", open: true };
const HINT = { id: "motion:front", kind: "motion",
               severity: "hint", title: "Bewegung · Haustür" };
const NEEDS_MOTION = { ...HINT, severity: "needs" };
const NEEDS_CONTACT = { id: "contact:terrace", kind: "contact",
  contact_kind: "door", severity: "needs",
  title: "Terrassentür offen" };
const NEEDS_ALARM = { id: "alarm", kind: "alarm",
  severity: "needs", title: "Alarm nicht verfügbar" };

// One HA state snapshot, as derive() in the backend emits it.
function haState({ alarm = "disarmed", target = null, home = true,
                   contactOpen = false, exceptions = [],
                   lightsOn = 3, settings = SETTINGS } = {}) {
  return {
    persons: [{ name: "Anna", home }, { name: "Ben", home: false }],
    alarm: alarm === null ? null
      : { state: alarm, target, delay: null, since: null },
    contacts: [{ ...CONTACT, open: contactOpen }],
    exceptions,
    lights_on: lightsOn,
    lights_total: 6,
    temp: 22.0,
    weather: { temp: 6.8, condition: "rainy" },
    waste: { label: "Papier", in_days: 2 },
    settings,
  };
}

// 2026-12-30 is a Wednesday, 2026-12-26 a Saturday.
const wed = (h, m = 0) => new Date(2026, 11, 30, h, m);
const sat = (h, m = 0) => new Date(2026, 11, 26, h, m);

const titles = (view) => view.cards.map((c) => c.title);
const classes = (view) => view.cards.map((c) => c.className);

// Golden cases: the combinations a household actually hits,
// including every external-change path (Ring schedule, alarm
// segment, automation) — the view must follow the panel alone.
const GOLDEN = [
  { name: "weekday noon, disarmed, home",
    at: wed(12), input: {},
    situation: "home", headline: ["Alles in Ordnung.", "Du bist zu Hause."],
    primary: "leave",
    cards: ["Verlassen", "Alarm", "Alles aus", "Nacht"],
    classes: ["primary", "", "", ""] },
  { name: "weekday noon, disarmed, nobody recognised",
    at: wed(12), input: { home: false },
    situation: "home", headline: ["Niemand erkannt.", "Alarm ist aus."],
    primary: "leave" },
  { name: "evening armed_home is home secured, not night",
    at: wed(20), input: { alarm: "armed_home" },
    situation: "home", headline: ["Alles in Ordnung.", "Du bist zu Hause."],
    primary: "leave", classes: ["primary", "active", "", ""] },
  { name: "23:30 armed_home (Ring schedule) is night",
    at: wed(23, 30), input: { alarm: "armed_home", home: false },
    situation: "night", headline: ["Gute Nacht.", "Haus ist ruhig."],
    primary: "lights",
    cards: ["Aufstehen", "Alarm", "Alles aus", "Verlassen"],
    classes: ["", "active", "primary", ""] },
  { name: "weekday 07:00 armed_home offers Aufstehen",
    at: wed(7), input: { alarm: "armed_home" },
    situation: "night", headline: ["Gute Nacht.", "Haus ist ruhig."],
    primary: "wake", classes: ["primary", "active", "", ""] },
  { name: "weekend 07:00 armed_home still sleep time",
    at: sat(7), input: { alarm: "armed_home" },
    situation: "night", primary: "lights" },
  { name: "weekend 10:00 armed_home is home again",
    at: sat(10), input: { alarm: "armed_home" },
    situation: "home", headline: ["Alles in Ordnung.", "Du bist zu Hause."],
    primary: "leave" },
  { name: "deep night disarmed (ventilating) re-arms via Nacht",
    at: wed(2), input: {},
    situation: "home", headline: ["Alarm ist aus.", "Nacht läuft."],
    primary: "night", classes: ["", "", "", "primary"] },
  { name: "morning schedule disarm ends the night by itself",
    at: wed(7, 45), input: {},
    situation: "home", headline: ["Alles in Ordnung.", "Du bist zu Hause."],
    primary: "leave",
    cards: ["Verlassen", "Alarm", "Alles aus", "Nacht"] },
  { name: "armed_away, nobody home",
    at: wed(12), input: { alarm: "armed_away", home: false },
    situation: "away",
    headline: ["Niemand zu Hause.", "Haus ist gesichert."],
    primary: "arrive",
    cards: ["Ankommen", "Alarm", "Nacht", "Alles aus"],
    classes: ["primary", "active", "", ""] },
  { name: "armed_away but someone recognised home",
    at: wed(12), input: { alarm: "armed_away" },
    situation: "away",
    headline: ["Jemand ist zu Hause.", "Alarm steht auf Abwesend."],
    primary: "arrive" },
  { name: "arming towards away is already away, never secured",
    at: wed(12), input: { alarm: "arming", target: "armed_away",
                          home: false },
    situation: "away",
    headline: ["Alarm wird scharf.", "Austrittszeit läuft."],
    primary: "arrive", classes: ["primary", "arming", "", ""] },
  { name: "arming towards home at 23:30 is not night yet",
    at: wed(23, 30), input: { alarm: "arming", target: "armed_home" },
    situation: "home",
    headline: ["Alarm wird scharf.", "Einen Moment."],
    primary: "night", classes: ["", "arming", "", "primary"] },
  { name: "entry delay outranks everything but triggered",
    at: wed(18), input: { alarm: "pending" },
    situation: "away",
    headline: ["Eingangszeit läuft.", "Alarm jetzt deaktivieren."],
    primary: "alarm", classes: ["", "arming primary", "", ""] },
  { name: "triggered alarm is the primary action",
    at: wed(2), input: { alarm: "triggered",
                          exceptions: [NEEDS_ALARM] },
    situation: "home",
    headline: ["Alarm ausgelöst.", "Bitte prüfen."],
    primary: "alarm", classes: ["", "primary", "", ""] },
  { name: "unavailable panel is an exception, never calm",
    at: wed(12), input: { alarm: "unavailable",
                           exceptions: [NEEDS_ALARM] },
    situation: "home", headline: ["Eine Sache", "braucht dich."],
    primary: "leave" },
  { name: "unknown panel, nobody recognised",
    at: wed(12), input: { alarm: "unknown", home: false,
                           exceptions: [NEEDS_ALARM] },
    situation: "home", headline: ["Eine Sache", "braucht dich."],
    primary: "leave" },
  { name: "disarming in the morning is a transition, not night",
    at: wed(7, 45), input: { alarm: "disarming" },
    situation: "home",
    headline: ["Alarm wird deaktiviert.", "Einen Moment."],
    primary: "leave" },
  { name: "armed_night at noon is night, Aufstehen primary",
    at: wed(12), input: { alarm: "armed_night", home: false },
    situation: "night", headline: ["Gute Nacht.", "Haus ist ruhig."],
    primary: "wake", classes: ["primary", "active", "", ""] },
  { name: "armed_custom_bypass at 23:00 is night",
    at: wed(23), input: { alarm: "armed_custom_bypass" },
    situation: "night", headline: ["Gute Nacht.", "Haus ist ruhig."],
    primary: "lights" },
  { name: "armed_custom_bypass in the evening is home",
    at: wed(20), input: { alarm: "armed_custom_bypass" },
    situation: "home", primary: "leave",
    classes: ["primary", "active", "", ""] },
  { name: "fresh open contact is named before it is an exception",
    at: wed(12), input: { contactOpen: true },
    situation: "home",
    headline: ["Terrassentür ist offen.", "Bitte schließen."],
    primary: "leave" },
  { name: "old open contact is a needs exception",
    at: wed(12), input: { contactOpen: true,
                           exceptions: [NEEDS_CONTACT] },
    situation: "home", headline: ["Eine Sache", "braucht dich."],
    primary: "leave" },
  { name: "motion hint at home keeps the calm headline",
    at: wed(12), input: { exceptions: [HINT] },
    situation: "home", headline: ["Alles in Ordnung.", "Du bist zu Hause."],
    primary: "leave" },
  { name: "motion while away needs attention",
    at: wed(12), input: { alarm: "armed_away", home: false,
                           exceptions: [NEEDS_MOTION] },
    situation: "away", headline: ["Eine Sache", "braucht dich."],
    primary: "arrive" },
  { name: "needs exception outranks fresh open contact",
    at: wed(12), input: { contactOpen: true,
                           exceptions: [NEEDS_MOTION] },
    situation: "home", headline: ["Eine Sache", "braucht dich."],
    primary: "leave" },
  { name: "two needs exceptions are counted",
    at: wed(12), input: { exceptions: [NEEDS_MOTION, NEEDS_CONTACT],
                           contactOpen: true },
    situation: "home", headline: ["2 Dinge", "brauchen dich."],
    primary: "leave" },
  { name: "open contact exception while away",
    at: wed(12), input: { alarm: "armed_away", home: false,
                           contactOpen: true,
                           exceptions: [NEEDS_CONTACT] },
    situation: "away", headline: ["Eine Sache", "braucht dich."],
    primary: "arrive", classes: ["primary", "active", "", ""] },
  { name: "open contact at night is named, lights stay primary",
    at: wed(23, 30), input: { alarm: "armed_home",
                               contactOpen: true },
    situation: "night",
    headline: ["Terrassentür ist offen.", "Bitte schließen."],
    primary: "lights" },
  { name: "no alarm panel in HA",
    at: wed(12), input: { alarm: null },
    situation: "home", headline: ["Alles in Ordnung.", "Du bist zu Hause."],
    primary: "leave", classes: ["primary", "", "", ""] },
];

test("golden HA-input matrix: headline, primary, cards", () => {
  for (const c of GOLDEN) {
    const view = homeView(haState(c.input), c.at);
    assert.equal(view.situation, c.situation, c.name);
    if (c.headline) assert.deepEqual(view.headline, c.headline, c.name);
    assert.equal(view.primary, c.primary, c.name);
    if (c.cards) assert.deepEqual(titles(view), c.cards, c.name);
    if (c.classes) assert.deepEqual(classes(view), c.classes, c.name);
    // Exactly the primary card carries the white highlight.
    const highlighted = view.cards.filter(
      (card) => card.className.split(" ").includes("primary"));
    assert.deepEqual(highlighted.map((card) => card.key),
                     [c.primary], c.name);
  }
});

test("card subtitles follow HA inputs and settings only", () => {
  const open = homeView(haState({ contactOpen: true }), wed(12));
  assert.equal(open.cards[0].sub, "Erst Terrassentür schließen");
  assert.equal(open.summary, null); // fresh: row comes from open
  assert.equal(open.open.length, 1);

  const hint = homeView(haState({ exceptions: [HINT] }), wed(12));
  assert.equal(hint.summary.severity, "hint");
  assert.equal(hint.summary.worst, HINT);
  const needs = homeView(
    haState({ exceptions: [HINT, NEEDS_CONTACT] }), wed(12));
  assert.equal(needs.summary.severity, "needs");
  assert.equal(needs.summary.worst, NEEDS_CONTACT);
  assert.equal(needs.summary.count, 2);

  const lean = homeView(haState({ settings: {
    ...SETTINGS, leave_lights: false, leave_heating: false,
    night_lights: false, arrive_lights: false } }), wed(12));
  assert.equal(lean.cards[0].sub, "Alarm scharf");
  assert.equal(lean.cards[3].sub, "Alarm Zuhause");

  const noPanel = homeView(haState({ alarm: null }), wed(12));
  assert.equal(noPanel.cards[1].sub, "Status unbekannt");
  assert.equal(noPanel.cards[0].sub, "Licht aus, Heizung 20°");

  const dark = homeView(haState({ lightsOn: 0 }), wed(12));
  assert.equal(dark.cards[2].title, "Alles an");
  assert.equal(dark.cards[2].sub, "Alle 6 Lampen aus");
});

// Exhaustive sweep: every alarm state x time x presence x
// contact x exception severity. Invariants, not snapshots —
// a new alarm state or time rule must keep all of them.
const ALARMS = [
  ["disarmed", null], ["armed_home", null], ["armed_away", null],
  ["armed_night", null], ["armed_custom_bypass", null],
  ["arming", "armed_home"], ["arming", "armed_away"],
  ["arming", null], ["pending", null], ["disarming", null],
  ["triggered", null], ["unavailable", null], ["unknown", null],
  [null, null],
];
const TIMES = [wed(2), wed(7, 45), wed(12), wed(20), wed(23, 30),
               sat(7), sat(10)];
const EXCEPTION_SETS = [[], [HINT], [NEEDS_MOTION]];
const CARD_KEYS = {
  away: ["arrive", "alarm", "night", "lights"],
  night: ["wake", "alarm", "lights", "leave"],
  home: ["leave", "alarm", "lights", "night"],
};

function expectedSituation(alarm, target, date) {
  if (alarm === "armed_away" || alarm === "pending"
      || (alarm === "arming" && target === "armed_away"))
    return "away";
  const hour = date.getHours() + date.getMinutes() / 60;
  if (alarm === "armed_night"
      || (["armed_home", "armed_custom_bypass"].includes(alarm)
          && (hour >= 22 || hour < 9)))
    return "night";
  return "home";
}

test("exhaustive matrix invariants, no own mode state", () => {
  let checked = 0;
  for (const [alarm, target] of ALARMS)
    for (const at of TIMES)
      for (const home of [true, false])
        for (const contactOpen of [false, true])
          for (const exceptions of EXCEPTION_SETS) {
            const input = haState({ alarm, target, home,
                                    contactOpen, exceptions });
            const before = JSON.stringify(input);
            const view = homeView(input, at);
            const label = `${alarm}/${target} ${at} home=${home} `
              + `open=${contactOpen} exc=${exceptions.length}`;
            checked += 1;

            // Pure derivation: input untouched, repeat identical,
            // and a stored mode (older Casa) changes nothing.
            assert.equal(JSON.stringify(input), before, label);
            assert.deepEqual(homeView(input, at), view, label);
            assert.deepEqual(
              homeView({ ...input, mode: "night",
                         mode_since: "2026-12-31T00:00:00Z" }, at),
              view, label);
            assert.ok(!("mode" in view) && !("mode_since" in view),
                      label);

            assert.equal(view.situation,
                         expectedSituation(alarm, target, at), label);
            assert.deepEqual(view.cards.map((c) => c.key),
                             CARD_KEYS[view.situation], label);
            assert.equal(new Set(titles(view)).size, 4, label);
            const highlighted = view.cards.filter(
              (c) => c.className.split(" ").includes("primary"));
            assert.deepEqual(highlighted.map((c) => c.key),
                             [view.primary], label);

            // Alarm card colour follows the panel alone.
            const alarmCard = view.cards.find((c) => c.key === "alarm");
            const tokens = alarmCard.className.split(" ")
              .filter((t) => t && t !== "primary");
            assert.deepEqual(tokens,
              alarm?.startsWith("armed") ? ["active"]
              : ["arming", "pending"].includes(alarm) ? ["arming"]
              : [], label);

            // Headline precedence: transitions, then needs
            // exceptions, then a fresh open contact.
            const needs = exceptions.filter(
              (e) => e.severity === "needs").length;
            if (alarm === "triggered")
              assert.equal(view.headline[0], "Alarm ausgelöst.", label);
            else if (alarm === "pending")
              assert.equal(view.headline[0], "Eingangszeit läuft.",
                           label);
            else if (alarm === "arming")
              assert.equal(view.headline[0], "Alarm wird scharf.",
                           label);
            else if (alarm === "disarming")
              assert.equal(view.headline[0],
                           "Alarm wird deaktiviert.", label);
            else if (needs)
              assert.match(view.headline[1], /brauch/, label);
            else if (contactOpen)
              assert.equal(view.headline[0],
                           "Terrassentür ist offen.", label);

            // Calm security claims only while really armed.
            const text = view.headline.join(" ");
            if (/gesichert|ruhig/.test(text))
              assert.ok(alarm?.startsWith("armed"), label);
            if (view.primary === "alarm")
              assert.ok(["triggered", "pending"].includes(alarm),
                        label);
            if (view.situation === "away" && alarm === "armed_away"
                && !needs && !contactOpen)
              assert.equal(view.primary, "arrive", label);
          }
  assert.equal(checked, ALARMS.length * TIMES.length * 2 * 2
               * EXCEPTION_SETS.length);
});

// Emulator sequence: one household day driven only by external
// HA changes (Ring schedule, segment, leaving, motion, entry).
// No Casa action and no stored mode between steps.
test("emulated day: UI follows external HA changes alone", () => {
  const steps = [
    ["evening at home", wed(20), { alarm: "disarmed" },
     "home", "Alles in Ordnung.", "leave"],
    ["Ring schedule arms home 23:30", wed(23, 30),
     { alarm: "armed_home" }, "night", "Gute Nacht.", "lights"],
    ["deep night, still armed", wed(2),
     { alarm: "armed_home", home: false },
     "night", "Gute Nacht.", "lights"],
    ["disarm to ventilate", wed(2, 10), { alarm: "disarmed" },
     "home", "Alarm ist aus.", "night"],
    ["re-arm via segment", wed(2, 20), { alarm: "armed_home" },
     "night", "Gute Nacht.", "lights"],
    ["schedule disarms in the morning", wed(7, 45),
     { alarm: "disarmed" }, "home", "Alles in Ordnung.", "leave"],
    ["leaving: exit delay", wed(8, 5),
     { alarm: "arming", target: "armed_away", home: false },
     "away", "Alarm wird scharf.", "arrive"],
    ["away and secured", wed(8, 6),
     { alarm: "armed_away", home: false },
     "away", "Niemand zu Hause.", "arrive"],
    ["motion while away", wed(10),
     { alarm: "armed_away", home: false,
       exceptions: [NEEDS_MOTION] },
     "away", "Eine Sache", "arrive"],
    ["returning: entry delay", wed(18), { alarm: "pending" },
     "away", "Eingangszeit läuft.", "alarm"],
    ["disarmed on arrival", wed(18, 1), { alarm: "disarmed" },
     "home", "Alles in Ordnung.", "leave"],
  ];
  for (const [name, at, input, situation, headline, primary]
       of steps) {
    const view = homeView(haState(input), at);
    assert.equal(view.situation, situation, name);
    assert.equal(view.headline[0], headline, name);
    assert.equal(view.primary, primary, name);
  }
});
