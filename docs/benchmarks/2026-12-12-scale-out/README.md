# Scale-out load test: 12 December 2026

The same k6 spike as run D on [9 December](../2026-12-09-k6/README.md) (1,500 customers arriving within 60 s, sign-in limit raised), run three ways on a local stack. Each API copy was capped at **1 CPU and 512 MB**, with nginx in front as the load balancer. Nothing here touched Render, Neon or Upstash.

![Grafana during runs A, B and C](grafana.png)

## Results

| Run | API setup | Total API CPU | Signed in | Joined | Booked | Client p95 / p99, all requests | p95 join | p95 sign-up | p95 status poll | Failed responses |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A (before) | 1 copy, 1 process | 1 core | 1,474 (98%) | 1,010 | 94 | 9.1 / 12.4 s | 12.5 s | 3.3 s | 8.4 s | 372 (1.3%) |
| B | 2 copies behind nginx | 2 cores | 1,500 | 1,046 | 170 | 34 / 81 ms | 34 ms | 120 ms | 15 ms | 0 |
| C | 1 copy with 2 cluster workers | 2 cores | 1,500 | 1,056 | 193 | 30 / 46 ms | 17 ms | 62 ms | 13 ms | 0 |

Peak request rate was about 240 to 250 a second in every run. That rate is set by the test (how fast customers arrive and how often they poll), not by the server. What changed is whether the API kept up with it. Peak API CPU was 0.98 cores in run A (the full 1-core budget), and about 1.4 cores across both processes in runs B and C, with room to spare. Raw k6 summaries are in this folder.

"Joined" stops near 1,000 in every run because the line holds at most 1,000 people (`maxWaiting`). The other joins got the designed `429 WAITING_ROOM_FULL`. "Booked" counts people who reached checkout before the test stopped polling, so it measures how quickly the line moved during the run. It is not a capacity limit.

## What the numbers say

**1. Run A repeats 9 December's run D.** One process with one core was pinned at 100% CPU, mostly from Argon2 password hashing during the sign-up rush. Requests queued behind each other, p95 rose to seconds, and 1.3% of responses failed.

**2. A second core removed the bottleneck.** With two processes, each one used about 0.7 of a core at the peak, so neither was full. p95 dropped from 9.1 s to about 30 ms, failures dropped to zero, and the line moved faster: 170 to 193 people reached checkout instead of 94.

**3. Two copies and two cluster workers gave the same result.** Both give the API two cores' worth of processes. Cluster mode does it on one machine with one port. Separate copies need a load balancer but survive one machine failing. Run C's numbers were a little better, but with one run each that is within normal noise.

**4. Correctness held.** `fairgate_waiting_room_admitted` never went above 2, there were no double bookings, and the 2 seat races in run B ended in the designed `409`.

## Honest caveats

- **One machine.** A 4-vCPU cloud VM ran k6, nginx, every API process, PostgreSQL, Redis, Prometheus and Grafana. In runs B and C the API used two of those four cores, so everything else had less room than in run A. Real separate servers would do at least as well.
- **This measures scale-out only, not the SSE change.** The k6 scripts poll the waiting room the way the old browser code did. They do not open live-update streams.
- **Not production.** Render's Free plan gives about 0.1 CPU and only one instance. On that plan the API runs one process (see [deployment.md](../../deployment.md)), so none of these gains apply until the plan has at least 2 CPUs or several instances, which costs money.
- **Run once each, back to back,** on the same database. Short runs are noisy: treat ±20% as normal. The difference between A and B/C is far larger than that.
- **Sandbox build detail.** As on 9 December, `docker build` could not reach the Debian package mirror here, so the API ran from the host-built `dist/` inside the same `node:22-bookworm-slim` base image, with the same environment and CPU and memory caps.
- Source revision: branch `claude/project-thread-epe6j4` on top of `1ee940a`, Node 22, PostgreSQL 17, Redis 7.4, nginx 1.29, k6 1.2.3.

## Safe wording for a resume

"Scaled a Node.js ticketing API from one process to several (Node cluster and multiple containers behind nginx). In a local k6 spike of 1,500 customers in 60 s, going from 1 to 2 CPU-capped processes cut p95 latency from 9.1 s to about 30 ms and errors from 1.3% to 0."

Keep "local" and "CPU-capped" whenever you quote these numbers.

## Reproduce

```sh
AUTH_SERVICE_LIMIT_PER_MINUTE=100000 API_REPLICAS=1 docker compose --profile loadtest up -d --build --wait   # run A
AUTH_SERVICE_LIMIT_PER_MINUTE=100000 API_REPLICAS=2 docker compose --profile loadtest up -d --wait           # run B
AUTH_SERVICE_LIMIT_PER_MINUTE=100000 API_REPLICAS=1 API_CPUS=2 docker compose --profile loadtest up -d --wait # run C
# Before each run:
npm run loadtest:show
docker compose --profile k6 run --rm -e USERS=1500 k6 run -o experimental-prometheus-rw /scripts/spike.js
```

See [Load testing and metrics](../../load-testing-and-metrics.md).
