# FairGate: architecture and interview guide

This guide describes the implementation in this repository. Use the code links to check each explanation and practise tracing a request rather than memorizing a script.

## 1. Explain the project in a minute

FairGate is a ticketing application for high-demand events (cricket, football, concerts) with a shared virtual waiting room. Each sale opens at a scheduled time; customers then join the queue, get a timed checkout turn, pick a stand on a venue map, and book up to four tickets per event. Redis coordinates admission across API processes. PostgreSQL enforces seat ownership, so two customers cannot successfully reserve the same seat even if both saw it as available. A request key makes retries return the original booking. A durable release job bridges the database commit and Redis so that a successful booking can free its turn even after a temporary failure.

The central distinction is **admission versus inventory**. Admission controls who can attempt a new booking. A database constraint determines who owns a seat. Neither the browser's timer nor its availability display is the authority.

## 2. Architecture and reasons for the stack

```mermaid
flowchart TB
    Browser[Browser: catalogue, forms, seat selection]
    Next[Next.js: pages and Server Actions]
    API[Express: validation and business rules]
    PG[(PostgreSQL: durable records)]
    Redis[(Redis: queue and request limits)]
    Worker[Release worker inside API process]
    Browser -->|HTTPS and session cookie| Next
    Next -->|HTTPS and bearer token| API
    API --> PG
    API --> Redis
    Worker -->|Read pending release rows| PG
    Worker -->|Complete matching checkout turn| Redis
    Worker -->|Remove completed job| PG
```

| Choice | Constraint it addresses | Tradeoff |
| --- | --- | --- |
| Next.js Server Actions | Forms can call a backend while keeping the session token out of browser JavaScript | Adds a server hop and requires a server-capable deployment |
| Separate Express API | Booking rules and shared admission are independent of page rendering; the API can also be tested directly | Two applications must be configured and deployed |
| PostgreSQL | Tickets need durability, relations, all-or-nothing writes, and enforceable uniqueness | Connections and transaction contention need limits |
| Prisma | Typed queries, nested transactional writes, and versioned migrations | Correctness still depends on understanding SQL constraints and generated behavior |
| Redis with Lua | Multiple callers must prune, check capacity, and promote customers without interleaving | Redis becomes a dependency for new admissions; scripts block other Redis work while executing |
| Database sessions | Logout should revoke an opaque session immediately | Authenticated requests query the session store |
| Database outbox | A booking commit and a Redis update cannot be one ordinary SQL transaction | Turn release can be delayed; a worker must retry safely |
| Docker and CI | Build and test the same API on Linux with known dependency versions | Adds build configuration and maintenance |

Redis is used primarily for coordination, not as a catalogue cache. There is no RabbitMQ, Kubernetes, GraphQL, payment gateway, or separate worker service in the current implementation.

## 3. Trace the customer journey

### Choosing a show and signing in

1. The homepage loads the catalogue through server-side API calls.
2. **Book tickets** submits a POST Server Action. Merely opening a page does not create queue membership.
3. If authentication is required, the server stores a ten-minute booking-intent cookie and sends the customer to sign-in.
4. Successful authentication sets the session cookie, validates the return path, consumes the matching intent, and joins the selected show's queue.
5. The show page displays either the waiting state or an admitted seat-selection form.

Read [booking-intent.ts](../apps/web/src/lib/booking-intent.ts), [authentication actions](../apps/web/src/app/actions/auth.ts), and [waiting-room actions](../apps/web/src/app/actions/waiting-room.ts).

### Joining the waiting room

The API verifies the session, request allowance, show time, and whether inventory exists. A Redis Lua script then performs the shared state transition atomically:

1. Use Redis's clock and remove expired memberships before renewing a heartbeat.
2. For a new explicit join, allocate a monotonically increasing sequence number and append the account to the waiting set.
3. Refresh a live waiter's lease without changing its order.
4. Fill available checkout positions from the front of the waiting set.
5. Return the account's state, queue position, deadline, server time, turn identity, how many people are waiting, and a wait estimate.

Clicking **Book tickets** sends the join request, so there is no separate "Join the queue" step. If a customer arrives on the show page some other way (a link from the home page, or the sale countdown ending while they watch), the page sends the join for them once. It never rejoins on its own after the customer chose to leave or after their turn ended. When the page sees `admitted`, it scrolls to seat selection.

**Estimating the wait.** The line is served by `capacity` checkout slots (2 here). If one turn takes `T` on average, the line moves forward by about `capacity / T` people per unit of time, so the customer at position `p` waits about `p × T / capacity`. This is Little's law applied to a queue with fixed servers. `T` is learned, not guessed: when a turn ends (booking, leaving, or running out of time), the Lua script folds its length into an exponentially weighted moving average, `avg = 0.8 × avg + 0.2 × length`, so recent turns matter most. Until any turn has finished, `T` is the full 2 minutes. The estimate is capped at `ceil(p / capacity) × 2 minutes`, the time if everyone ahead used their whole turn. Waiters who give up and drop out make the real wait shorter than the estimate, which is the safe direction to be wrong in. The page shows it as a ring that empties as the time counts down, and each live update replaces the countdown with a fresh estimate.

Read [waiting-room routes](../apps/api/src/routes/waiting-room.ts) and [Lua implementation](../apps/api/src/waiting-room.ts).

### Confirming a booking

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Next.js
    participant A as Express
    participant R as Redis
    participant D as PostgreSQL
    B->>W: Selected seats + request ID + turn ID
    W->>A: POST /bookings + session token
    A->>D: Authenticate and look up previous request
    alt Matching request already committed
        A-->>W: 200 original booking
    else New request
        A->>R: Apply allowance and validate active turn
        A->>D: Atomically create booking, seats, release job
        D-->>A: Committed booking
        A->>R: Release the matching turn and promote a waiter
        A->>D: Remove job if release succeeded
        A-->>W: 201 booking, even if release needs retry
    end
    W-->>B: Redirect to confirmation
```

The API authenticates the customer and validates the request before looking up a completed request key. For a new request, it applies the booking allowance, loads inventory and server-side prices, rejects a started show, and checks the Redis turn. A nested Prisma create commits the ticket, all selected seats, and the release job together. Unique-constraint conflicts are translated into specific HTTP errors. The frontend refreshes availability after a definite conflict.

Read [booking route](../apps/api/src/routes/bookings.ts), [input/response helpers](../apps/api/src/bookings.ts), [booking action](../apps/web/src/app/actions/bookings.ts), and [seat form](../apps/web/src/components/booking-form.tsx).

## 4. Database model and invariants

```mermaid
erDiagram
    Event ||--o{ Show : has
    Show ||--o{ ShowSection : has
    ShowSection ||--o{ ShowSeat : contains
    User ||--o{ Session : authenticates
    User ||--o{ Booking : owns
    Show ||--o{ Booking : receives
    Booking ||--|{ BookingSeat : includes
    ShowSeat ||--o| BookingSeat : reserved_by
    Booking ||--o| BookingRelease : schedules
```

| Record | Responsibility |
| --- | --- |
| Event / Show | Catalogue entry (league, tour) and one dated occurrence, with its UTC start and sale-open time |
| ShowSection | A stand with a name, tier, map position, and price |
| ShowSeat | Inventory identified by show and seat label (such as `PAV-C7`), belonging to one section |
| User / Session | Account identity, password hash, role, and expiring session-token hashes |
| Booking | Group reference, owner, show, request key, turn identity, total, and timestamp |
| BookingSeat | Each reserved seat and the unit price captured at booking time |
| BookingRelease | Pending cross-store work associated with a committed booking |

The most important constraints in [schema.prisma](../apps/api/prisma/schema.prisma) are:

- `BookingSeat(showId, seatLabel)` is unique: one owner for each seat in a show.
- `Booking(userId, requestId)` is unique: one persisted result per customer's request key.
- `Booking.turnId` is unique: one successful booking per checkout turn. It is nullable for legacy bookings.
- Composite foreign keys tie booked seats both to real inventory and to the same show as their parent booking.
- `User.email` is unique: concurrent registration cannot create duplicate accounts for the same normalized email.

Money is stored as integer paise. The API prices each seat from its section and sums them, ignoring any client-provided price. Seat prices and total are stored on the booking records; event/show descriptions are read from the catalogue when displaying a ticket.

### Sale-open time and the four-ticket limit

**Sale-open time.** Each show has `saleOpensAt`. Before it, `POST /waiting-room/:showId/join` and `POST /bookings` return `409 SALE_NOT_OPEN`. The page counts down from the API's `serverTime` plus time elapsed in the browser, so a wrong device clock cannot open the sale early; the server check is what actually enforces it. When the countdown ends, everyone joins at roughly the same moment and the existing FIFO queue orders them. (A real system might randomise everyone who arrived in the first few seconds, so the fastest connection doesn't always win. That is a possible next step.)

**Four tickets per customer.** The limit counts every seat the customer already holds for the show, across all their bookings. Inside the booking transaction the API runs `SELECT … FROM "User" … FOR UPDATE`, counts the customer's seats, and only then inserts. The row lock makes two requests from the same account run one after the other, so two tabs cannot each see "2 held" and both add 2. A customer already at the limit cannot join the queue either (`409 TICKET_LIMIT_REACHED`), so they don't use up a checkout slot someone else needs.

### Why checking availability first is insufficient

Two requests can both read A1 as available. A process-local mutex would protect only one server. PostgreSQL's unique constraint arbitrates concurrent writes across all API processes. The losing group transaction rolls back completely, including its other seats and release row.

This is a constraint-backed transactional design, not a Redis seat lock or a `SELECT FOR UPDATE` implementation. Be precise about which mechanism the code actually uses.

## 5. FIFO, deadlines, and fairness

Each show uses six Redis keys: a sorted set for FIFO sequence numbers, a sorted set for active deadlines, a sorted set for waiting leases, a sequence counter, a hash of turn identities, and a hash of turn-length stats (the running average and when each live turn started). Keys include a hash of the show ID with a shared Redis hash tag.

| Rule | Current value |
| --- | --- |
| Active checkout accounts per show | 2 |
| Checkout duration | 120 seconds, capped by show start |
| Waiting heartbeat lease | 60 seconds |
| Live updates | Server-Sent Events; 15 s heartbeat, streams renewed every 4 minutes |
| Fallback poll interval (only when the stream is down) | 5 seconds |
| Maximum queued accounts per show | 1,000 |
| Tickets per customer per show | 1–4, across all their bookings |
| Time-warning threshold | 30 seconds |

Repeated joins, faster polling, and extra streams do not improve a live account's FIFO position. Late heartbeats cannot reclaim expired positions because expiry is processed first. Leaving removes membership and can promote the next waiter in the same script. New explicit joins go to the tail.

Expiry and promotion occur when queue operations run; Redis key expiration alone does not execute promotion logic. With live updates, each API process with open streams also runs the queue script just after the next turn or heartbeat deadline, so the next customer is admitted on time even when nobody else touches the queue. The frontend's countdown is feedback based on a server deadline. Editing or hiding it cannot extend the authoritative turn.

Capacity counts accounts admitted to a show's checkout. It does **not** cap all HTTP traffic, all database queries, or the number of accounts one person can create. FIFO is defined by the order Redis processes joins, not the time someone clicked in a distant browser.

### Live updates with Server-Sent Events

The waiting page used to ask "where am I now?" every 5 seconds. Now it opens one long-lived HTTP response and the server writes to it only when something changes.

- **Why SSE and not WebSockets.** News only flows one way, from server to browser. Joining, leaving, and booking stay ordinary POST requests. SSE is plain HTTP, so it passes through proxies, works with the existing cookie and Bearer auth, and the browser's `EventSource` reconnects by itself.
- **The path.** Browser `EventSource('/shows/:id/live')` → a Next.js route handler on Vercel adds the session as a Bearer token and pipes the stream through → `GET /waiting-room/:id/events` on the API. The token never reaches the browser, and the API needs no CORS.
- **One refresh per show, not per customer.** Each API process groups its open streams by show (a "feed"). When the line moves, the feed runs one Lua script for all of its customers: renew their heartbeats, expire, promote, and return everyone's position. It writes an event only to streams whose state actually changed, and at most once a second per show, so a burst of 1,000 joins becomes a handful of refreshes.
- **Several API processes.** The change can happen on a different process from the one holding a customer's stream. Every queue script now reports whether the line moved; if it did, the process publishes the show ID on the Redis pub/sub channel `fairgate:waiting-room:moved`. Every process with a feed for that show refreshes it. Pub/sub can drop messages while a subscriber reconnects, so each feed also refreshes every 15 seconds regardless.
- **Presence.** An open stream counts as "the page is still open", so it renews the 60-second waiting heartbeat that polls used to renew. Close the tab and the stream closes, the renewals stop, and the place expires as before.
- **Timeouts.** The API writes an SSE comment (`: ping`) every 15 seconds so Render's proxy, Vercel, and the API's own 30-second idle socket timeout never see a quiet connection. The API ends each stream after 4 minutes with `retry: 3000`, and the browser reconnects; this keeps each Vercel function under the 5 minute Hobby limit and spreads streams across processes. On shutdown the API ends every stream first, so deploys still drain cleanly.
- **Fallback.** If the stream cannot connect (a blocking network, an old browser, Redis down, a 429), `EventSource` gives up, the page goes back to polling every 5 seconds, and tries the stream again after 10–60 seconds. Polling also still covers every error message, because the API's specific errors reach the page through ordinary requests.
- **Metrics.** `fairgate_queue_streams_open` (per process) and `fairgate_queue_stream_events_total`. Streams are counted in `fairgate_http_requests_total` but kept out of the latency histogram, since a 4-minute response would swamp it.

## 6. Idempotency and uncertain outcomes

The seat form generates a new UUID when the selection changes. It keeps the same UUID for a retry of that selection. The API normalizes seat order before comparing the request with an existing booking.

- Same customer, request key, show, and seats: return the original booking with `200`.
- Same key with a different show or seat set: return `409 REQUEST_ID_REUSED`.
- Concurrent copies of the same request: the database allows one insert; the other request retrieves that result.
- A new key after the same turn already succeeded: reject with `TURN_USED` when the uniqueness conflict identifies it.

Completed-request lookup precedes the new-booking allowance and admission checks. A customer can recover a known successful request after the turn expires, the show sells out, or Redis goes down, provided PostgreSQL and authentication remain available.

If a network timeout leaves the outcome unknown, the browser keeps the selection and offers **Retry same selection** or booking history. Starting a fresh request could otherwise create a second booking. Idempotency is scoped deduplication; it does not make network delivery exactly once.

## 7. The outbox and failure recovery

After PostgreSQL commits a ticket, Redis might fail before the turn is released. Rolling back the ticket is no longer possible, and reporting it as an ordinary booking failure would confuse the customer.

The solution is a `BookingRelease` row written in the same transaction as the ticket. The API immediately tries to complete the turn. If that fails, the row remains and the in-process worker retries. The worker checks every five seconds and processes at most 20 due jobs per batch.

Release compares the stored turn identity with the account's current Redis turn. A delayed job for an old booking cannot remove a newer turn. Deleting a completed job is safe to repeat. Multiple workers may attempt the same job; the operation must therefore remain idempotent rather than depend on exclusive ownership.

Read [booking-release.ts](../apps/api/src/booking-release.ts). This is eventual turn-release consistency across stores, not a distributed transaction. During an outage, customers may wait longer even though committed tickets are safe.

## 8. Authentication and protection boundaries

- Passwords use Argon2id, not reversible encryption. Current settings are 19,456 KiB memory, two iterations, and parallelism one.
- Session tokens contain 32 random bytes. PostgreSQL stores SHA-256 token hashes, not raw tokens.
- Sessions have a seven-day absolute expiry. Logout revokes the current session; other sign-ins remain valid.
- Next.js sets the cookie as HttpOnly, Secure in production, and SameSite=Lax. Server Actions translate it to an API bearer header.
- The API derives ownership from the session. A customer cannot provide another user ID to read or create their tickets. Missing and other customers' booking IDs both return `404`.
- Operator authorization reads the current database role. New accounts are customers; the bootstrap command only targets the local database.
- Return paths are restricted to local application paths. Queue entry is POST-only. These complement the framework's Server Action protections; they are not a complete security audit.

Read [sessions.ts](../apps/api/src/auth/sessions.ts), [passwords.ts](../apps/api/src/auth/passwords.ts), and [auth actions](../apps/web/src/app/actions/auth.ts).

Email verification and recovery are absent. Registration reports existing emails, and per-account allowances cannot prevent bulk-account abuse. Do not describe this as bot-proof.

## 9. Rate limits and service behavior

| Scope | Algorithm and allowance |
| --- | --- |
| Queue join/status/leave | Sliding window: 60 accepted attempts per account per minute, shared across shows and sessions |
| New booking attempts | Separate sliding window: 20 per account per minute |
| Login | Fixed window: 10 accepted attempts per normalized email per 15 minutes |
| Registration | Separate fixed window: 5 per normalized email per 15 minutes |
| Authentication service | Shared fixed window: 120 accepted attempts per minute |

Redis Lua makes prune/count/add atomic. Request-window members include a UUID so simultaneous attempts remain distinct. Auth service and email budgets are updated together; rejection does not extend their TTLs. The limits count accepted attempts, including attempts whose subsequent business operation fails, rather than only successful bookings or logins.

Clients receive `429` with `Retry-After`. Waiting/booking forms respect the cooldown, but a cooldown does not extend a waiting lease or checkout deadline. Redis outages fail new admission closed instead of falling back to an independent in-memory queue.

The web API deadline is five seconds. PostgreSQL pool connections and statements have short bounds; Redis operations are bounded to 1.5 seconds. These prevent indefinite waiting but can produce user-visible errors during cold starts. A client timeout does not prove that an in-flight database write failed.

## 10. API map

| Method and route | Purpose |
| --- | --- |
| `GET /health`, `GET /ready` | Process liveness; PostgreSQL and Redis readiness |
| `GET /events`, `GET /events/:id`, `GET /events/:id/shows` | Catalogue and upcoming dates, with sale-open times |
| `GET /shows/:id` | Show details, sections, seat availability, and server time for the countdown |
| `POST /auth/register`, `POST /auth/login` | Create account or session |
| `GET /auth/me`, `POST /auth/logout` | Identify or revoke the current session |
| `POST /waiting-room/:showId/join` | Explicitly enter the queue |
| `GET /waiting-room/:showId` | Status and heartbeat; does not auto-join |
| `POST /waiting-room/:showId/leave` | Leave queue or checkout |
| `POST /bookings` | Create or recover a group booking |
| `GET /bookings`, `GET /bookings/:id` | Owner-only ticket history and details |
| `GET /operations/shows` | Operator-only inventory and queue snapshot |

A group request contains `showId`, `seatLabels`, `requestId`, and `turnId`. Important errors include `ADMISSION_REQUIRED`, `SEAT_UNAVAILABLE`, `TURN_USED`, `REQUEST_ID_REUSED`, `SHOW_STARTED`, and `TOO_MANY_REQUESTS`. The API also accepts a legacy single `seatLabel`; the website sends the group format.

## 11. Operations, deployment, and observability

The website runs on Vercel; the Dockerized API runs on Render; Neon stores PostgreSQL data and Upstash supplies native Redis over TLS. The API image runs as a non-root user. A separate tools target contains migration/seed tooling. See [deployment.md](deployment.md) for exact settings.

`/health` can succeed while a dependency is unavailable. `/ready` probes both stores and returns `503` when unhealthy. Use it as the deployment health check. Shutdown marks the process as draining, stops new connections, finishes active work within a ten-second budget, stops the release worker, and closes data clients.

Request logs contain a generated request ID, route template, method, status, duration, and completion/abort outcome. They exclude bodies, credentials, query strings, and customer identifiers. A request ID diagnoses one HTTP attempt; a booking request key identifies a business operation across retries. They are different identifiers. The API's request ID is not currently forwarded into the frontend response.

The operator dashboard uses a repeatable-read PostgreSQL snapshot for seat counts, followed by a separate Redis observation. It reports unknown queue counts on Redis failure. It does not offer one atomic snapshot across both stores, historical monitoring, or proven Redis Cluster support.

### Running several API servers (scaling out)

**The problem.** Node runs your JavaScript on one thread, so one API process can use at most one CPU core. The load test showed that core filling up during a sign-up rush, mostly from Argon2 password hashing. Once it is full, requests wait in line behind each other and every route slows down at once.

**Scaling up vs scaling out.** Scaling up means a bigger machine. Scaling out means running several identical copies of the API and putting a load balancer in front, which hands each request to one of them. FairGate supports both kinds of extra copies:

- **Node cluster (several processes on one machine).** [cluster.ts](../apps/api/src/cluster.ts) starts a small primary process that forks one worker per CPU. All workers share one port; the primary accepts each connection and passes it to the workers in turn.
- **Several machines or containers.** Each runs the same image. Render's load balancer, or nginx in the local [compose.yaml](../compose.yaml), spreads requests across them.

**The rule that makes it work: no important state in one process's memory.** If a customer's place in line lived in one process, the next request might reach a different process that has never heard of them. So everything shared lives outside the processes. Sessions and tickets are in PostgreSQL; the waiting room and rate limits are in Redis; live-update news crosses processes over Redis pub/sub. That is why no "sticky sessions" are needed. Any process can answer any request.

**What still assumed one server, and the fix:**

| Single-server assumption | What goes wrong with several | Fix |
| --- | --- | --- |
| The release worker picks up pending release jobs | Every process grabs the same job at once | Each process **claims** a job first, with one conditional `UPDATE` that pushes its next-attempt time 30 s into the future. Postgres lets only one of two racing updates match, so one process wins. If that process crashes, the claim simply runs out and another process retries. |
| Every process tops up the demo shows at start and every 6 hours | Many processes write the same rows at the same moment | A short **Redis lock** (`SET NX` with an expiry) lets one process do it. The lock expires on its own if its holder dies, and only the holder may delete it. |
| `/metrics` counts this process's requests | With cluster workers, Prometheus would see one random worker per scrape | The worker that receives the scrape asks the primary, which adds all workers' numbers together. |
| A fixed database pool of 10 per process | 3 instances × 4 workers = 120 connections | `DATABASE_POOL_SIZE` makes it adjustable. Size it as instances × workers × pool and keep that under the database's limit. |

Migrations were already a separate release step, so several processes never race to change the schema at startup.

**How many workers?** One per CPU the container is allowed to use. That is the container's CPU limit, not the host's core count, which can be much bigger. Render's Free plan gives about 0.1 CPU, so the API stays a single process there: two processes would only take turns on the same slice of CPU. `WEB_CONCURRENCY` overrides the number.

**Evidence.** In a local k6 test of 1,500 customers in 60 s, one 1-CPU process was pinned at 100% CPU with a p95 of 9.1 s and 1.3% errors. Two processes (either two containers behind nginx, or one container with two cluster workers) brought p95 to about 30 ms with zero errors. See the [scale-out benchmark](benchmarks/2026-12-12-scale-out/README.md). The test ran on one machine, and the live Render service is still one Free instance.

**Cluster vs several machines.** Cluster is cheap and needs no load balancer, but one machine is still one point of failure. Several machines survive one going down, but each costs money and opens its own database connections. Adding copies only helps while the bottleneck is API CPU. If PostgreSQL or Redis is the bottleneck, more API copies make it worse.

## 12. Tests and evidence

Run `npm run check` with local dependencies and migrations ready. The suites cover authentication, authorization, queue ordering, request limits, runtime failures, tracing, frontend state, and concurrent booking behavior. Two independent API processes share the same stores in concurrency checks; this catches errors that a single-process test could miss.

Examples worth explaining:

- Overlapping seat groups: exactly one successful owner of a contested seat; no partial losing group.
- Concurrent identical request keys: one booking and recoverable retries.
- Different requests using one turn: at most one successful booking.
- Failed Redis release: ticket survives and a later worker attempt completes the release.
- Old release or retry after rejoining: the newer turn remains intact.
- Redis failure: new admissions fail, while already-committed booking retries remain recoverable.

`npm run test:deployment` checks the Linux image, native password hashing, migrations, runtime port, group conflicts, queue handoff, API restart, and graceful termination using disposable Docker dependencies.

`npm run simulate:traffic` runs a bounded local experiment through two APIs. It defaults to 100 customers and join concurrency 20, and reports p50/p95/max latency, status counts, and completion rate in ignored report files. Report the actual configuration, hardware, revision, and result if discussing performance. A small local concurrency experiment is not proof of internet-scale capacity.

### Live checks on 21 September 2026

The deployed API returned `200` for readiness, with both stores up, and returned the three real-film catalogue entries. The read-only deployment checker passed against the Vercel site, including homepage, sign-in form, and poster assets.

An approved live demo test used three labelled QA accounts: one in the browser and two through the API. Browser registration continued to the selected show; keyboard selection confirmed Interstellar matinee seats A1/A2 together for a demo total of INR 560. The confirmation had no checkout timer, the ticket appeared in history, and the third account moved from waiting to admitted. Booking history was visually checked at 390px width. The two API customers left and signed out afterward. The three accounts and one booking remain as demo records. Browser sign-out was submitted, but its final result was not observed before the review was interrupted.

These checks do not establish sustained-load capacity, complete mobile accessibility, all-browser compatibility, or independently inspected cookie flags. The cookie attributes above are documented from source; the browser check demonstrated a working authenticated HTTPS flow.

## 13. Limits and next design decisions

| Limitation | What a further implementation would require |
| --- | --- |
| No temporary seat holds or payments | Explicit hold/payment states, expiration, webhook idempotency, and compensation rules |
| Fixed demo screenings | A schedule-management workflow with new show IDs and preservation of historical tickets |
| Free-service sleep and quotas | Measured usage, hosting decisions, appropriate capacity, and a clear cold-start experience |
| Queue state loss | An explicit recovery policy; local Redis persistence alone is not high availability |
| No verified email or password recovery | Verified ownership, expiring recovery tokens, and abuse controls |
| No per-person purchase control | Identity and policy decisions beyond per-account rate limits |
| Growing query/results volume | Pagination, query-plan review, bounded pools, and measured indexing needs |
| In-process release worker | A separately supervised worker if release backlog or independent scaling justifies it |

Queue validation and the SQL write are separate operations. A request that already passed admission can commit around expiry or after a concurrent leave. Seat ownership and one-booking-per-turn remain protected by SQL, but strict admission validity at commit time is not guaranteed. Likewise, show start time is checked during request handling rather than locked to the exact commit timestamp.

Horizontal API scaling requires shared Redis, PostgreSQL, consistent queue rules, and the same auth-limit namespace; FairGate now has these (see "Running several API servers" above). Merely adding replicas can still exhaust database connections or Redis capacity. Measure the bottleneck first; a larger number of services is not itself a scaling strategy.

## 14. Questions to rehearse

1. **Why use Redis if PostgreSQL already prevents double booking?** Redis controls access to checkout; PostgreSQL owns durable inventory. They solve different problems.
2. **Why Lua instead of separate Redis calls?** Separate prune/count/promote calls can interleave and over-admit. One script makes that state transition atomic.
3. **What if the response is lost after commit?** Retry the same request key or read booking history. The persisted result is the authority.
4. **Why not use only JWTs?** Opaque database sessions make current-session revocation straightforward. JWTs would need an additional revocation design for equivalent behavior.
5. **What if Redis crashes immediately after booking?** The ticket and release job are already committed. Release retries later; the customer keeps the ticket.
6. **Why not use a distributed lock for seats?** Database uniqueness and a transaction already enforce the required invariant without a second lock's ownership/expiry problem.
7. **Does FIFO guarantee fairness for everyone?** Only among live account memberships in Redis join order. It does not identify unique humans or prevent bulk accounts.
8. **How would you run this on several servers?** Nothing important lives in one process's memory, so any copy can serve any request. The two jobs that every copy runs (turn release and demo-show top-up) are made safe with a database claim and a Redis lock. Then compare one copy with two under the same load test, and watch the database connection count.
9. **What would you improve first?** Choose an observed problem: cold-start experience, account recovery, scheduling, or a measured bottleneck. Explain the constraint before naming a tool.

## 15. A short demo and code-reading route

Start with the catalogue, choose a show, and explain automatic admission. With three separate accounts, show two checkout turns and a waiting customer. Confirm a two-seat group, point out its single reference and total, and show the next customer's admission. End in booking history. Real demo confirmations consume inventory, so choose available seats and do not reset the shared database for a presentation.

Before an interview, read these files in order:

1. [schema.prisma](../apps/api/prisma/schema.prisma): identify the three booking uniqueness constraints.
2. [routes/bookings.ts](../apps/api/src/routes/bookings.ts): trace a new request, successful replay, and seat conflict.
3. [waiting-room.ts](../apps/api/src/waiting-room.ts): trace expiry, FIFO promotion, and identity-checked release.
4. [booking-release.ts](../apps/api/src/booking-release.ts): explain why the job is durable and retries are safe.
5. [auth actions](../apps/web/src/app/actions/auth.ts) and [sessions.ts](../apps/api/src/auth/sessions.ts): trace cookie to bearer token to database identity.
6. [booking-form.tsx](../apps/web/src/components/booking-form.tsx): explain stable retries and why an uncertain selection is frozen.
7. [booking tests](../apps/api/tests/bookings.test.ts): choose one race and explain what would make it fail.

Practise changing a small rule locally: locate the checkout capacity or warning threshold, predict the affected behavior and tests, make the change, and verify the prediction. Explain the distinction between a product limit, a database invariant, and a display choice.
