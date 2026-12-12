# Deployment and operations

FairGate runs as a Next.js website and a separate Express API. PostgreSQL and Redis are external services, so rebuilding the API container does not erase tickets or intentionally reset queue state.

| Component | Provider | Current endpoint |
| --- | --- | --- |
| Website | Vercel | https://fair-gate-web.vercel.app |
| API | Render | https://fairgate-4g7l.onrender.com |
| PostgreSQL | Neon | Connection stored in API environment settings |
| Redis | Upstash | Native TLS connection stored in API environment settings |

## Local prerequisites

Review and push the changes you intend to deploy. Both application hosts build the selected GitHub revision, not uncommitted local files. Keep credentials in provider settings or ignored local environment files.

Run local checks with the development database and Redis available:

```sh
npm run check
npm run test:deployment
```

The container test creates its own PostgreSQL/Redis containers and network, exercises the Linux API, and removes its own fixtures afterward. It retains Docker images and build cache. The local traffic simulator is not intended for the hosted database.

## Database and Redis configuration

Create a Neon database and a dedicated Upstash Redis database. Use PostgreSQL TLS with certificate verification, and the native Redis URL beginning with `rediss://`. The Upstash REST URL/token does not work with the project's Redis TCP client. Keep Redis eviction disabled so queue membership is not discarded as an ordinary cache entry.

Create a local deployment environment file once:

```powershell
if (-not (Test-Path .env.deploy)) { Copy-Item deploy/.env.example .env.deploy }
```

Fill in the actual credentials locally. The file is ignored by Git and excluded from the Docker build context. Preserve the existing development file at `apps/api/.env`.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Application PostgreSQL URL, usually the Neon pooled endpoint; use `sslmode=verify-full` |
| `DIRECT_DATABASE_URL` | Direct PostgreSQL URL for the migration CLI; same database and branch as the application URL |
| `REDIS_URL` | Upstash native Redis TLS URL |
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `AUTH_LIMIT_NAMESPACE` | `fairgate-demo`; keep consistent across API replicas |
| `WEB_CONCURRENCY` | Optional. Node cluster workers per instance. Leave unset: the API starts one worker per whole CPU of the container's CPU limit, and one process when there is no limit to read. That is 1 on the Free plan |
| `DATABASE_POOL_SIZE` | Optional, default `10`. Database connections per API process. Total = instances × workers × this; keep it under the database's connection limit |

The current seed imports the application's database client and therefore uses `DATABASE_URL`. `DIRECT_DATABASE_URL` affects the migration CLI through `prisma.config.ts`. Successful migrations alone do not prove that the seed's pooled connection and transaction deadlines will succeed.

## Migrations and initial catalogue

Build the administration image from the repository root:

```sh
docker build -f apps/api/Dockerfile --target tools -t fairgate-api-tools:deploy .
docker run --rm --env-file .env.deploy fairgate-api-tools:deploy npm run db:deploy
docker run --rm --env-file .env.deploy fairgate-api-tools:deploy npm run db:seed
```

These commands write to the database selected by `.env.deploy`. Verify that it names the intended deployment database. Migrations apply the checked-in SQL history; the seed inserts missing catalogue and inventory records without deleting users or tickets. Do not run reset or development migrations against the hosted database.

Migrations are an explicit release step. They do not run during a Docker build or normal API startup. Apply the matching schema before deploying application code that needs it. For an incompatible schema change, plan a maintenance window; a code rollback does not reverse a database migration.

The seed schedules the next seven days of demo events, and the API also creates the events and tops up shows on startup and every six hours, so the live demo does not run out of future dates. It only inserts missing shows, sections, and seats; existing shows and their bookings are never changed. Run `db:deploy` before starting the new API: the `events_and_sections` migration turns old movies into unlisted events and moves old seats into a "General" section (labels change from `A1` to `GEN-A1`) without deleting any booking.

## Render API settings

Import `render.yaml` as a Blueprint, or configure a Docker web service manually:

| Field | Value |
| --- | --- |
| Runtime / Language | Docker |
| Root Directory | Leave blank |
| Dockerfile Path | `apps/api/Dockerfile` |
| Docker Build Context | `.` |
| Docker Command | Leave blank |
| Instance Type | Free |
| Health Check Path | `/ready` |
| Auto-Deploy | Off; deploy reviewed releases manually |

The root must remain the repository root because the Dockerfile copies shared workspace manifests and the root lockfile. The final image starts `node dist/cluster.js` directly as the non-root `node` user. On an instance with less than 2 CPUs, such as Free (about 0.1 CPU), that is a single API process, exactly as before. The `tools` target is for one-off administration, not the web service.

Add `NODE_ENV`, `HOST`, `AUTH_LIMIT_NAMESPACE`, `DATABASE_URL`, and `REDIS_URL` from the table above. Render supplies `PORT`; the API listens on it. The API does not need `FAIRGATE_API_URL` or `DIRECT_DATABASE_URL` at runtime.

## Running several API servers

The API is ready to run as several processes. Everything they share lives in PostgreSQL or Redis: sessions, the waiting room, rate limits, live-update fan-out (Redis pub/sub), the booking release jobs (each one is claimed in the database before it runs), and the six-hourly demo-show top-up (a Redis lock lets one process do it). Migrations stay a separate release step and never run at startup. No sticky sessions are needed, including for live-update streams.

There are two ways to add processes, and both need a paid Render instance type:

- **More CPU per instance (Node cluster).** On an instance with 2 or more CPUs, the API starts one worker per CPU by itself. The smaller plans give less than 1 CPU (Free gives about 0.1), so they stay at one process; more workers would only share the same slice of CPU. If an instance does not report a CPU limit, the API also stays at one process; set `WEB_CONCURRENCY` to the instance's CPU count instead.
- **More instances.** Render's load balancer spreads requests across them. Free services cannot scale past one instance, and each extra instance is billed separately. The SIGTERM drain, `/ready` health check and browser reconnects already handle instances starting and stopping.

Before either, check the [Render pricing](https://render.com/pricing) and [scaling](https://render.com/docs/scaling) pages, and the database connection budget: every process opens up to `DATABASE_POOL_SIZE` connections. See [the scale-out benchmark](benchmarks/2026-12-12-scale-out/README.md) for what a second CPU did locally.

## Vercel website settings

Import the same GitHub repository into a personal Hobby project:

| Field | Value |
| --- | --- |
| Framework | Next.js |
| Root Directory | `apps/web` |
| Node.js | 22.x |
| Build, install, output | Detected Next.js/npm workspace defaults |
| Files outside root | Include workspace files if the setting is shown |
| Production environment variable | `FAIRGATE_API_URL=https://fairgate-4g7l.onrender.com` |

The API URL is server-only; it does not need a `NEXT_PUBLIC_` prefix. Do not copy database or Redis credentials into Vercel. Public cross-provider requests use HTTPS, so do not enable the local/private HTTP override. Keep Preview deployments disconnected from the live API unless a separate preview environment is intentionally configured.

Vercel can deploy automatically on connected-branch pushes. Coordinate frontend releases with the manually deployed API and schema.

## Verify a deployment

```sh
npm run deploy:check -- --api https://fairgate-4g7l.onrender.com --web https://fair-gate-web.vercel.app
```

This read-only check verifies API readiness, a nonempty catalogue, the homepage, and sign-in form. It retries readiness for up to 90 seconds to allow a sleeping service to wake. It does not create accounts or bookings.

For a release affecting booking behavior, also check in the HTTPS website:

1. Book tickets while signed out, authenticate, and confirm return to the chosen show.
2. With three separate demo accounts, verify two admissions and one waiting customer.
3. Confirm a group, check its price/reference/history, and verify admission for the waiter.
4. Check keyboard seat selection, narrow-screen scrolling, timer warning, and leave behavior.
5. Check sign-out and owner-only ticket access. Inspect Secure/HttpOnly cookie attributes in browser developer tools when reviewing authentication changes.

Live bookings consume demo seats. Use deliberate test accounts, and do not reset shared inventory as a routine verification step. Run races, outage injection, and load experiments against local disposable fixtures.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `open Dockerfile: no such file or directory` | Set Dockerfile Path to `apps/api/Dockerfile`; retain root context `.` |
| Native build paths such as `/opt/render/project/src` | Confirm Render is using Docker and the selected revision contains the Dockerfile |
| Missing TypeScript type packages | Confirm build dependencies are installed during the build stage; do not disable strict checking to hide errors |
| Migration succeeds but seed returns `P2028` | Check the seed's `DATABASE_URL` connection, database wake-up, and transaction-start deadline; the seed currently shares the API's short connection limits |
| SSL-mode warning | Specify `sslmode=verify-full` rather than disabling certificate verification |
| API starts but `/ready` returns `503` | Check PostgreSQL and Redis credentials, TLS, availability, and service logs |
| First page load fails after inactivity | Open API readiness, allow the free service to wake, then retry; the website has a bounded API deadline |
| Website cannot reach the API | Verify Vercel's Production `FAIRGATE_API_URL`, then redeploy if environment settings changed |
| `/` returns `404` on the API | The API root is not the website; use `/health`, `/ready`, or `/events` |

When source changes, rebuild the tools image before rerunning it. Old image tags continue to contain old code until rebuilt. `No pending migrations to apply` is a successful migration result. An npm update notice is informational.

## Operating limits

Free plans have usage limits and may sleep. Polling, readiness probes, and the release worker consume database/Redis operations while the API runs. Keep load experiments local and check provider dashboards before sharing a high-traffic link. This setup does not promise always-on availability or automatic failover.

Consult current provider documentation for plan limits and settings: [Render Free](https://render.com/docs/free), [Render Docker](https://render.com/docs/docker), [Vercel monorepos](https://vercel.com/docs/monorepos), [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Neon](https://neon.com/docs), and [Upstash Redis](https://upstash.com/docs/redis/overall/getstarted).
