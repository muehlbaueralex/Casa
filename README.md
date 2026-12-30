# Casa

Minimal Home Assistant control center: house mode, presence,
alarm, cameras and exceptions at a glance. Not another tile grid —
one status sentence, 3–4 actions, only what needs you.

Casa is the third app next to Climara (climate) and Huely
(lights). Deep control stays there; Casa coordinates the house:
Verlassen arms the alarm, turns lights off and sets heating away;
Ankommen and Nacht do the reverse. The house mode is set manually
and shared with automations through an HA `input_select` helper
when present; presence (WiFi trackers) is only a hint, because
sleeping phones drop off WiFi.

## Install

Add this repository in Home Assistant under
Settings → Apps → App store → ⋮ → Repositories, then install Casa.
It runs through Ingress in the sidebar; no open port.

Optional but recommended: create an `input_select` helper named
e.g. "Haus Modus" with options Zuhause / Abwesend / Nacht so
automations and Casa share one mode state.

## Known limitations

Ring two-way audio and person classification stay in the Ring
app; camera snapshots are last-event images. See DESIGN.md.

## Development

See AGENTS.md (binding rules, performance budgets) and DESIGN.md
(UI contract). Mock mode: `mock_mode: true` in the app options.
