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

test("headlines per mode and exceptions", () => {
  const base = { persons: [{ home: true }], exceptions: [] };
  assert.deepEqual(headline({ ...base, mode: "home" }),
    ["Alles in Ordnung.", "Du bist zu Hause."]);
  assert.deepEqual(headline({ ...base, mode: "away" }),
    ["Niemand zu Hause.", "Haus ist gesichert."]);
  assert.deepEqual(
    headline({ ...base, mode: "home", exceptions: [{}, {}] }),
    ["2 Dinge", "brauchen dich."]);
});

test("checklist flags open contacts", () => {
  const rows = checklist({ contacts: [{ name: "Küchenfenster", open: true }],
                           lights_on: 3 });
  assert.equal(rows[0].state, "Offen");
  assert.match(rows[0].title, /Küchenfenster/);
});
