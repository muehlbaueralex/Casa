# Casa — Design

Binding UI/UX contract. Read before any change; record new
decisions here in the same change. Casa is the minimal control
center next to Climara (climate, radius 24) and Huely (lights,
radius 16). Mockups approved 2026-12-30, feasibility audited
against live HA the same day.

## Idea

One screen answers in two seconds: *is home okay, and are we
home or away?* Status sentence on top, 3–4 big actions, only
exceptions below. No tile grid, no rooms, no device list — that
is Apple Home / the HA dashboard, explicitly not Casa. Deep
control lives in Climara and Huely; Casa coordinates alarm,
lights and heating and derives the situation from HA state.

## Screens (optimized 0.2.4)

1. **Zuhause** — "Alles in Ordnung. Du bist zu Hause." Presence
   pills, actions Verlassen (primary) / Alarm / Alles aus /
   Nacht, meta line with indoor/outdoor temperature.
2. **Abwesend** — "Niemand zu Hause. Haus ist gesichert." Since
   when, Ankommen primary, checklist fulfilled.
3. **Nacht** — "Gute Nacht. Haus ist ruhig." Alarm Zuhause,
   Aufstehen primary.
4. **Ausnahmen** — "Zwei Dinge brauchen dich." Exception rows
   (Ring motion, open window) replace the calm line; Verlassen
   warns when a contact is open. Waste (Papier) sits in its own
   slot directly under the exceptions.
5. **Alarm** — mode segment Inaktiv/Zuhause/Abwesend, all door/window
   contacts, keypad motion, siren + chirps toggles.
6. **Kameras** — camera grid, last-event snapshot, BEWEGUNG
   badge, last motion per camera.
7. **Kamera-Detail** — live view (WebRTC) over the snapshot
   poster, honest connecting/failed states with retry, motion
   history, "In Ring öffnen".
8. **Verlassen-Checkliste** — windows/doors/lights/heating/alarm
   derived live; "Trotzdem verlassen" or fix first.
9. **Ankommen** — what was done (alarm off, lights, heating
   schedule, contacts), one "Zuhause" button.
10. **Einstellungen** — action-step toggles (light/heating), which
    exceptions show, app links last.
11. **Ausnahme-Detail** — snapshot + time, open camera, erledigt,
    1 Std. stumm.

## Layout and components

- Dark, black background, cards `#1c1c1e`, **radius 20 px**
  (between Huely 16 and Climara 24 — deliberate, do not align).
  Pills/toggles/buttons-pill fully round, icon buttons 36×36
  glass circles. No emojis; inline SVG line icons.
- Header: top spacing 12 px, row 36 px, title 20 px/650.
  Overview: no app title (HA header already says Casa, 0.2.8 — content moves up), updates icon (only when HA update.*
  entities report an available update, orange count badge,
  tap opens HA's own /config/updates — Casa shows, HA
  installs, 0.2.6) + camera icon + settings gear right —
  cameras are always reachable in every mode, not only via the
  away action card (0.2.1; a status row variant was mocked and
  rejected as too heavy). No cameras discovered, no icon. Detail screens:
  back arrow top-left, no X. Flow/settings screens: X top-right.
  Back is a navigation stack — it returns to the previous screen
  (camera detail → camera overview, or → exception when opened
  from there), never blindly home; X resets to the overview (0.1.2).
  (Family convention from Climara/Huely.)
- Status block: headline 34 px with dimmed second line, sub line
  16 px grey, presence pills. No mode kicker/eyebrow (0.2.1):
  the mode reads from headline + primary action + presence
  ("Du bist zu Hause" + Verlassen, "Niemand zu Hause" +
  Ankommen, "Gute Nacht" + Aufstehen); an eyebrow repeating it
  was redundant. The subline carries only facts no card already
  states — indoor temperature and weather on top in one meta
  line ("22,0° drinnen · Draußen 7,7° · Regen", and "Seit …"
  while away), never alarm state or lamp count, which live on
  their action cards. Presence avatars are neutral grey, the
  settings icon is a real gear (a spoked sun read as weather),
  actions sit directly under the pills at the top — whitespace
  below them is intentional, cards are never bottom-aligned
  (variant A, chosen 2026-12-30).
- Actions: 2×2 grid, horizontal cards (icon circle left, text
  right), min-height 84 px, label 17 px/650, sub 13 px
  (Fit A, 0.2.6). No captions on Home (AKTIONEN / HINWEISE /
  MEHR STEUERN removed — grouping carries the structure).
  Primary = white card; active = green tint. Context-aware
  (0.2.9): card positions never move (muscle memory), only the
  white highlight follows the derived situation + time of day —
  Nacht 22:00–05:00 (weekend until 09:00), Verlassen by
  day/evening, Ankommen while away, Aufstehen on a night
  morning (dim lights deep at night); triggered/pending alarm
  outranks the clock.
  At 00:49 the next step is sleep, not leaving.
- Rows: grouped card, 15 px, icon circle, title + sub, state or
  chevron right. Warn = orange tint, alert = red, ok = green.
- Footer app-link pills (0.2.4 slot, pills since Fit A 0.2.6):
  a generic app-link slot at the bottom of Home in every mode,
  two pills side by side (one link = one full-width pill) — deep
  control stays in other apps, Casa only links there. Nothing
  app-specific is hardcoded. Settings (last section) is an
  iOS-style list: one toggle row, off means that row only; on
  shows the chosen entries plus a green plus row ("App
  hinzufügen") that opens a picker sheet with the existing HA
  app panels not yet chosen (discovered from `hass.panels` in
  the parent frame, Casa itself excluded). Max two entries
  (Home never scrolls, exceptions included), so the plus row
  disappears at two. Each entry shows the fixed app name (the
  panel title, never editable), an editable short description
  (default "App öffnen") and a red minus that deletes it.
  Navigation is pushState + `location-changed` on the main
  window, the frontend's own mechanism, without extra
  Supervisor permissions. Selected app gone = no row.
- Waste slot: Papier/waste is a row in the same grouped list
  as the exception/hint summary (Fit A 0.2.6; alone under the
  actions when there is no exception) — a household
  appointment, never an exception hint and never a tiny
  footer footnote. "Abholung heute/morgen/in X Tagen",
  orange icon when due today or tomorrow. The app-link pills
  stay the footer below it.
- Footer: the app links; weather moved into
  the meta line on top (0.2.1 variant A). Weather is German;
  HA's English condition enums never reach the UI, unknown
  conditions are omitted. There is no calm "Keine Ausnahmen …"
  status line (0.2.1) — the status section exists only for
  exceptions (or an open contact below the exception
  threshold); when all is calm the headline already said so.
- **No scrolling** on overview/detail at the real iframe size
  **402×722** (device 402×874 pt minus 118 pt status bar +
  HA header above and 34 pt home-indicator safe area below;
  measured pixel-exact from a device screenshot 2026-12-30,
  iframe y 118–840 pt, HA paints the bottom strip). The
  bottom safe area is already reserved by HA outside the
  iframe: Casa's own bottom padding lives inside the 722 px,
  no `env(safe-area-inset-bottom)` on top. Mocks are
  rendered at 402×722, never at full phone size — a 390×844
  mock has 122 px of height Casa never gets and approved a
  footer that clipped on device. The tightest Home state
  (updates badge + hint + waste + two app links) fits at
  402×722 since Fit A (0.2.6, chosen 2026-12-30): captions
  removed, horizontal action cards, hint+waste grouped,
  app links as pills — the headline stays 34 px and
  whitespace remains before the pills. Shrinking everything
  uniformly was mocked and rejected as cramped. Whitespace is intentional — nothing to do means
  nothing to show. Weather lives in the meta line, waste in its
  own slot, app links in the footer.
- German UI, no i18n. Numbers German format (22,0°).

## Semantics

- **Home Assistant is always the source of truth.** Casa is a
  convenience UI over HA, not its own backend/state machine:
  every displayed house fact and the derived situation are read
  or derived from current HA state, and external changes win at
  once. Caches, optimistic intent and session hydration are
  transient reconciliation aids only. Local persistence is
  limited to preferences/UI memory listed below; durable house
  state belongs in HA or is derived from HA, never stored as a
  Casa shadow mode.
- **Stateless situation (0.2.11):** Casa owns no house mode and
  needs no HA helper. The situation is derived in the frontend
  (`situation()` in logic.js) from the HA alarm state, the
  persons and the time of day: armed_away / entry delay /
  arming towards away = Abwesend; armed_home in the night
  window 22–09 = Nacht; everything else = Zuhause (armed_home
  in the evening is home, secured; disarmed deep at night is
  home with the alarm off — ventilating — and Nacht re-arms).
  External changes are followed at once: a Ring schedule or
  automation disarming in the morning ends the night by
  itself, no Aufstehen left behind. House actions coordinate:
  Verlassen = alarm arm_away + lights off + heating away
  20 °C; Nacht = arm_home + lights off; Ankommen / Aufstehen =
  disarm (+ lights per settings). The alarm step is the core
  of every action and has no toggle — without it the derived
  situation could never change. Each step is an explicit
  target state, batched and parallel, partial failures
  reported honestly in a toast. Only preferences persist in
  `/data/casa-state.json` (settings, app links, dismissed/
  snoozed exceptions); a mode stored by older versions is
  purged from the file on load. Home renders `homeView()`
  (logic.js) and nothing else: HA state + clock in, headline,
  primary action and cards out. That derivation is pinned by
  the state matrix (backend `test_state_matrix.py`, frontend
  `state-matrix.test.mjs`: golden cases, an exhaustive
  alarm × time × presence × contact × exception sweep with
  invariants, and an emulated day of external changes), and
  `scripts/state_emulator.mjs` prints it without a browser.
- **Presence** comes from `person.*` (WiFi/router trackers).
  Sleeping phones drop off WiFi, so presence is a hint with a
  grace period, never the situation. The grace inference yields
  to the panel: while armed away or arming towards away, a
  recently-away phone no longer counts as home (just after
  leaving both phones are still inside the grace window, but
  nobody is home — 0.2.12). A person HA actually reports home
  still counts and is named in the headline with Ankommen
  primary. Nobody recognised is said as such ("Niemand
  erkannt"), never as fact.
- **Alarm** is the first `alarm_control_panel.*`; arm home/away/
  disarm without code when HA requires none. If a code is
  required, Casa asks instead of failing silently.
- **Contacts** are `binary_sensor` door/window; open longer than
  the settings threshold becomes an exception. An open contact is
  named everywhere immediately (headline, subline, Verlassen,
  checklist) with its real kind — a Terrassentür is a Tür, never
  generically "Fenster". Status surfaces never claim closed
  while a contact is open (0.1.1).
- **Alles aus/an** is one contextual toggle: lights on → "Alles
  aus" with count ("3 von 6 Lampen an"), all off → "Alles an"
  ("Alle 6 Lampen aus") (0.1.1).
- **Alarm rejection is never silent:** if the panel does not take
  the requested state (or the call fails), a toast names the
  reason — open contact by name, code required, or check Ring —
  instead of the segment quietly springing back (0.1.1).
- **Cameras** are `camera.*`; grid shows the last-event snapshot
  via backend proxy. Motion/snapshot time comes from Ring motion
  *events* matched by name, never from the camera entity's idle
  `last_changed`; no event means "Bewegung unbekannt" (0.2.0).
  Detail opens native HA/Ring WebRTC live view: signaling relayed
  by the backend with the supervisor token, media peer-to-peer,
  snapshot as poster, honest connecting state, failure falls back
  to snapshot + "In Ring öffnen" + retry (20 s cap, no endless
  spinner). Live is on demand only and closes on leaving/hiding
  the screen — a permanent Ring stream blocks motion events and
  drains battery cameras. Talk is step two (HA 2026.12 Labs
  two-way-audio preview), not faked until then.
- **Motion** uses Ring motion *events* (binary sensors can be
  unavailable); classification (person/vehicle) does not reach
  HA, so badges say BEWEGUNG, never PERSON.
- **Exceptions** derive from state with severity (0.2.2):
  "Braucht dich" = open contact over threshold, alarm triggered/
  unavailable, motion while away or at night. "Hinweis" = motion
  at home (someone walked past the house — information, not a
  task). Waste is not an exception at all (own slot, above).
  Only Braucht dich changes the
  headline. The overview never shows the list itself (it clipped
  on the non-scrolling home screen): one compact summary row —
  worst item plus count — opens a sheet with the full list
  grouped Braucht dich / Hinweise; rows there open the detail
  with camera/erledigt/stumm. Dismiss/snooze is app state;
  nothing is invented — unknown stays "Status unbekannt".
- **Settings** toggles persist in `/data/casa-state.json`:
  the optional light/heating steps per action have toggles
  (the alarm step always runs, see stateless situation), and
  action subtitles/checklist only promise steps that are on —
  no heating claim without a heating step (0.2.7). Tracker
  assignment stays HA UI.
- **Alarm truth (0.2.7, blind test):** the derived situation
  only changes when the panel really took the requested state.
  The alarm step runs first and alone; on rejection nothing
  else runs and the toast names the reason. The headline tells
  the truth in every situation: triggered alarm and
  Braucht-dich exceptions outrank the calm sentence in
  Abwesend/Nacht too, and "gesichert/ruhig" appears only when
  the panel is armed. No optimistic situation in the UI.
- **Partner guard (0.2.7):** Verlassen names who is still home
  ("My bleibt zu Hause") and offers "Nur ich gehe" (no mode
  change) before "Trotzdem alle verlassen" — never arm away,
  lights off and heating down over a partner silently.
- **Alarm card colour (0.2.11):** the Home Alarm card is
  green whenever the panel is armed, in every situation and
  however it was armed (Nacht, Verlassen or Alarm segment) —
  colour follows the panel state alone (`alarmCardClass`).
  Arming/entry delay is orange.
- **Alarm segment (0.2.8)** Inaktiv/Zuhause/Abwesend sits on
  the Alarm screen (Inaktiv red when triggered), replacing the
  lone Alarm-aus button of 0.2.7 — the panel state is switchable
  directly, not only via house actions. No
  hardcoded reassurance ("Verbunden", "Ring Protect aktiv",
  "Alle verbunden") — availability is shown as discovered.
- **Exit delay is button progress (0.2.8):** Zuhause and
  Inaktiv switch immediately; Abwesend runs the Ring exit
  delay, so the Abwesend button itself is the progress bar
  (pulsing button + fill + countdown when the panel reports a delay
  length/end time; plain pulse when it does not — HA
  has no standard remaining-time attribute and Ring reports
  only the `arming` state, so Casa invents no seconds).
  Casa never claims `armed_away`/"gesichert" during `arming`:
  headline "Alarm wird scharf. Austrittszeit läuft.", Inaktiv
  stays tappable to cancel, the other mode is disabled until
  the transition ends. `pending` is the entry delay
  ("Eingangszeit läuft", Inaktiv red with progress), never
  "Wird scharf"; `disarming` says so too.
- **Alarm intent reconciliation (0.2.10):** Ring/HA state lags
  the tap by seconds, so a stale contradicting state must never
  paint over the tap (segment bounced Zuhause → Inaktiv →
  Zuhause). Standard strategy, applied: optimistic intent
  shown as honest transition (arming/disarming, the target
  button pulses smoothly until confirmation, then settles
  into the stable colour — no spinner, never claimed final), stale-state suppression inside
  the confirmation window while other fields stay fresh,
  backend confirmation polling (8 s, 0.3 s interval) instead
  of one immediate read, deadline rollback to the real state
  with reason toast, latest intent wins (Inaktiv cancels),
  triggered/unavailable never hidden. Frontend window 12 s
  covers backend wait + push lag.
- **Motion erledigen (0.2.7):** the Home hint row carries a
  quiet check button (erledigt in place); tapping opens the
  exception detail with camera, erledigt and 1 Std. stumm —
  own arrival no longer nags for 30 minutes.
- **Stale looks stale (0.2.7):** offline or no fresh state for
  90 s shows "Stand unbekannt · zuletzt HH:MM" with reconnect
  and disabled actions instead of a calm-looking old stand.
- Waste/siren/chirps are discovered live from calendar/switch
  entities (0.2.7), never mock-only. "Alles an" at night dims
  to 25 % instead of full brightness.
- Clean over complete: one statement, one primary action,
  secondary as quiet rows/text — no banners, no explanatory
  paragraphs on Home or flows (blind-test screens with banners
  were rejected as cluttered, 2026-12-30).

## Performance

See AGENTS.md — binding. Optimistic same-frame taps, 600 ms
guard, SSE push with 5 s/60 s polling fallback, batched parallel
service calls, one pooled HTTP client, singleflight state,
gzip/ETag/immutable, sessionStorage instant start, bundle
< 100 kB gzip, `scripts/perf_check.py` before UI/API pushes.
Camera snapshots are the one heavy payload: proxied, never part
of the state JSON. They preload while the overview is idle,
are browser-cached via a last-motion-versioned URL, backend-
cached 60 s with singleflight, and show an honest loading
placeholder until they fade in (0.1.2).

## Known limitations

- Ring Smart-Alert classification stays in the Ring app (HA does
  not expose it). Two-way audio exists since HA 2026.12 as a Labs
  preview; Casa talk is step two after live view proves itself
  on device (WKWebView/Ingress RTC is the open verification).
- Camera snapshots are last-event images, not fresh frames;
  live view has Ring-cloud negotiation latency (seconds to first
  frame) and can fail remotely without TURN — then snapshot +
  "In Ring öffnen" is the honest fallback.
- Presence via WiFi lags and sleeps; grace + honest wording
  ("Niemand erkannt") is the clean answer, not GPS (unreliable
  for this household). The derived situation cannot tell
  armed_home-awake at 23:30 from night, nor a deep-night
  ventilating disarm from an early schedule disarm — the clock
  decides, and the headline says which state it read.
- As an add-on panel Casa cannot be HA's default dashboard
  (only dashboards can); a fullscreen dashboard wrapper or a
  custom panel would be needed — undecided, not faked.

- 0.2.12: presence grace yields to armed/arming-away panel.
- 0.2.11: stateless situation derived from HA alarm/persons/
  time (no own house mode, alarm step is action core, old
  stored mode purged); Home alarm card green whenever armed.
- 0.2.10: alarm intent reconciliation (stale suppression,
  confirmation polling, deadline rollback + toast).
- 0.2.9: context primary action by time of day.
- 0.2.8: Home title removed (content up, icons stay),
  Alarm Inaktiv/Zuhause/Abwesend segment, exit-delay button
  progress (Abwesend loading/countdown, Zuhause/Inaktiv
  immediate, pending = entry delay).
- 0.2.7: blind-test truth round (alarm truth, partner guard,
  Alarm aus, motion erledigen, honest settings, stale stand,
  live waste/siren/chirps, night dim).
- 0.2.6: Home Fit A at real 402×722 (no captions, horizontal
  cards, grouped hint+waste, app-link pills) + HA updates
  header icon with count badge only when updates exist.
- 0.2.4: generic "Mehr steuern" app-link slot, max 2 existing HA apps, iOS-style settings list (toggle, plus picker, minus delete, fixed app name, editable description); Papier/waste own slot under exceptions, links footer.
- 0.2.3: Ankommen one tap, exception direct detail/camera, Aufstehen primary at night, cameras header only, settings without persons, alarm mode Home only, camera labels without Live-Ansicht, Live erneut only on failure.
