# Local traffic benchmark — 21 September 2026

This is FairGate's canonical local benchmark run for the accompanying resume claims. The original JSON is preserved byte-for-byte in [report.json](report.json). [metadata.json](metadata.json) records the tested Git revision, dependency-image digests, source hashes, and machine configuration.

## Result

**PASS: 10/10 scenario checks; fixture cleanup complete.**

| Measurement | Result |
| --- | --- |
| Synthetic customers | 100 |
| Maximum concurrent join requests | 20 |
| Independent API processes | 2, on the same machine |
| Successful join responses | 100 × HTTP 200 |
| Admitted / waiting after burst | 2 / 98 |
| Queue-join p50 latency | 53.85 ms |
| Queue-join p95 latency | 236.16 ms |
| Queue-join maximum latency | 242.10 ms |
| Join burst elapsed time | 458.45 ms |
| Join completion rate during this burst | 218.13 requests/second |
| Two-request seat race | One HTTP 201 booking, one expected HTTP 409 seat conflict |
| Replays of the winning request | 10/10 returned HTTP 200 and the original booking ID |
| Persisted bookings before cleanup | Exactly 1 |

The p95 uses the nearest-rank method: sort the 100 join durations and take the 95th observation. Each duration starts before `fetch` and includes reading/parsing the JSON response. Completion rate is 100 divided by the join burst's elapsed seconds; it is not sustained throughput or a capacity ceiling.

## What ran

```sh
npm run simulate:traffic -- --customers 100 --concurrency 20
```

Tested source revision: `1d59aacd38abc8cb7468b4a8ed4eec19082cee10`, with a clean tracked working tree. The report's UTC start was `2026-09-20T23:51:17.664Z`, which is 21 September in IST. The run ID is `99af2e91-3edc-4a7c-bf30-2f58d8938098`.

The script creates synthetic users and valid sessions directly in PostgreSQL, starts two API child processes, and warms each with one queue join on a separate show. It then sends a closed-loop burst of 100 join requests, alternating between the API processes with at most 20 in flight. It checks membership counts and unique, contiguous queue positions. The two admitted customers race for A1; the winning request is replayed ten times, at concurrency five, across both APIs. The final database check requires exactly one booking. Only script-owned fixtures and Redis keys are cleaned up.

The API children import the application through `tests/helpers/booking-server.ts`; they are not the production Docker image or a deployed Render instance. They do not start the production background release worker. The immediate booking-release path is exercised, but outage recovery by the worker is not measured here.

## Environment

- Intel Core i5-1240P, 16 logical CPUs; Windows 11, build 26200.
- Node.js 22.12.0 and npm 10.9.0, running the API through tsx.
- Docker Desktop Linux engine 29.4.0, reporting 16 CPUs and 8,153,354,240 bytes of memory.
- PostgreSQL 17.11 and Redis 7.4.11 in local containers.
- Existing local volumes, isolated fixture names, two explicit API warmups. Other applications and host load were not controlled.

There was one completed measurement run. A prerequisite attempt failed before the simulator launched because Docker Desktop was stopped. The result was not selected from repeated runs for better latency.

## Reproduce

Use a separate checkout of the recorded commit if the application has changed. With Node.js 22.12.0, Docker Desktop, and the repository's lockfile:

```sh
npm ci
```

Configure `apps/api/.env` from `apps/api/.env.example` for the local PostgreSQL instance on `127.0.0.1:5433/fairgate` and Redis on `127.0.0.1:6380/0`. Preserve existing environment files. This simulator rejects hosted service URLs.

```sh
npm run db:start
npm run db:deploy
npm run simulate:traffic -- --customers 100 --concurrency 20
```

No catalogue seed or development web/API server is needed; the script creates its own fixtures and API processes. For strict environment matching, use a Compose override that pins the PostgreSQL and Redis images to the digests recorded in `metadata.json`; the default tags can move. Never replace the canonical report with a new run. Save new evidence under a new date/run directory and retain failed results when comparing changes.

New reports are written to ignored `apps/api/reports/traffic-<run-id>.json`. Check `passed: true`, `cleanup: "complete"`, all scenario assertions, and configuration before quoting a result. Reproducing the setup does not guarantee identical timing: scheduling, storage, caches, and other machine activity affect a short run.

To check that this copy still matches the recorded report digest:

```powershell
Get-FileHash docs/benchmarks/2026-09-21/report.json -Algorithm SHA256
```

## How to use the evidence

Accurate wording: **“Measured 236 ms p95 queue-join latency in a 100-customer local burst at concurrency 20 across two API processes.”**

The 409 in the seat race is the expected rejection of a conflicting booking. It is not an unexpected service error. Ten successful replays demonstrate this scenario's idempotent behavior; they do not imply exactly-once network delivery.

Do not turn these numbers into claims of 100 simultaneous purchases, 218 bookings/second, production scalability, sustained capacity, zero errors under all workloads, or a percentage improvement. There is no baseline comparison. The benchmark excludes browser rendering, network distance, registration/login, password hashing, and service cold starts. Two seat-race samples and ten replay samples are too small to support latency claims for those operations. It tests a single-seat conflict, not group-booking performance.

See [resume notes](../../resume-notes.md) for concise bullets and an interview explanation.
