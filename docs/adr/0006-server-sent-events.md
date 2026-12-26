# 6. Server-Sent Events for live runs

Status: accepted, 26 December 2026

**Decision.** Runs stream over SSE. Commands such as cancel and approve are ordinary requests.

**Alternatives.** WebSockets are two-way, which nothing here needs, and bring their own authentication,
proxy and reconnect handling.

**Consequences.** The session cookie, access rules and rate limits apply unchanged. Browsers reconnect by
themselves and send `Last-Event-ID`, which maps to the stored event sequence. HTTP/2 is needed in
production, since HTTP/1.1 allows only six connections per site.
