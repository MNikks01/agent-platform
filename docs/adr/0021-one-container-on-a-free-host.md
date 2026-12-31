# 21. One container on a free host

Status: accepted, 31 December 2026. An option next to [ADR 10](0010-one-server.md), not a replacement.

**Context.** The owner wants the platform off their own computer without paying. Oracle's free servers were sold out. Free
plans elsewhere give one small container that sleeps, a database, and hosting for the web app, each at its own domain.

**Decision.**

- The stage `free` of the image runs Redis, the API, the worker and the signer in one container. `deploy/free/start.sh` starts
  each as a user of its own with only its own settings, so [ADR 16](0016-separate-signer.md) still holds: a hole in the worker
  does not show the signing key. If one program stops, the container stops and the host starts it again.
- Redis is inside. It holds queues and counters only, and free Redis services count commands, which BullMQ uses all the time.
- The web app passes `/api/v1` on to the API. Browsers would treat cookies from another domain as those of a third party.
- Compiled code is in the image, because starting three Node programs with a tenth of a processor is slow without it.
- Migrations run from the owner's computer. The owner's connection string never reaches the host.

**Consequences.** No change to the code of the API or the worker, and the server setup stays as it is. The container separates its
programs by user only, which is weaker than separate containers. There is little spare memory, so one run of each agent at a time. This is for trying
the platform out: nothing happens while the host sleeps.
