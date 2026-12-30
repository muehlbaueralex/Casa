# Stack

Same as Climara/Huely, deliberately: Docker HA app (add-on),
Ingress sidebar panel, Supervisor proxy + websocket to HA.
Backend Python FastAPI, uv with pinned lockfile, frontend
React 19 + Vite prebuilt into `casa/app/static` (no Node on the
device), plain CSS, no component library. State in
`/data/casa-state.json`. Tests pytest + node --test, Ruff,
`scripts/check_version.py`, `scripts/perf_check.py` in CI.
