# Security

Casa runs as a Home Assistant app behind Ingress and HA login;
it opens no port. HA access uses the injected Supervisor token,
which never reaches the frontend; camera snapshots are proxied
by the backend. No telemetry, no external calls. Report issues
via GitHub.
