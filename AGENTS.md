# Casa — Agent Rules

Binding for every agent (and human) working in this repository.
Casa is the third app in the family after Climara (climate) and
Huely (lights): a minimal Home Assistant control center — house
mode, presence, alarm, cameras and exceptions at a glance. It is
deliberately **not** another Apple Home: no tile grid, no device
zoo. One status sentence, 3–4 actions, exceptions only. Deep
control stays in Climara/Huely. Target quality: iOS App Store
level. UX first — core functions easily reachable, good looks
never hinder use. German UI, no emojis in the UI.

Casa starts from two shipped apps' learnings, not from zero.
Everything below was measured or decided in Climara/Huely
(2026-12-28…30) and applies from the first commit.

## Read first

- **Read [DESIGN.md](DESIGN.md) before any change.** It is the
  binding UI/UX contract (structure, radius, navigation,
  semantics, live push, performance, known limitations). When a
  new decision is made, record it in DESIGN.md in the same change.
- Also know [STACK.md](STACK.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Process (learned twice)

- **Mock screenshot before push:** every visual change is verified
  in mock mode first (layout, alignment, no scrolling, states)
  and screenshot(s) are shown and approved before pushing. The
  user never QAs layout glitches. (Climara needed several
  screenshot-correction rounds before this rule existed.)
- **Mocks use the real iframe size, never the phone size.**
  Casa runs inside Home Assistant (status bar + HA header above,
  home-indicator area below), so the app viewport is far shorter
  than the device screen. Measured from a device screenshot
  (2026-12-30): device 402×874 pt, Casa iframe y 118–840 pt,
  i.e. **402×722 CSS px** (874 − 118 top − 34 bottom; the
  bottom 34 pt is the iOS home-indicator safe area, painted
  by HA below the iframe — Casa ends at y=840 pt and cannot
  reclaim it, and must not add `env(safe-area-inset-bottom)`
  padding on top, that would double-count it). Every
  mock/screenshot is rendered at
  402×722 (tightest state included: hint + waste slot + two app
  links). A 390×844 mock overstates the height by 122 px and
  approves layouts that clip on device — that already happened.
  If the wrapper/header changes, re-measure from a screenshot
  and update this number and DESIGN.md together.
- **Groom UX fixes individually** before implementing them — one
  decision at a time, no feature sprawl, no bundled redesigns.
- **Self-test before presenting:** mock-mode walkthrough of every
  screen and state, blind-tester checks, audit every file. Building
  is not done; verified is done.
- **Conventional Commits directly on `main`** (`feat:`, `fix:`,
  `perf:`, `docs:`, `chore:` …). No branches/PRs unless asked.
- **Version + changelog sync on every release:** bump the version
  in all of `casa/config.yaml`, `casa/pyproject.toml`,
  `casa/Dockerfile` (`io.hass.version`), `casa/frontend/package.json`
  (and lockfiles), and add the same entry to both `CHANGELOG.md`
  and `casa/CHANGELOG.md` — byte-identical.
  `python3 scripts/check_version.py` guards this; run before push.
- **Tests before every push:** backend `pytest` (`casa/test`),
  `ruff check casa/app casa/test scripts`, frontend `npm test`.
  Useful tests, not coverage theatre. All green, no exceptions.
- **Performance check before every push that touches UI or API:**
  `python3 scripts/perf_check.py`, record before/after numbers
  (bundle gzip, state payload, latency) in commit or changelog.
  A regression needs a justification, not a shrug.
- Frontend is prebuilt into `casa/app/static` and committed on
  purpose (image build needs no Node). After any frontend change:
  `npm run build`, copy `dist/` into `casa/app/static`.
- **Clean solutions, no workarounds.** No hidden layer around
  proper configuration; if the clean route is unavailable, say so
  and hand over the exact manual step. Inspect the existing HA
  setup and its conventions before changing anything in it.

## Push mechanics and hard limits

- **No shebang lines in scripts.** Snapshot pushes do not preserve
  the executable bit; ruff fails shebangs with EXE001. Scripts run
  as `python3 scripts/<name>.py`.
- **`.github/workflows/` cannot be pushed by the Muse GitHub
  App.** Alexander creates/edits workflow files himself. Prepare
  the exact file locally, hand it over verbatim, say plainly it is
  not pushed yet — never claim CI runs what only exists locally.
- **Icon/logo are binary** (`casa/icon.png`, `casa/logo.png`):
  snapshot pushes carry UTF-8 text only; Alexander uploads them.
- **Stale bundles accumulate remotely.** Snapshot pushes cannot
  delete files, so superseded hashed bundles stay unreferenced in
  remote `casa/app/static/assets`. The bundle budget therefore
  counts the initial load only (index.html + referenced assets);
  stale files WARN, never fail. The Dockerfile prunes unreferenced
  assets from the shipped image. (This failed CI in Huely 0.2.4
  and Climara 0.6.1 before the referenced-only rule.)
- **Public repository — privacy is a hard rule.** No secrets, no
  tokens, no personal data, no real entity IDs, area names or
  household details in code, mock data, tests, docs or
  screenshots. Generic names only. If it would identify the
  household, it does not get committed.

## Product rules (summary — DESIGN.md wins)

- **The HA setup defines the structure.** Persons, alarm panel,
  cameras and contacts are discovered from HA; Casa keeps no
  mapping configuration. A wrong-looking structure is fixed in
  Home Assistant, never worked around in the app.
- **House mode is manual truth.** Zuhause/Abwesend/Nacht is set by
  a tap and stored in an HA `input_select` helper when present
  (app state otherwise), so automations and Casa share one state.
  Presence (WiFi trackers) is only a hint and a suggestion
  ("Ankommen?"), never an automatic mode switch: sleeping phones
  drop off WiFi at night and must not flip the house to Abwesend.
  Presence display uses a grace period before "away".
- **Exceptions only.** Nothing shows when everything is fine.
  Ring motion, open contacts, waste tomorrow appear as single
  lines; tapping goes deep. Whitespace is intentional.
- **Honest capabilities.** Ring person classification does not
  reach HA: the badge is BEWEGUNG, never PERSON. Snapshots are
  last-event images with the motion-event time (unknown stays
  unknown), never sold as live. Live view is native HA/Ring
  WebRTC with backend-relayed signaling, on demand only, honest
  fallback; talk is step two (HA 2026.12 Labs preview).
- **Corner radius 20 px** for cards/buttons — between Huely 16
  and Climara 24, decided in the mockups. Do not "align" it.
  Pills/toggles/toast fully round, icon buttons circles.
- Plain elements + `styles.css`, **no component library**. Astryx
  was removed from both sister apps after measurement (below).

## Performance: snappy or it is broken

Measured targets: **tap feedback < 100 ms** (same frame),
**external change visible < 1 s**, **idle = 0 requests** (except
60 s safety revalidation). First fix is not enough if better is
possible: measure, fix, re-measure.

### Interaction

- **Optimistic UI, same frame.** A tap paints immediately; network
  and confirming fetch happen behind it (~0.9 s reconcile).
  **Never await a POST plus reload before showing feedback.**
  (Huely 0.1.2: tap >1.6 s under slow API → 91 ms optimistic.)
- **Optimistic guard:** a pushed/fetched state within 600 ms of a
  local action is deferred, never painted over the tap.
  (Climara dial/poll race jumped the target back.)
- **Continuous controls commit live**, throttled ~5 sends/second
  (200 ms), **trailing value always sent**; backend coalesces
  bursts **latest-wins** per control.
- **Slider taps set the exact tapped value in one commit** —
  compute pointer position directly; WKWebView animates range
  taps through intermediate values and compounding scaling
  corrupted the value (Huely 0.2.6). Scaling uses a baseline
  snapshot from gesture start; targets are idempotent.
- **State the screen shows is the state the device has.** A
  control that keeps its own unsynced copy lies (Huely white
  button, 0.2.6): external changes always sync the screen.
- **Toggles restore explicitly.** A blank `turn_on` on a grouped
  entity does not reliably restore colour/Kelvin (Huely 0.2.6):
  snapshot before off, restore explicitly on on. Casa actions
  likewise send explicit target states, never bare toggles where
  the end state matters.

### Backend calls

- **Batch service calls:** identical settings go out as one HA
  call with an `entity_id` list (`batch_plan`), never per device.
  (Huely preset: 8 calls → 1. Climara Abwesend: 11 → 1 batched.)
- **Parallel, not sequential:** distinct calls via
  `asyncio.gather` (`run_plan`); partial failures are reported,
  never silently swallowed.
- **One pooled HTTP client** with keep-alive for all HA traffic.
  Never a new client per call.
- **Singleflight** state renders; derived + serialised state
  cached, hash-compared, unchanged state never re-pushed. Small
  payloads — internal fields never reach the wire. Camera
  snapshots are proxied by the backend; tokens never reach the
  frontend.

### Live updates

- **Websocket trigger + SSE push:** one backend websocket to HA
  is only a debounced change trigger; state is re-rendered from
  the one template and pushed over SSE. Never build a second
  state model from websocket diffs.
- **Polling is fallback only:** 5 s while SSE/websocket unhealthy,
  60 s safety when healthy, reload on visibility/focus/online,
  paused while hidden. Healthy push = zero idle polls.
  (External change: Huely 3.5 s → ~0.2 s, Climara 13.7 s → 105 ms.)
- Slow SSE clients keep only the newest frame; reconnect backoff
  capped with jitter. Live SSE through Ingress/Companion webview
  must be verified on device; fallback covers it until then.

### Wire and rendering budget

- **Initial bundle < 100 kB gzip** (index + referenced JS/CSS;
  stale bundles warn). `scripts/perf_check.py` enforces it. Every
  dependency justifies its wire size first. Lesson: Astryx cost
  509 kB of Huely's 758 kB first load and 64 % of Climara's
  bundle for components whose look own CSS overrode; removing it
  was visually identical (~78–89 kB gzip after). Measure, decide.
- Assets gzip-compressed once in memory, served **immutable**;
  index/state no-cache with **ETag/304**.
- **Instant start:** `sessionStorage` hydrate (10 min cap,
  immediate revalidation) behind an inline skeleton — no blank
  screen, no spinner-first paint.
- **No expensive paint:** no large-area blur (`backdrop-filter`
  only on small glass circles), no heavy shadows/animations on
  big surfaces. Memoise derived data, scope re-renders.

### Enforcement

`python3 scripts/perf_check.py` is deterministic and CI-fast:
bundle budget, mock payload/latency, batching, static invariants.
Behavioural perf tests live in `casa/test/test_perf.py`
(singleflight, latest-wins, debounce, backoff, gzip/ETag) —
extend them with any new perf mechanism, and `perf_check.py`
with any new budget.

## Toolchain (identical to Climara/Huely)

Python 3.14 CI (`requires-python >=3.12`), uv 0.14.0 pinned in
Dockerfile, FastAPI/uvicorn/httpx/pydantic/websockets exact
pinned, pytest 9.2 + pytest-asyncio, Ruff line-length 100
default rules + PT, React 19 + Vite 8, frontend `node --test`,
no ESLint/Prettier/TypeScript. CI: frontend build+test, pytest,
Ruff, check_version, perf_check. Build: multi-arch GHCR, version
from config.yaml. No CI gate before publish and same-version tag
is overwritable — known CD weakness of the family, bump versions
instead of re-publishing.
