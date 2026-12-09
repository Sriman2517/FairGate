# FairGate resume notes

Use three bullets to emphasize the backend decisions and their evidence. List the stack once in the project heading instead of repeating every tool in each bullet.

**FairGate — Event Ticketing & Virtual Waiting Room**  
TypeScript, Next.js, Node.js, Express, PostgreSQL, Prisma, Redis, Docker  
[Live demo](https://fair-gate-web.vercel.app) · [Benchmark evidence](benchmarks/2026-09-21/README.md)

## Suggested SDE resume bullets

- Built Redis/Lua FIFO checkout admission across two API processes; measured **236 ms p95 queue-join latency** in a **100-customer local burst** with **20 concurrent join requests**.
- Implemented atomic bookings for **1–4 seats** (with a per-customer limit enforced under a row lock) using PostgreSQL transactions and uniqueness constraints; verified a two-request seat race produced **one reservation and one expected conflict**.
- Added idempotent booking requests and durable checkout-release retries; verified **all 10 replay requests returned the original booking** across both API processes.

The first bullet's 236 ms is rounded from 236.1569 ms. Concurrency 20 is the maximum number of in-flight join requests, not 100 concurrent users or purchases. “Across two API processes” means two local processes sharing PostgreSQL and Redis, not two production regions or machines.

Optional fourth bullet, from the [k6 load test](benchmarks/2026-12-09-k6/README.md):

- Load-tested the waiting room with k6 and instrumented the API with Prometheus and Grafana. On a local 1-CPU API container, **1,000 customers arriving within 60 s** were queued with **0 errors at 140 ms p95 join latency**. Found the bottlenecks in order: the sign-in rate limit, then Argon2 password-hashing CPU.

## Evidence behind each statement

| Claim | Evidence |
| --- | --- |
| 100 customers, concurrency 20, two processes, 236 ms p95 | `config` and `phases.join` in [report.json](benchmarks/2026-09-21/report.json) |
| Controlled admission | Report's `admission`: two admitted, 98 waiting, capacity two; contiguous queue-position checks passed |
| One booking from two competing requests | `phases.seat-race.statuses` plus the final database-count assertion |
| Ten retries return the same booking | Replay identity assertion and `phases.replay.statuses` |
| Atomic 1–4-seat groups | Current booking route, nested writes, database constraints, and group-booking test suite; the benchmark itself races a single seat |
| Durable release retries | `booking-release.ts` and transactional `BookingRelease` creation; this run does not inject a Redis outage or benchmark recovery time |

No before/after improvement was measured, so do not claim reduced latency by a percentage. The short burst's 218.13 join completions/second is saved in the report, but the resume uses p95 with workload context rather than presenting it as capacity.

## If space is tight

- Built a Redis/Lua waiting room and atomic PostgreSQL group bookings; validated **100 local customers across two API processes** with **236 ms p95 queue-join latency at concurrency 20**.
- Prevented conflicting seat ownership with database constraints and idempotent request keys; verified one winner in a seat race and **10/10 retries returning the same booking**.

## Explain the benchmark in an interview

“I ran a local, bounded experiment with 100 synthetic customers, at most 20 joins in flight, and two API processes sharing PostgreSQL and Redis. Queue joins had 236 ms p95 latency. Exactly two accounts were admitted and 98 waited. I then raced the admitted customers for one seat and got one booking and one expected conflict. Ten retries returned the same booking. I saved the original JSON, Git revision, configuration, and environment details. This measures that local scenario, not sustained production traffic or login performance.”

If asked what p95 means, explain that roughly 95% of the measured join requests completed within that latency; it is not an average. If asked about scalability, discuss shared state and constraints, then explain that production capacity would require sustained tests and resource measurements.

## Before submitting the resume

1. Read the [architecture guide](interview-guide.md), especially the difference between admission and seat ownership, the request-key lookup, and the outbox.
2. Review and commit the benchmark directory, README link, and these notes yourself so the evidence is available alongside the source.
3. Link the live project and repository from the resume. Keep the benchmark's “local” qualifier whenever quoting its latency.
4. Be ready to open `routes/bookings.ts`, `waiting-room.ts`, and `booking-release.ts` and explain one successful request and one failure case.
