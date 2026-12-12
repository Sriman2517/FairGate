# Load testing and metrics

This guide covers how to run FairGate's k6 load tests and read the Prometheus and Grafana dashboard. It also explains the ideas behind the numbers in plain words. The first results are in [benchmarks/2026-12-09-k6](benchmarks/2026-12-09-k6/README.md), and the one-versus-several API servers comparison is in [benchmarks/2026-12-12-scale-out](benchmarks/2026-12-12-scale-out/README.md).

**Never run these tests against the hosted Render, Neon or Upstash services.** Free tiers have quotas, a load test can get the account suspended, and the numbers would not mean much anyway. The k6 scripts refuse any host other than `127.0.0.1`, `localhost`, `api` or `host.docker.internal`.

## Run it

You need Docker Desktop and Node.js 22.

```sh
npm ci
npm run db:start            # Postgres and Redis only, as before
npm run db:deploy

# The API (1 CPU, 512 MB) behind an nginx load balancer, Prometheus and Grafana, all local
docker compose --profile loadtest up -d --build --wait

# An unlisted show with 1,000 free seats and an empty line. Run it before every test.
npm run loadtest:show

# Spike: 500 customers within 60 s (change it with -e USERS=1000 and so on)
docker compose --profile k6 run --rm k6 run -o experimental-prometheus-rw /scripts/spike.js

# Checkout path: 30 customers at the same moment, everyone stays until they book
docker compose --profile k6 run --rm k6 run -o experimental-prometheus-rw /scripts/checkout.js
```

- Grafana: <http://127.0.0.1:3001> opens on the **FairGate load test** dashboard.
- Prometheus: <http://127.0.0.1:9090>
- The load balancer in front of the compose API listens on <http://127.0.0.1:4100>, so it does not clash with `npm run dev:api` on 4000. k6 goes through it too.
- k6 writes a JSON summary of each run to `loadtest/results/` (ignored by git).

To test past the production sign-in limit (120 per minute), restart the API with a higher one. It is refused when `NODE_ENV=production`.

```sh
AUTH_SERVICE_LIMIT_PER_MINUTE=100000 docker compose --profile loadtest up -d --wait api
```

### Several API servers

The API runs behind nginx (`lb` in `compose.yaml`), the way Render's load balancer sits in front of its instances. Choose how many copies run, and how much CPU each gets:

```sh
API_REPLICAS=3 docker compose --profile loadtest up -d --wait            # 3 copies, 1 CPU each
API_REPLICAS=1 API_CPUS=2 docker compose --profile loadtest up -d --wait # 1 copy, 2 cluster workers
```

- Each copy gets `API_CPUS` (default 1), so the machine needs at least `API_REPLICAS × API_CPUS` free cores, plus some for Postgres, Redis and k6. Past that, copies only share the same cores and the comparison means nothing.
- Inside a copy, Node cluster mode starts one worker per whole CPU in `API_CPUS`. Set `API_WORKERS` to force a number.
- Prometheus finds every copy by itself (DNS lookup of `api`) and scrapes each one directly, not through nginx. Each copy shows up as its own `instance` on the CPU panel. Request and latency panels already add the copies up with `sum`.
- Inside one copy, `/metrics` reports all of its cluster workers added together, whichever worker answers.
- The default is 1 copy, so a plain `up` still compares with the earlier single-API runs.

To watch an API you run yourself with `npm run dev:api` instead, start only the dashboards with `docker compose --profile metrics up -d`. Prometheus also scrapes `host.docker.internal:4000`. On Linux, start that API with `HOST=0.0.0.0`.

Stop everything with `docker compose --profile loadtest down`.

## What the API exposes at `/metrics`

| Metric | Type | What it tells you |
| --- | --- | --- |
| `fairgate_http_request_duration_seconds` | histogram | How long each route takes (p50, p95, p99), by method, route pattern and status |
| `fairgate_http_requests_total` | counter | Requests by route and status. Its rate is throughput. |
| `fairgate_http_request_errors_total` | counter | 5xx responses and aborted requests |
| `fairgate_waiting_room_waiting` | gauge | People in line right now, per show |
| `fairgate_waiting_room_admitted` | gauge | People holding a checkout turn right now (never above 2) |
| `fairgate_checkout_duration_seconds` | histogram | Time for `POST /bookings`, by outcome (booked, conflict, not_admitted…) |
| `fairgate_waiting_room_calls_total` | counter | Waiting-room script calls by operation and result |
| `fairgate_process_cpu_seconds_total`, `fairgate_nodejs_eventloop_lag_*`, … | various | Default Node.js process metrics from prom-client |

Some design choices:

- **Cluster workers are added up before Prometheus sees them.** Counters and histograms are summed across a copy's workers. The queue gauges, which every worker reads from the same Redis, take the largest value instead of adding up copies of the same number.

- **Route labels are patterns** such as `/bookings/:bookingId`, never real URLs. Real IDs would create a new time series per customer and leak them into metrics.
- **Queue gauges are read from Redis when Prometheus scrapes**, so they show the shared line, not one process's view. With several API replicas every replica reports the same number, so use `max`, not `sum`.
- **Access:** `/metrics` is open in local development. In production it returns 404 unless `METRICS_TOKEN` is set. With a token, it needs `Authorization: Bearer <token>`, checked in constant time. The compose stack uses a token so you can see that path work.

## The concepts, in plain words

### Latency and throughput

**Latency** is how long one request takes, such as "joining the line took 11 ms". **Throughput** is how many requests the system finishes per second, such as "the API handled 200 requests a second".

Think of a ticket counter. Latency is how long you stand at the window. Throughput is how many people the counter serves per hour. They are related but different. A counter can serve many people an hour while each person still waits a long time, if the line is long. When a server gets close to full, throughput stops rising and latency shoots up, because new requests wait behind the ones already being handled. That is exactly what happened between runs C and D. Requests per second only went from 198 to 232, but p95 went from about 0.1 s to about 7 s.

### Why p95 (and p99) instead of the average

Sort every request from fastest to slowest. **p95** is the time that 95% of requests beat. Only the slowest 5% took longer. **p99** is the same at 99%.

The average hides pain. If 95 requests take 10 ms and 5 take 2 s, the average is about 110 ms, which sounds fine. But one person in twenty waited 2 seconds. On a sale day with 1,000 people polling every 5 s, "1 in 20" happens about 10 times a second. Also, one page load makes several requests, so the chance a user hits at least one slow request is much higher than 5%. p95 and p99 describe the experience of your unluckiest users, and that is usually what people complain about.

### Counters, gauges and histograms

These are the three main kinds of metric in Prometheus.

- **Counter:** a number that only goes up, like an odometer. Example: `fairgate_http_requests_total`. The total alone is not very useful. What you graph is how fast it grows: `rate(counter[30s])` gives "requests per second". It resets to 0 when the process restarts, and `rate()` handles that.
- **Gauge:** a number that goes up and down, like a fuel gauge. Example: `fairgate_waiting_room_waiting` (people in line now). You graph it as it is.
- **Histogram:** a set of counters, one per "bucket", such as "requests that took ≤ 5 ms, ≤ 10 ms, ≤ 25 ms … ≤ 10 s". From how full each bucket is, Prometheus estimates percentiles with `histogram_quantile(0.95, …)`. It is an estimate: the answer can only be as precise as the buckets. FairGate's buckets end at 10 s, which is why run D's worst latencies flatten out at 10 s on the dashboard.

### Finding a bottleneck

A bottleneck is the one resource that runs out first and makes everything else wait. To find it, raise the load step by step and watch which resource reaches its limit as latency starts to climb. FairGate's order was:

1. a rule (the sign-in rate limit),
2. CPU in the single API process, mostly Argon2 password hashing,
3. then the knock-on effects: event-loop lag, waiting for database connections, timeouts.

After you fix one bottleneck, the next one appears. That is normal.

## Ideas for the next step

- Lower the poll interval, or push turn changes over SSE, and measure checkout throughput against request rate.
- Put a cheaper, separate path in front of sign-in on sale day (for example, require users to sign in before the sale opens).
- Log the error class for 500s (without customer data) so the next test can prove the cause instead of inferring it.
