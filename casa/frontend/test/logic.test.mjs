import assert from "node:assert/strict";
import test from "node:test";
import { agoLabel, checklist, fmtTemp, headline, pollInterval }
  from "../src/logic.js";

test("polling fallback intervals", () => {
  assert.equal(pollInterval(true), 60000);
  assert.equal(pollInterval(false), 5000);
});

test("german temp format", () => {
  assert.equal(fmtTemp(22), "22,0°");
  assert.equal(fmtTemp(null), null);
});

test("ago labels", () => {
  const now = Date.parse("2026-12-30T15:30:00Z");
  assert.equal(agoLabel("2026-12-30T15:28:00Z", now), "vor 2 Min.");
  assert.equal(agoLabel("2026-12-30T13:30:00Z", now), "vor 2 Std.");
});

test("headlines per derived situation and exceptions", () => {
  const noon = new Date(2026, 11, 31, 12).getTime();
  const base = { persons: [{ home: true }], exceptions: [],
                 contacts: [] };
  assert.deepEqual(headline({ ...base,
    alarm: { state: "disarmed" } }, noon),
    ["Alles in Ordnung.", "Du bist zu Hause."]);
  assert.deepEqual(headline({ ...base, persons: [{ home: false }],
    alarm: { state: "armed_away" } }, noon),
    ["Niemand zu Hause.", "Haus ist gesichert."]);
  assert.deepEqual(
    headline({ ...base, alarm: { state: "disarmed" },
               exceptions: [{}, {}] }, noon),
    ["2 Dinge", "brauchen dich."]);
});

test("checklist flags open contacts", () => {
  const rows = checklist({ contacts: [{ name: "Küchenfenster", open: true }],
                           lights_on: 3 });
  assert.equal(rows[0].state, "Offen");
  assert.match(rows[0].title, /Küchenfenster/);
});

import { alarmRejectToast, lightsAction, openLabel }
  from "../src/logic.js";

test("open door is named, checklist says Tür not Fenster", () => {
  const state = { persons: [{ home: true }], exceptions: [],
    contacts: [{ name: "Terrassentür", kind: "door", open: true }],
    lights_on: 1 };
  assert.equal(openLabel(state), "Terrassentür offen");
  assert.deepEqual(headline(state),
    ["Terrassentür ist offen.", "Bitte schließen."]);
  const rows = checklist(state);
  assert.equal(rows[0].icon, "door");
  assert.match(rows[0].sub, /^Tür /);
});

test("lights action toggles with count", () => {
  assert.deepEqual(lightsAction({ lights_on: 3, lights_total: 6 }),
    { title: "Alles aus", action: "all_off", sub: "3 von 6 Lampen an" });
  assert.deepEqual(lightsAction({ lights_on: 0, lights_total: 6 }),
    { title: "Alles an", action: "all_on", sub: "Alle 6 Lampen aus" });
});

test("alarm rejection toast names reason", () => {
  const state = { alarm: { state: "disarmed" },
    contacts: [{ name: "Terrassentür", kind: "door", open: true }] };
  assert.equal(alarmRejectToast(state, "armed_away"),
    "Alarm bleibt Aus: Terrassentür offen");
  assert.equal(alarmRejectToast(
    { alarm: { state: "armed_away" }, contacts: [] }, "armed_away"), "");
});

import { navBack, navCurrent, navPush } from "../src/logic.js";

test("back stack: camera detail returns to overview, not home", () => {
  let stack = navPush([], "cameras");
  stack = navPush(stack, "camera", { entity_id: "camera.x" });
  assert.equal(navCurrent(stack).screen, "camera");
  stack = navBack(stack);
  assert.equal(navCurrent(stack).screen, "cameras");
  stack = navBack(stack);
  assert.equal(navCurrent(stack).screen, "home");
});

test("back stack: exception -> camera -> exception, home resets", () => {
  let stack = navPush([], "exception", { id: "motion-1" });
  stack = navPush(stack, "camera", { entity_id: "camera.x" });
  assert.equal(navCurrent(navBack(stack)).screen, "exception");
  assert.deepEqual(navPush(stack, "home"), []);
});

import { livePill, motionLabel } from "../src/logic.js";

test("motion label honest when unknown", () => {
  assert.equal(motionLabel({ last_motion: null }), "Bewegung unbekannt");
  assert.match(motionLabel({ last_motion: new Date().toISOString() }),
    /^Bewegung /);
});

test("live pill states", () => {
  assert.equal(livePill("live"), "LIVE");
  assert.equal(livePill("connecting"), "VERBINDE …");
  assert.equal(livePill("failed"), "SNAPSHOT");
});

import { subline, weatherLabel } from "../src/logic.js";

test("subline has no alarm/lamp duplicates, only unique facts", () => {
  const state = { temp: 22, lights_on: 5,
    alarm: { state: "disarmed" },
    contacts: [{ name: "Terrassentür", kind: "door", open: true }] };
  assert.equal(subline({ ...state, weather: { temp: 7.7, condition: "rainy" } }),
    "22,0° drinnen · Draußen 7,7° · Regen");
  // Away-since comes from the panel, not a stored mode.
  assert.match(subline({ ...state,
    alarm: { state: "armed_away", since: "2026-12-30T10:40:00Z" } }),
    /^Seit \d{2}:\d{2} · 22,0° drinnen$/);
  assert.equal(subline({ temp: null }), "");
});

test("weather label is German, unknown condition omitted", () => {
  assert.equal(weatherLabel({ temp: 7.7, condition: "rainy" }),
    "Draußen 7,7° · Regen");
  assert.equal(weatherLabel({ temp: 7.7, condition: "exceptional" }),
    "Draußen 7,7°");
  assert.equal(weatherLabel(null), "");
});

import { exceptionSummary } from "../src/logic.js";

test("hint motion does not change headline, summary picks worst", () => {
  const hint = { kind: "motion", severity: "hint", title: "Bewegung" };
  const needs = { kind: "contact", severity: "needs", title: "Tür offen" };
  const base = { persons: [{ home: true }], contacts: [],
                 alarm: { state: "disarmed" } };
  const noon = new Date(2026, 11, 31, 12).getTime();
  assert.deepEqual(headline({ ...base, exceptions: [hint] }, noon),
    ["Alles in Ordnung.", "Du bist zu Hause."]);
  assert.equal(exceptionSummary({ exceptions: [hint] }).severity, "hint");
  const sum = exceptionSummary({ exceptions: [hint, needs] });
  assert.equal(sum.worst, needs);
  assert.equal(sum.count, 2);
  assert.equal(exceptionSummary({ exceptions: [] }), null);
});

import { appPanels, selectedAppLinks, unselectedAppPanels,
         MAX_APP_LINKS } from "../src/logic.js";

test("app panels are generic existing HA apps, Casa excluded", () => {
  const panels = {
    a1_light: { url_path: "a1_light", title: "Licht App",
                component_name: "app", icon: "mdi:lightbulb-outline",
                config: { addon: "a1_light" } },
    b2_heat: { url_path: "b2_heat", title: "Heizung App",
               component_name: "app", icon: "mdi:home-thermometer-outline",
               config: { addon: "b2_heat" } },
    c3_casa: { url_path: "c3_casa", title: "Casa",
               component_name: "app", config: { addon: "c3_casa" } },
    lovelace: { url_path: "lovelace", title: "Übersicht",
                component_name: "lovelace" },
  };
  assert.deepEqual(appPanels(panels).map((p) => [p.path, p.icon]),
    [["b2_heat", "thermo"], ["a1_light", "bulb"]]);
  // app name is fixed (panel title, edited name ignored),
  // description is editable, blank falls back to the default,
  // vanished panels drop out, selection capped at max
  const selected = [
    { path: "a1_light", title: "Licht", sub: "Räume steuern" },
    { path: "gone", title: "Alt", sub: "" },
    { path: "b2_heat", title: "", sub: "" },
    { path: "b2_heat", title: "Extra", sub: "" },
  ];
  assert.equal(MAX_APP_LINKS, 2);
  assert.deepEqual(selectedAppLinks(panels, selected), [
    { path: "a1_light", title: "Licht App", sub: "Räume steuern",
      icon: "bulb" },
  ]);
  // picker offers only apps that are not already selected
  assert.deepEqual(
    unselectedAppPanels(panels, [{ path: "a1_light" }])
      .map((p) => p.path),
    ["b2_heat"]);
  assert.deepEqual(unselectedAppPanels(panels,
    [{ path: "a1_light" }, { path: "b2_heat" }]), []);
  assert.deepEqual(selectedAppLinks(panels,
    [{ path: "b2_heat", title: "", sub: "" }]),
    [{ path: "b2_heat", title: "Heizung App", sub: "App öffnen",
       icon: "thermo" }]);
});

import { wasteSlot } from "../src/logic.js";

test("waste has own slot under exceptions, links stay footer", () => {
  const base = { settings: { exc_waste: true } };
  assert.deepEqual(
    wasteSlot({ ...base, waste: { label: "Papier", in_days: 2 } }),
    { title: "Papier", sub: "Abholung in 2 Tagen", urgent: false });
  assert.deepEqual(
    wasteSlot({ ...base, waste: { label: "Papier", in_days: 1 } }),
    { title: "Papier", sub: "Abholung morgen", urgent: true });
  assert.equal(wasteSlot({ settings: { exc_waste: false },
    waste: { label: "Papier", in_days: 1 } }), null);
  assert.equal(wasteSlot({ ...base, waste: null }), null);
});

import { updatesCount } from "../src/logic.js";

test("updates icon count only when updates exist", () => {
  assert.equal(updatesCount({ updates: 3 }), 3);
  assert.equal(updatesCount({ updates: 0 }), 0);
  assert.equal(updatesCount({}), 0);
  assert.equal(updatesCount({ updates: -2 }), 0);
});

import { actionSub, isStale, personsHome } from "../src/logic.js";

test("headline truth in away/night, triggered first", () => {
  const base = { persons: [{ home: false }], exceptions: [],
                 contacts: [] };
  const at = (h, m = 0) => new Date(2026, 11, 31, h, m).getTime();
  // Away is the armed_away panel; someone recognised home while
  // armed away is named, not hidden behind "gesichert".
  assert.deepEqual(headline({ ...base,
    alarm: { state: "armed_away" } }, at(12)),
    ["Niemand zu Hause.", "Haus ist gesichert."]);
  assert.deepEqual(headline({ ...base, persons: [{ home: true }],
    alarm: { state: "armed_away" } }, at(12)),
    ["Jemand ist zu Hause.", "Alarm steht auf Abwesend."]);
  // Night is armed_home in the night window.
  assert.deepEqual(headline({ ...base,
    alarm: { state: "armed_home" } }, at(23, 30)),
    ["Gute Nacht.", "Haus ist ruhig."]);
  assert.deepEqual(headline({ ...base,
    alarm: { state: "triggered" } }, at(2)),
    ["Alarm ausgelöst.", "Bitte prüfen."]);
  assert.deepEqual(headline({ ...base,
    alarm: { state: "armed_away" },
    exceptions: [{ severity: "needs" }] }, at(12)),
    ["Eine Sache", "braucht dich."]);
  assert.deepEqual(headline({ ...base,
    alarm: { state: "armed_home" },
    contacts: [{ name: "Terrassentür", kind: "door", open: true }] },
    at(23, 30)),
    ["Terrassentür ist offen.", "Bitte schließen."]);
  // Morning disarm (Ring schedule) ends the night by itself:
  // no Aufstehen, no "Nachtmodus läuft" left behind.
  assert.deepEqual(headline({ ...base, persons: [{ home: true }],
    alarm: { state: "disarmed" } }, at(7, 45)),
    ["Alles in Ordnung.", "Du bist zu Hause."]);
  // Deep night, alarm off (ventilating): honest, Nacht re-arms.
  assert.deepEqual(headline({ ...base, persons: [{ home: true }],
    alarm: { state: "disarmed" } }, at(2)),
    ["Alarm ist aus.", "Nacht läuft."]);
  // Armed home in the evening is home, secured — not night.
  assert.deepEqual(headline({ ...base, persons: [{ home: true }],
    alarm: { state: "armed_home" } }, at(20)),
    ["Alles in Ordnung.", "Du bist zu Hause."]);
  // Nobody recognised is a hint, never a fact.
  assert.deepEqual(headline({ ...base,
    alarm: { state: "disarmed" } }, at(12)),
    ["Niemand erkannt.", "Alarm ist aus."]);
});

test("honest action subs, partner guard, stale", () => {
  const state = { settings: { leave_lights: false,
    leave_heating: true, arrive_lights: true },
    alarm: { state: "disarmed" },
    persons: [{ name: "Anna", home: true }, { name: "Ben", home: false }] };
  assert.equal(actionSub(state, "leave"), "Alarm scharf, Heizung 20°");
  assert.equal(actionSub(state, "wake"), "Alarm aus");
  assert.equal(actionSub({ settings: {}, alarm: null }, "night"),
    "Keine Schritte aktiv");
  assert.deepEqual(personsHome(state).map((p) => p.name), ["Anna"]);
  assert.equal(isStale(true, 0, 10 ** 12), false);
  assert.equal(isStale(false, 1000, 1000 + 91000), true);
  assert.equal(isStale(false, 1000, 1000 + 1000), false);
});

import { alarmDelayLeft, alarmLabel, alarmProgress, countdownLabel }
  from "../src/logic.js";

test("arming countdown and button progress from reported delay", () => {
  const since = "2026-12-31T00:00:00Z";
  const alarm = { state: "arming", target: "armed_away",
                  delay: 30, since };
  const now = Date.parse(since) + 12000;
  assert.equal(alarmDelayLeft(alarm, now), 18);
  // A since in the future (clock skew) never inflates the delay.
  assert.equal(alarmDelayLeft(alarm, Date.parse(since) - 86400000), 30);
  assert.equal(alarmProgress(alarm, now), 0.4);
  assert.equal(countdownLabel(18), "0:18");
  assert.equal(alarmLabel(alarm, now), "Wird scharf · Abwesend · 0:18");
  assert.deepEqual(
    headline({ persons: [], exceptions: [], contacts: [],
               alarm }, now),
    ["Alarm wird scharf.", "Noch 0:18 Austrittszeit."]);
});

test("arming without reported delay invents no seconds", () => {
  const alarm = { state: "arming", target: "armed_away", delay: null,
                  since: "2026-12-31T00:00:00Z" };
  assert.equal(alarmDelayLeft(alarm), null);
  assert.equal(alarmProgress(alarm), null);
  assert.equal(alarmLabel(alarm), "Wird scharf · Abwesend");
});

test("pending is entry delay, disarming is honest", () => {
  const base = { persons: [], exceptions: [], contacts: [] };
  assert.deepEqual(
    headline({ ...base, alarm: { state: "pending", delay: null } }),
    ["Eingangszeit läuft.", "Alarm jetzt deaktivieren."]);
  assert.deepEqual(
    headline({ ...base, alarm: { state: "disarming" } }),
    ["Alarm wird deaktiviert.", "Einen Moment."]);
  assert.equal(alarmLabel({ state: "pending" }), "Eingangszeit läuft");
});

import { primaryAction, situation } from "../src/logic.js";

test("primary action follows situation and time, positions stable", () => {
  const home = { alarm: { state: "disarmed" } };
  const wed = (h, m = 0) => new Date(2026, 11, 30, h, m);
  const sat = (h) => new Date(2026, 11, 26, h);
  assert.equal(primaryAction(home, wed(0, 49)), "night");
  assert.equal(primaryAction(home, wed(7)), "leave");
  assert.equal(primaryAction(home, wed(20)), "leave");
  assert.equal(primaryAction(home, wed(22, 30)), "night");
  assert.equal(primaryAction(home, sat(7)), "night");
  assert.equal(primaryAction(home, sat(10)), "leave");
  // Away/night derive from the panel, not a stored mode.
  assert.equal(primaryAction(
    { alarm: { state: "armed_away" } }, wed(1)), "arrive");
  assert.equal(primaryAction(
    { alarm: { state: "armed_home" } }, wed(7)), "wake");
  assert.equal(primaryAction(
    { alarm: { state: "armed_home" } }, wed(2)), "lights");
  // Morning disarm: straight back to the day action.
  assert.equal(primaryAction(home, wed(7, 45)), "leave");
  assert.equal(primaryAction({ ...home,
    alarm: { state: "triggered" } }, wed(7)), "alarm");
});

test("situation derives from alarm, persons and time only", () => {
  const at = (h) => new Date(2026, 11, 31, h);
  assert.equal(situation({ alarm: { state: "armed_away" } }, at(12)),
    "away");
  assert.equal(situation({ alarm: { state: "pending" } }, at(18)),
    "away");
  assert.equal(situation({ alarm: { state: "armed_home" } }, at(23)),
    "night");
  assert.equal(situation({ alarm: { state: "armed_home" } }, at(7)),
    "night");
  assert.equal(situation({ alarm: { state: "armed_home" } }, at(20)),
    "home");
  assert.equal(situation({ alarm: { state: "disarmed" } }, at(2)),
    "home");
  assert.equal(situation({ alarm: { state: "disarmed" } }, at(7)),
    "home");
  assert.equal(situation({}, at(12)), "home");
});

import { alarmIntent, reconcileAlarmIntent } from "../src/logic.js";

test("stale alarm state never bounces intent back", () => {
  const t0 = 1000000;
  const intent = alarmIntent("armed_home", t0);
  const stale = { alarm: { state: "disarmed", name: "Ring" },
                  lights_on: 2 };
  const rec = reconcileAlarmIntent(stale, intent, t0 + 1500);
  assert.equal(rec.state.alarm.state, "arming");
  assert.equal(rec.state.alarm.target, "armed_home");
  assert.equal(rec.state.lights_on, 2); // other fields stay fresh
  assert.equal(rec.intent, intent);
  // Panel confirms: real state wins, intent clears.
  const done = reconcileAlarmIntent(
    { alarm: { state: "armed_home" } }, intent, t0 + 3000);
  assert.equal(done.intent, null);
  assert.equal(done.state.alarm.state, "armed_home");
});

test("intent deadline rolls back, triggered never hidden", () => {
  const t0 = 1000000;
  const intent = alarmIntent("armed_home", t0);
  const late = reconcileAlarmIntent(
    { alarm: { state: "disarmed" } }, intent, t0 + 12000);
  assert.equal(late.timedOut, true);
  assert.equal(late.state.alarm.state, "disarmed");
  const trig = reconcileAlarmIntent(
    { alarm: { state: "triggered" } }, intent, t0 + 100);
  assert.equal(trig.failed, true);
  assert.equal(trig.state.alarm.state, "triggered");
  // Disarm intent shows disarming, arming-away transition confirms.
  const dis = reconcileAlarmIntent({ alarm: { state: "armed_home" } },
    alarmIntent("disarmed", t0), t0 + 100);
  assert.equal(dis.state.alarm.state, "disarming");
  const away = reconcileAlarmIntent(
    { alarm: { state: "arming", target: "armed_away" } },
    alarmIntent("armed_away", t0), t0 + 100);
  assert.equal(away.intent, null);
});

import { alarmCardClass, alarmTargetForAction } from "../src/logic.js";

test("alarm intent is the action core, no toggle", () => {
  assert.equal(alarmTargetForAction(
    { alarm: { state: "disarmed" } }, "wake"), null);
  assert.equal(alarmTargetForAction(
    { alarm: { state: "armed_home" } }, "wake"), "disarmed");
  assert.equal(alarmTargetForAction(
    { alarm: { state: "armed_home" } }, "night"), null);
  assert.equal(alarmTargetForAction(
    { alarm: { state: "disarmed" } }, "leave"), "armed_away");
  assert.equal(alarmTargetForAction({ alarm: null }, "leave"), null);
});

test("alarm card green whenever armed, any situation or path", () => {
  for (const st of ["armed_home", "armed_away", "armed_night",
                    "armed_custom_bypass"])
    assert.equal(alarmCardClass({ state: st }), "active", st);
  assert.equal(alarmCardClass({ state: "arming" }), "arming");
  assert.equal(alarmCardClass({ state: "pending" }), "arming");
  assert.equal(alarmCardClass({ state: "disarmed" }), "");
  assert.equal(alarmCardClass(null), "");
});
