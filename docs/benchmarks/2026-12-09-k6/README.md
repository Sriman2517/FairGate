# k6 spike test: 9 December 2026

Five k6 runs against a local stack: one API container capped at **1 CPU and 512 MB**, with PostgreSQL 17 and Redis 7.4 in containers on the same machine. Nothing here touched Render, Neon or Upstash.

![Grafana during runs B, C, D, A and E](grafana.png)

## Results

Every virtual user is one customer. They arrive spread evenly over 60 seconds, sign up, join the line for one show, poll every 5 s like the web app, and book one seat when admitted. Polling stops 120 s after the last arrival.

| Run | Customers | Sign-in limit | Signed in | Joined | Booked | Client p95 / p99, join | Client p95 / p99, status poll | Client p95 / p99, sign-up | Peak req/s | Peak API CPU | Failed responses |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 500 | 120/min (production) | 120 (24%) | 120 | 120 | 61 / 88 ms | 13 / 17 ms | 48 / 92 ms | 32 | 0.49 cores | 0 (380 × 429) |
| B | 500 | raised | 500 | 500 | 500 | 11 / 31 ms | 12 / 33 ms | 51 / 90 ms | 58 | 0.50 cores | 0 |
| C | 1,000 | raised | 1,000 | 1,000 | 147 | 140 / 283 ms | 119 / 254 ms | 221 / 285 ms | 198 | 0.87 cores | 0 |
| D | 1,500 | raised | 1,450 | 1,013 | 59 | 11.2 / 12.1 s | 6.9 / 10.7 s | 3.6 / 3.9 s | 232 | 0.98 cores | 633 (2.1%) |
| E (checkout) | 30, all within 0.5 s | 120/min | 30 | 30 | 30 | 935 / 993 ms | 81 / 94 ms | 876 / 1,033 ms | 13 | 0.20 cores | 0 |

"Client" means measured by k6: the full round trip, including the local network hop. "Peak" values come from Prometheus at a 5 s scrape interval, as 15 s rates. Raw k6 summaries are in this folder (`A-…json` to `E-…json`).

Run D was also limited by the line itself: `maxWaiting` is 1,000, so 306 joins got the designed `429 WAITING_ROOM_FULL`.

## What the numbers say

**1. The first wall is FairGate's own sign-in limit (run A).** Production allows 120 sign-ups and sign-ins per minute in total. 500 people in 60 s means 380 got `429 TOO_MANY_ATTEMPTS`. That limit protects against credential stuffing, but on sale day it caps how fast real fans can get into the line. Everyone who got past it was served quickly (join p95 61 ms).

**2. With that limit raised, the next bottleneck is API CPU, driven by password hashing (runs B to D).** One Argon2id hash costs about 24 ms of CPU on this machine (measured separately, 40 hashes). At 1,500 sign-ups a minute that is 25 hashes a second, which is roughly 0.6 of the 1-core budget before any other work. Polling adds about 200 requests a second on top. In run C the process reached 0.87 cores and p95 grew from about 10 ms to 100 to 220 ms. In run D it was pinned at 0.98 cores. Event-loop lag p99 hit 205 ms, requests queued up, p95 went to seconds, and errors began.

**3. How run D failed.** k6 counted 633 failed responses (2.1%). The API's own counters show about 240 of them as `500` on sign-up and the waiting room. A Redis failure would have been a `503`, so these 500s were most likely the database pool's 3 s connection timeout once requests piled up. The cause is not logged, so that part is an inference. The other failures never reached Express, so the metrics middleware could not count them. They are most likely Node's own 10 s header and 15 s request timeouts (`server.ts`) closing slow connections. This is a real blind spot. A load balancer or k6 sees these errors, but `/metrics` does not.

**4. Throughput through checkout is set by design, not by the server.** Two checkout slots and a 5 s poll mean the next person usually learns about their turn 0 to 5 s after the slot frees. In run E, 30 people drained in 51 s, about 0.6 bookings a second. The booking request itself took 19 ms p50. Run B drained faster (about 4 a second) because customers who joined one after another also poll one after another. When a slot freed, the next person's poll was often only a fraction of a second away. Shorter polls or a push channel (SSE or WebSockets) would raise checkout throughput. They would also raise request rate, which run C shows is the cost.

**5. Correctness held under load.** Capacity never went above 2 admitted (Prometheus `fairgate_waiting_room_admitted` max = 2). There were no double bookings, and seat races ended in designed 409s (3 in run B).

## Honest caveats

- **One laptop-class machine:** a 4-vCPU cloud VM (Intel Xeon @ 2.30 GHz, 15 GB). k6, the API, PostgreSQL, Redis, Prometheus and Grafana all shared those 4 cores. Only the API had a CPU cap (1 core), so its numbers are the most meaningful ones. Network latency is near zero, unlike real users on phones.
- **Not production.** Render's free tier gives about 0.1 CPU, not 1. Neon and Upstash add network round trips and their own limits. Expect the real deployment to hit the CPU wall roughly ten times sooner.
- **One API process.** The earlier benchmark used two. More replicas would spread the hashing and polling CPU, while Redis and Postgres stay shared.
- **Run once each, back to back.** Runs were not repeated or cherry-picked. Short runs are noisy. Treat ±20% as normal.
- **The sign-in limit was raised on purpose** with `AUTH_SERVICE_LIMIT_PER_MINUTE` (refused when `NODE_ENV=production`), so the test could see what sits behind it.
- **Sandbox build detail.** In this environment `docker build` could not reach the Debian package mirror. The API therefore ran from the host-built `dist/` inside the same `node:22-bookworm-slim` base image, with the same environment, CPU and memory caps. On a normal machine, `docker compose --profile loadtest up --build` builds the real image.
- Source revision: branch `claude/project-thread-sxp69r` on top of `65b9150`, Node 22, PostgreSQL 17.12, Redis 7.4.12, k6 1.2.3, Docker 29.9.3.

## Safe wording for a resume

"Load-tested a Redis/Lua virtual waiting room with k6 on a local stack. With one 1-CPU API container, 1,000 customers arriving within 60 s were all queued with 0 errors at **140 ms p95 queue-join latency** (~200 req/s peak). I found the first bottlenecks with Prometheus and Grafana: the sign-in rate limit, then Argon2 password-hashing CPU."

Keep "local" and "1-CPU container" whenever you quote these numbers.

## Reproduce

See [Load testing and metrics](../../load-testing-and-metrics.md).
