# Changelog

## 0.1.0

- Initial release: minimal control center with house mode
  (Zuhause/Abwesend/Nacht), presence, Ring alarm, cameras and
  exceptions. Built on the Climara/Huely learnings from day one:
  optimistic UI, websocket-triggered SSE push with polling
  fallback, batched parallel service calls, gzip/ETag/immutable
  assets, sessionStorage instant start, bundle budget enforced by
  `scripts/perf_check.py`.
