# 7. One telemetry path

Status: accepted, 26 December 2026

**Decision.** Logs go to stdout as JSON with trace ids. Traces and metrics leave through OTLP, and only
when an endpoint is set. Development uses one container that holds Grafana, Prometheus, Tempo and Loki.

**Alternatives.** A `/metrics` endpoint for Prometheus must be protected and scraped per instance.
Langfuse adds a second pipeline to run; it accepts OTLP, so it can be added as a destination.

**Consequences.** Any OTLP backend works. URLs are redacted before export because instrumentation records
them raw. The Node packages are still 0.x, so upgrades need a look; they are confined to one file.
