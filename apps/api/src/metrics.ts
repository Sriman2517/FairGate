import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler } from "express";
import cluster from "node:cluster";
import client from "prom-client";
import { clusterMetricsReader } from "./cluster-metrics.js";
import { readApiConfig } from "./config.js";
import { routeLabel } from "./request-logging.js";

// One registry per API process. Prometheus scrapes each machine separately, so totals
// across machines are added up in PromQL with sum(). Cluster workers on one machine are
// added up before Prometheus sees them (see cluster-metrics.ts).
export const registry = new client.Registry();
// CPU, memory, garbage collection, and event-loop lag. Event-loop lag is the
// first thing to check when every route gets slow at once.
client.collectDefaultMetrics({ register: registry, prefix: "fairgate_" });

// Buckets are the upper edges, in seconds. Most API calls should land in the
// first few; the long tail shows up in the last ones.
const latencyBuckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export const httpRequestDuration = new client.Histogram({
  name: "fairgate_http_request_duration_seconds",
  help: "Time from receiving a request to finishing the response, by route pattern.",
  labelNames: ["method", "route", "status_code"] as const,
  buckets: latencyBuckets,
  registers: [registry],
});

export const httpRequests = new client.Counter({
  name: "fairgate_http_requests_total",
  help: "Requests that finished or were aborted, by route pattern and status code.",
  labelNames: ["method", "route", "status_code"] as const,
  registers: [registry],
});

export const httpErrors = new client.Counter({
  name: "fairgate_http_request_errors_total",
  help: "Requests that ended in a 5xx or were aborted before a response was sent.",
  labelNames: ["method", "route", "kind"] as const,
  registers: [registry],
});

export const checkoutDuration = new client.Histogram({
  name: "fairgate_checkout_duration_seconds",
  help: "Server time for POST /bookings, from the request arriving to the response, by outcome.",
  labelNames: ["outcome"] as const,
  buckets: latencyBuckets,
  registers: [registry],
});

export const waitingRoomCalls = new client.Counter({
  name: "fairgate_waiting_room_calls_total",
  help: "Waiting-room script calls by operation and the state the customer ended in.",
  labelNames: ["operation", "result"] as const,
  registers: [registry],
});

// The gauges are read from Redis at scrape time, so they show the shared queue,
// not this process's view. Every replica reports the same value: use max(), not sum().
const recentShows = new Map<string, number>();
const showWindowMs = 15 * 60_000;
const maxTrackedShows = 50;

export function noteWaitingRoomShow(showId: string) {
  recentShows.delete(showId);
  recentShows.set(showId, Date.now());
  // Bounded label set: forget the least recently used show beyond the cap.
  while (recentShows.size > maxTrackedShows) recentShows.delete(recentShows.keys().next().value!);
}

type RoomReader = (showIds: string[]) => Promise<{ waiting: number; admitted: number }[]>;
let readRooms: RoomReader | undefined;
// operations.ts registers the Redis reader; this avoids an import cycle.
export function setRoomReader(reader: RoomReader) { readRooms = reader; }

const queueUp = new client.Gauge({
  name: "fairgate_waiting_room_redis_up",
  help: "1 if the last scrape could read waiting-room counts from Redis, otherwise 0.",
  registers: [registry],
  // In cluster mode: 0 if any worker could not read Redis.
  aggregator: "min",
});

async function collectRooms(waiting: client.Gauge<"show_id">, admitted: client.Gauge<"show_id">) {
  waiting.reset();
  admitted.reset();
  const cutoff = Date.now() - showWindowMs;
  for (const [showId, seenAt] of recentShows) if (seenAt < cutoff) recentShows.delete(showId);
  const showIds = [...recentShows.keys()];
  if (!readRooms || showIds.length === 0) { queueUp.set(1); return; }
  try {
    const counts = await readRooms(showIds);
    showIds.forEach((showId, i) => {
      waiting.set({ show_id: showId }, counts[i]!.waiting);
      admitted.set({ show_id: showId }, counts[i]!.admitted);
    });
    queueUp.set(1);
  } catch {
    queueUp.set(0);
  }
}

// Both gauges come from one Redis read per scrape. prom-client collects metrics in
// parallel, so whichever gauge asks first starts the read and the other reuses it.
let lastRead: { at: number; done: Promise<void> } | undefined;
function refreshRooms() {
  if (!lastRead || Date.now() - lastRead.at > 1000) {
    lastRead = { at: Date.now(), done: collectRooms(waitingRoomWaiting, waitingRoomAdmitted) };
  }
  return lastRead.done;
}
export const waitingRoomWaiting: client.Gauge<"show_id"> = new client.Gauge({
  name: "fairgate_waiting_room_waiting",
  help: "Customers in line (with a live heartbeat) for each show this process served recently.",
  labelNames: ["show_id"] as const,
  registers: [registry],
  // Every cluster worker reads the same shared count from Redis: take one, do not add them.
  aggregator: "max",
  async collect() { await refreshRooms(); },
});
export const waitingRoomAdmitted: client.Gauge<"show_id"> = new client.Gauge({
  name: "fairgate_waiting_room_admitted",
  help: "Customers holding a checkout turn for each show this process served recently.",
  labelNames: ["show_id"] as const,
  registers: [registry],
  // Every cluster worker reads the same shared count from Redis: take one, do not add them.
  aggregator: "max",
  async collect() { await refreshRooms(); },
});

// In a cluster worker, /metrics answers for the whole machine, not just this worker.
const readMetrics = cluster.isWorker ? clusterMetricsReader(registry) : null;

export function httpMetrics(): RequestHandler {
  return (request, response, next) => {
    const stopTimer = httpRequestDuration.startTimer();
    let recorded = false;
    function record(aborted: boolean) {
      if (recorded) return;
      recorded = true;
      const labels = { method: methodLabel(request), route: routeLabel(request, response) };
      // A live-updates stream normally ends when the browser goes away. That is not an error,
      // and its length (minutes) would swamp the latency histogram, so only count it.
      if (response.locals.longLived) {
        httpRequests.inc({ ...labels, status_code: String(response.statusCode) });
        return;
      }
      const statusCode = aborted ? "aborted" : String(response.statusCode);
      httpRequests.inc({ ...labels, status_code: statusCode });
      if (aborted) httpErrors.inc({ ...labels, kind: "aborted" });
      else {
        stopTimer({ ...labels, status_code: statusCode });
        if (response.statusCode >= 500) httpErrors.inc({ ...labels, kind: "server" });
      }
    }
    response.once("finish", () => record(false));
    response.once("close", () => record(!response.writableFinished));
    next();
  };
}

const standardMethods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
function methodLabel(request: Request) {
  return standardMethods.has(request.method) ? request.method : "OTHER";
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

// Open in local development. In production it needs METRICS_TOKEN, or it does not exist.
export function metricsEndpoint(options: { token: string | null; production: boolean } = (() => {
  const config = readApiConfig();
  return { token: config.metricsToken, production: config.production };
})()): RequestHandler {
  const expected = options.token ? digest(options.token) : null;
  return async (request, response) => {
    if (expected) {
      const sent = request.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
      // Compare fixed-length digests so the check takes the same time for every guess.
      if (!sent || !timingSafeEqual(digest(sent), expected)) {
        response.set("WWW-Authenticate", "Bearer").status(401).json({ error: { code: "UNAUTHENTICATED", message: "A metrics token is required." } });
        return;
      }
    } else if (options.production) {
      response.status(404).json({ error: { code: "NOT_FOUND", message: "Not found." } });
      return;
    }
    let body: string;
    try {
      body = readMetrics ? await readMetrics() : await registry.metrics();
    } catch {
      response.set("Retry-After", "5").status(503).json({ error: { code: "METRICS_UNAVAILABLE", message: "Metrics are temporarily unavailable." } });
      return;
    }
    response.set("Cache-Control", "no-store").type(registry.contentType).send(body);
  };
}
