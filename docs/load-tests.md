# Load and failure tests

The brief's figures are targets to measure, not promises. These results come from one Mac on 27 December
2026, with the app, the databases and the load generator all on it. They say how the code behaves, not what
a server will do. Measure again on the real environment in Phase 6.

## Run them

Both use the development stack and make real accounts through the real sign-up. Never point them at
anything else. The limits per address and per workspace are raised, because all the load comes from one
address.

```bash
WORKER_CONCURRENCY=50 MAX_ACTIVE_RUNS=100 RATE_LIMIT_PER_MINUTE=1000000 docker compose --profile app up --build --wait
k6 run -e SECONDS=300 load/traffic.js
MAX_ACTIVE_RUNS=100 docker compose --profile app up --wait
MAX_ACTIVE_RUNS=100 node load/failures.ts
```

`docker compose --profile app up --wait` afterwards restores the usual limits.

## Load

200 people read five pages every one to three seconds in 20 workspaces, 50 agent runs are in progress, and
five settings change per second, for five minutes. Then 400 people arrive within five seconds. Each step
of a run waits two seconds, as it would for a slow model. No real model is asked.

| Measure                                          | Target       | Measured                           |
| ------------------------------------------------ | ------------ | ---------------------------------- |
| Reads, 95th percentile                           | under 300 ms | 39 ms                              |
| Writes, 95th percentile                          | under 500 ms | 59 ms                              |
| Failed requests                                  | under 0.5%   | 0%                                 |
| Runs finished / not finished                     | none lost    | 2,491 / 0                          |
| Answers with another tenant's data               | 0            | 0                                  |
| Reads during the spike                           | none given   | 256 ms                             |
| API, highest processor use and memory at the end | none given   | 130% of one core, 146 MB of 512 MB |
| Worker, the same                                 | none given   | 48%, 131 MB of 512 MB              |
| Postgres, the same                               | none given   | 72%, 102 MB of 512 MB              |

**What the first attempts showed.** When all 250 clients started in the same instant, some connections were
reset (0.46% of requests) and writes took 555 ms. When the spike overlapped with the other traffic, reads
took 560 ms and writes 713 ms. The test now lets people arrive within five seconds and starts the spike
after the rest has ended. So one API process is comfortable at the target, but not at three times the
target: its single processor core is the limit, and more processes are the answer.

**Measured again**, for one minute each, while other programs used three to four processor cores of the Mac:

| Measure                 | 27 December, evening | 28 December, after the correction below |
| ----------------------- | -------------------- | --------------------------------------- |
| Reads, 95th percentile  | 0.95 s and 2.26 s    | 69 ms                                   |
| Writes, 95th percentile | 1.15 s and 3.32 s    | 109 ms                                  |
| Reads during the spike  | 1.62 s and 2.62 s    | 341 ms                                  |
| Failed requests         | 0%                   | 0%                                      |
| Runs finished / lost    | 439 / 0 and 354 / 0  | 523 / 0                                 |

Most of the difference is the Mac, which was far busier that evening.

**The correction.** A profile showed that the API read the whole table schema again for every database transaction,
which took a seventh of its processor time. It now does so once for each connection. Tested in turns, old, new, old,
new, a request costs about 8% less processor time (2.0 and 1.8 to 1.9 ms), and reads took 180 and 133 ms before,
146 and 78 ms after.

## Failures

`load/failures.ts` takes parts away while runs are in progress. CI runs it on every pull request.

| Taken away                              | Result                                                                                  |
| --------------------------------------- | --------------------------------------------------------------------------------------- |
| The worker, killed with 40 runs open    | All 40 finished 34 s after it returned; its lease has to run out first                  |
| Redis                                   | Reads work, 10 new runs are accepted, and all finish 29 s after it returns              |
| Redis, with the API restarted meanwhile | The API becomes ready and accepts 3 new runs within 5 s; all finish after Redis returns |
| Postgres                                | Requests fail in 151 ms, the API reports "not ready", and is ready 1 s after it returns |

**A defect found on the way.** A worker that froze for longer than its lease recorded the call it then
aborted as failed, and the next worker replayed that failure instead of repeating the call, so the run
failed. Such a call now stays open and is repeated if that is safe. A test covers it.

A provider that fails, a crash in the middle of a tool call, dropped connections, two workers racing for a
run, and a run that keeps killing its worker are covered by `apps/worker/tests/runtime.test.ts`.

## Connections to the database

`apps/worker/tests/pool.test.ts` runs in CI. It puts 14 runs at once on one pool, each with a call that takes longer than
its lease, so that only heartbeats keep them. The lease is 5 seconds and the heartbeat 1 second there, against 30 and 2
seconds in production. The test itself uses the same pool to look at every run 20 times a second, so there is more
traffic than in a real worker. On the Mac, 29 December 2026:

| Pool                                    | Wait for a connection, median | 95th percentile | Longest | Runs lost |
| --------------------------------------- | ----------------------------- | --------------- | ------- | --------- |
| 10, as in production                    | 0 ms                          | 11 ms           | 54 ms   | 0         |
| 10, with 8 of them held by slow queries | 7 ms                          | 16 ms           | 30 ms   | 0         |
| 3                                       | 6 ms                          | 15 ms           | 58 ms   | 0         |

So a connection only for heartbeats is not needed. A slow tool holds no connection while it works.

## Not covered

- Real models and their rate limits. That comes with the tests with real keys.
- Hours of load, and a database with months of history.
- Many open live streams. Each API process hears about every run, which will limit it at some point.
