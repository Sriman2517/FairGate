# FairGate

A ticketing demo for high-demand events (IPL-style cricket, FIFA-style football, concerts, and comedy) that gives fans a fair turn at checkout and prevents conflicting seat reservations.

[Live demo](https://fair-gate-web.vercel.app) · [API health](https://fairgate-4g7l.onrender.com/ready) · 

FairGate uses fictional fixtures of real competitions (plus made-up artists) to explore a practical problem: what happens when thousands of fans want the same limited seats the moment a sale opens? Each sale opens at a scheduled time with a countdown, Redis manages the waiting room, and PostgreSQL decides seat ownership. Fans pick a stand on a venue map, book up to 4 tickets per event, retry an interrupted request, and find the result in their booking history.

No payment is collected. A checkout turn gives time to choose seats; it does not reserve them.

## Features

- Event catalogue (cricket, football, concerts, comedy), rolling fixtures, and private booking history.
- Stadium-style seating: stands (sections) with their own tier and price, shown on a venue map around the pitch or stage.
- Scheduled sale-open times with a server-clock countdown; nobody can join the queue early.
- A limit of 4 tickets per customer per event, checked inside the booking transaction under a row lock.
- Automatic queue entry from **Book tickets**, including continuation after sign-in.
- FIFO admission shared across API processes, with two active customers per show and a two-minute checkout window.
- Atomic group bookings: either every selected seat is booked or none are.
- Idempotent retries and one successful booking per checkout turn.
- Immediate turn release after confirmation, with durable retries if Redis is unavailable.
- Account registration, revocable sessions, shared request limits, and an operator inventory dashboard.
- Keyboard-accessible seat controls, a collapsed timer, and a warning when 30 seconds remain.

## Architecture

```mermaid
flowchart LR
    Browser[Customer browser] -->|HTTPS| Web[Next.js on Vercel]
    Web -->|HTTPS / server-side requests| API[Express API on Render]
    API -->|SQL / TLS| DB[(PostgreSQL on Neon)]
    API -->|Redis protocol / TLS| Redis[(Upstash Redis)]
    API --> Worker[In-process release worker]
    Worker --> DB
    Worker --> Redis
```

Next.js renders pages and handles forms through Server Actions. It keeps the session in an HttpOnly cookie and forwards it to the API as a bearer token. The API validates identity, admission, inventory, and prices. A booking and its seat rows are written in one database transaction, together with a job to release the customer's checkout turn.

| Technology | Purpose |
| --- | --- |
| Next.js, React, TypeScript, CSS | Pages, forms, server rendering, and interactive seat selection |
| Node.js, Express | Booking, authentication, waiting-room, and operator APIs |
| PostgreSQL, Prisma | Relational data, transactions, migrations, and inventory constraints |
| Redis, Lua | Atomic queue transitions and request limits shared across API processes |
| Argon2id | Password hashing |
| Docker, GitHub Actions | Reproducible API builds and automated checks |

## Run locally

Use Node.js 22.12 or newer and Docker Desktop with Linux containers. Commands below run from the repository root.

```sh
npm ci
```

Create local environment files from `apps/api/.env.example` and `apps/web/.env.example`. In PowerShell, these commands preserve files that already exist:

```powershell
if (-not (Test-Path apps/api/.env)) { Copy-Item apps/api/.env.example apps/api/.env }
if (-not (Test-Path apps/web/.env.local)) { Copy-Item apps/web/.env.example apps/web/.env.local }
```

Start PostgreSQL and Redis, then prepare the database:

```sh
npm run db:start
npm run db:generate
npm run db:deploy
npm run db:seed
```

Start each application in a separate terminal:

```sh
npm run dev:api
```

```sh
npm run dev:web
```

Open **http://127.0.0.1:3000**. The API runs on port **4000**, PostgreSQL on **5433**, and Redis on **6380**. The database seed inserts missing records without overwriting existing bookings. `npm run db:stop` stops the local services without deleting their volumes.

Events roll forward: the seed and the running API keep the next seven days of fixtures scheduled (a daily IPL match and FIFA friendly, and concerts and comedy every other day). Each sale opens 2–5 days before its event, so some dates are always on sale and others show a countdown. Past events stay in the database for ticket history but are no longer listed.

## Development commands

| Command | Use |
| --- | --- |
| `npm run typecheck` | Check both TypeScript workspaces |
| `npm test` | Run the automated test suites |
| `npm run build` | Build the API and website |
| `npm run check` | Run type checks, tests, and builds in order |
| `npm run test:deployment` | Build and test the Linux API with disposable Docker dependencies |
| `npm run simulate:traffic` | Run a bounded local concurrency experiment against two API processes |
| `npm run db:migrate -- --name describe_change` | Create a development migration |
| `npm run db:deploy` | Apply existing migrations |

Integration tests need the local database and Redis running with migrations applied. They create and clean up their own fixtures. The Docker deployment test creates separate containers and does not use the hosted database. GitHub Actions runs `npm run check` against fresh PostgreSQL and Redis services.

To check the public endpoints and frontend assets without creating records:

```sh
npm run deploy:check -- --api https://fairgate-4g7l.onrender.com --web https://fair-gate-web.vercel.app
```

## Project structure

```text
apps/api/
  prisma/             Schema, SQL migrations, seed, and local role-management command
  src/auth/           Passwords, sessions, validation, and authentication limits
  src/routes/         HTTP endpoints
  src/waiting-room.ts Atomic Redis queue operations
  src/booking-release.ts  Durable turn-release worker
  tests/              API and concurrency tests
  scripts/            Local traffic experiment and report calculations
apps/web/
  src/app/            Pages and Server Actions
  src/components/     Forms, venue map, sale countdown, waiting room, and event art
  src/lib/            Server-side API clients and display helpers
  tests/              Frontend state and API-origin tests
scripts/              Container and deployment checks
docs/                 Architecture, interview preparation, and deployment
```

## Measured local result

A 100-customer local burst across two API processes, with at most 20 concurrent joins, measured **236.16 ms p95 queue-join latency**. Two customers were admitted and 98 waited. A two-request seat race produced one booking and one expected conflict; all ten retries returned the original booking. All 10 scenario checks passed and fixture cleanup completed.

The [benchmark report and reproduction steps](docs/benchmarks/2026-09-21/README.md) include the original JSON, source revision, and environment. This is a bounded local experiment, not sustained production capacity. 

### Load test and metrics

A k6 spike test against a local stack, with one API container capped at 1 CPU, queued **1,000 customers arriving within 60 s with 0 errors at 140 ms p95 join latency** (about 200 req/s at peak). At 1,500 customers the API hit its CPU limit, mostly from password hashing. The API exposes Prometheus metrics at `/metrics`, and `docker compose --profile loadtest` starts Prometheus and Grafana with a dashboard. See the [results](docs/benchmarks/2026-12-09-k6/README.md) and the [how-to and concepts guide](docs/load-testing-and-metrics.md).

## Operator dashboard

Register a local account, then grant it the operator role:

```sh
npm run operator:set -- --email "your-email@example.com" --role OPERATOR
```

Open `/operations` while signed in. Use `--role CUSTOMER` to revoke access. This command deliberately accepts only the local development database. The dashboard shows a snapshot of inventory and queue counts for up to 50 upcoming shows.

## Scope

FairGate demonstrates booking correctness and shared admission control. It is not a payment platform, a bot-proof ticketing service, or a benchmark of production capacity. Email verification, password recovery, cancellation, refunds, temporary seat holds, and automatic show scheduling are not implemented. Free hosting may introduce cold starts and quota limits.

. Event artwork is drawn with CSS; no logos or photos are used. FairGate is not affiliated with the IPL, FIFA, or any team.
