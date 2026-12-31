# Casa

Minimal control center: presence, alarm, cameras, exceptions.
Casa coordinates alarm, lights and heating (Verlassen, Nacht,
Ankommen, Aufstehen) and derives the situation from the current
HA alarm/person state and the time of day — it keeps no house
state of its own. Presence is a hint only.

Option `mock_mode` shows generic demo data without touching HA.
