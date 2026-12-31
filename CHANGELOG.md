# Changelog

## 0.2.12

- Presence grace no longer overrides an away panel. Just
  after leaving, both phones can still be inside the
  sleeping-phone grace window while the alarm is already
  armed away (or arming towards away); Casa painted them
  green and claimed someone was home. While armed/arming
  away, recently-away persons now read as away, so the
  headline says nobody is home and the house is secured.
  A person Home Assistant actually reports home still
  counts and is named as before.

## 0.2.11

- Stateless: Casa no longer owns a house mode. The situation
  (Zuhause/Abwesend/Nacht) is derived from the current HA
  alarm state, the persons and the time of day — armed_away
  is Abwesend, armed_home in the night window (22–09) is
  Nacht, everything else is Zuhause. A Ring schedule or
  automation disarming in the morning ends the night by
  itself; no "Aufstehen / Alarm aus" is left behind, and no
  stored mode can drift against the panel. The HA helper
  lookup is gone, a mode stored by older versions is purged
  from the state file, and only preferences (settings, app
  links, dismissed exceptions) persist. The alarm step is
  the core of every house action and lost its settings
  toggle; light/heating steps stay optional. Motion while
  armed needs attention, disarmed at home it stays a hint;
  nobody recognised is said as such, never as fact.

- The stateless derivation is now pinned by an explicit
  HA-input state matrix: backend tests sweep alarm × presence
  × contact × motion through `derive()`, frontend tests sweep
  alarm × time × presence × contact × exception severity
  through `homeView()` — the exact headline/primary/cards
  model Home renders — including an emulated day of external
  changes and the proof that a stored mode changes nothing.
  `scripts/state_emulator.mjs` prints the same derivation
  without a browser.

- Home alarm card is green whenever the panel is armed,
  regardless of situation or whether it was armed via Nacht,
  Verlassen or the Alarm segment. Before, arming via the
  Alarm screen left the card grey with only "Scharf ·
  Zuhause" text. Arming/entry delay stays orange.

## 0.2.10

- Alarm intent reconciliation: tapping Zuhause/Inaktiv/Abwesend
  paints an honest pending transition (the target button
  pulses smoothly until the panel confirms, then settles into
  the stable colour — no spinner)
  and stale panel states inside the confirmation window can no
  longer bounce the segment back. The backend polls for panel
  confirmation (8 s) instead of reading one stale state right
  after the call; only on deadline does Casa roll back to the
  real state with a reason toast. Latest intent wins, a
  triggered alarm is never hidden.

## 0.2.9

- Context primary action: card positions stay stable, the white
  highlight follows the time of day — Nacht from 22:00 (weekend
  until 09:00), Verlassen by day, Ankommen while away, Aufstehen
  in the morning; a triggered alarm outranks the clock.

## 0.2.8

- Home without the duplicate Casa title: content moves up,
  header icons stay top-right.
- Alarm screen: clean Inaktiv / Zuhause / Abwesend segment
  replaces the lone Alarm-aus button; rejection toast unchanged.
- Alarm transitions handled honestly: Zuhause and Inaktiv are
  immediate, Abwesend runs the exit delay as progress in the
  button itself (pulsing button, fill, countdown when the panel
  reports a delay; indeterminate when it does not — no invented
  seconds), Inaktiv cancels during the delay, and the headline
  never claims "gesichert" while arming. Entry delay
  (`pending`) and `disarming` are labelled as what they are.

## 0.2.7

- Blind-test truth round, clean and quiet: the house mode only
  changes when the alarm really took the state (alarm step first,
  rejection keeps the mode and runs nothing else), and the
  headline tells the truth in every mode — triggered alarm and
  exceptions outrank the calm sentence, "gesichert/ruhig" only
  when the panel is armed.
- Partner guard: Verlassen names who is still home and offers
  "Nur ich gehe" instead of arming away over them.
- Alarm screen has "Alarm aus" whenever the panel is armed or
  triggered; no hardcoded "Verbunden/Ring Protect" reassurance.
- Motion hints can be erledigt right on Home; tapping opens the
  detail with camera, erledigt and 1 Std. stumm.
- Honest settings: every mode step (alarm/light/heating) has its
  own toggle, action subtitles and checklist only promise steps
  that are on, no heating claim without a heating step.
- Stale state looks stale: "Stand unbekannt" with last-seen time
  and reconnect, actions disabled instead of fake calm.
- Waste, siren and chirps are discovered live (calendar/switch
  entities), not mock-only; "Alles an" at night dims to 25 %.

## 0.2.6

- Home Fit A at the real 402x722 iframe size: no captions
  (AKTIONEN / HINWEISE / MEHR STEUERN), horizontal action
  cards (icon left, text right), exception/hint and waste in
  one grouped list, app links as two pills side by side.
  The tightest state (hint + waste + two app links) fits
  without scrolling and with whitespace to spare; the
  headline stays large.
- HA updates in the header: a download icon with an orange
  count badge appears only when update.* entities report an
  available update (state "on"; current/skipped stay hidden)
  and opens Home Assistant's own updates page. Casa shows,
  HA installs — no own update screen.

## 0.2.5

- Fix app-links test import so CI pytest passes.

## 0.2.4

- Generic app-link slot: "Mehr steuern" footer rows on Home in
  every house mode (variant C), linking to existing Home
  Assistant app panels. Nothing app-specific is hardcoded:
  Settings is an iOS-style list: a toggle (off = that row
  only), entries with a red minus, and a green plus row that
  opens a picker with the app panels HA actually has; up to
  two can be added. The app name is the panel title and stays
  fixed, only the short description is editable (default
  "App öffnen"). Panel paths are discovered
  from HA's panel registry in the parent frame — installed
  slugs carry a repository hash — with no extra Supervisor
  permission. A selected app that disappears shows no row.
- Papier/waste gets its own slot directly under the exceptions
  on Home ("Abholung heute/morgen/in X Tagen") instead of an
  exception hint or a tiny footer line; the app links stay the
  footer below it. Settings keeps the toggle under
  "Ausnahmen & Abholung"; app links are the last settings
  section.

## 0.2.3

- Optimized screen logic: Ankommen is one tap (no confirmation
  screen), exceptions open their detail/camera directly, Nacht
  mode leads with Aufstehen as primary (no dead Nacht card),
  cameras only via the header icon, settings no longer lists
  persons, alarm mode is set on Home only (alarm screen shows
  sensors/signal).
- Camera labels strip the redundant "Live-Ansicht"/"Kamera"
  prefix; "Live erneut" only appears small on failure.

## 0.2.2

- Exceptions have severity: "Braucht dich" (open contact over
  threshold, alarm triggered/unavailable, motion while away or
  at night) vs "Hinweis" (motion at home — someone walked past —
  and waste tomorrow). A hint no longer changes the headline;
  "Alles in Ordnung" stays.
- Overview shows one compact summary row (worst item + count),
  never a clipped list; tapping opens a sheet with the full
  list grouped Braucht dich / Hinweise.

## 0.2.1

- Overview variant A: two-line headline, weather and indoor
  temperature together in the meta line on top, actions directly
  under the presence pills (never bottom-aligned), neutral grey
  avatars, real gear icon for settings, white primary card.

- Cameras are always reachable: a camera icon in the overview
  header (next to settings) opens the camera grid in every house
  mode. Before, the entry only existed as an action card while
  away. The away card stays as contextual emphasis. No cameras
  discovered, no icon.
- Overview redundancy cut: no mode eyebrow (headline + primary
  action + presence carry the mode), subline only indoor
  temperature (plus "Seit …" while away) instead of repeating
  alarm state and lamp count from their cards, and no calm
  "Keine Ausnahmen" status line — the status section shows
  exceptions only, otherwise the footer weather (now German,
  "Draußen 7,7° · Regen") is the one quiet fact.

## 0.2.0

- Live view in the camera detail: native HA/Ring WebRTC, signaling
  relayed by the backend (supervisor token never reaches the
  frontend), media peer-to-peer. On demand only — the session
  closes when leaving the screen. Snapshot stays as poster;
  failure falls back honestly to snapshot + "In Ring öffnen"
  with a retry, never an endless spinner.
- Snapshot/motion time now comes from Ring motion events, not the
  camera entity's idle state. Cameras without a motion event
  honestly show "Bewegung unbekannt".

## 0.1.2

- Back navigation is a stack: camera detail returns to the
  camera overview (or the exception it was opened from), never
  blindly home. All back paths audited.
- Camera snapshots paint faster: idle preload on the overview,
  browser cache (URL versioned by last motion), 60 s backend
  cache with singleflight, honest loading placeholder with fade-in.

## 0.1.1

- Status consistency: an open contact is named everywhere with
  its real kind (Terrassentür = Tür, not generically Fenster);
  headline, subline, Verlassen and checklist agree.
- "Alles aus" is now a contextual toggle: with lights on it
  shows the count, all off it becomes "Alles an".
- Alarm rejection is no longer silent: a toast names the reason
  (open contact, code required, or check Ring).

## 0.1.0

- Initial release: minimal control center with house mode
  (Zuhause/Abwesend/Nacht), presence, Ring alarm, cameras and
  exceptions. Built on the Climara/Huely learnings from day one:
  optimistic UI, websocket-triggered SSE push with polling
  fallback, batched parallel service calls, gzip/ETag/immutable
  assets, sessionStorage instant start, bundle budget enforced by
  `scripts/perf_check.py`.
