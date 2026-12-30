# Changelog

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
