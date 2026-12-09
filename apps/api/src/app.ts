import { logRouteGroup, requestLogging } from "./request-logging.js";
import express, { type ErrorRequestHandler } from "express";
import { eventsRouter } from "./routes/events.js";
import { authRouter } from "./routes/auth.js";
import { showsRouter } from "./routes/shows.js";
import { bookingsRouter } from "./routes/bookings.js";
import { waitingRoomRouter } from "./routes/waiting-room.js";
import { WaitingRoomUnavailable } from "./redis.js";
import { WaitingRoomClosed, WaitingRoomFull } from "./waiting-room.js";
import { RequestLimitExceeded } from "./request-limits.js";
import { operationsRouter } from "./routes/operations.js";
import { AuthLimitExceeded, AuthUnavailable } from "./auth/limits.js";
import { createReadiness } from "./readiness.js";
import { lifecycle } from "./lifecycle.js";
import { prisma } from "./db.js";
import { runRedis } from "./redis.js";
import { httpMetrics, metricsEndpoint } from "./metrics.js";

export const app = express();
app.disable("x-powered-by");
app.use(requestLogging());
app.use(httpMetrics());
app.use((_request, response, next) => {
  if (lifecycle.draining) {
    response.set("Cache-Control", "no-store").set("Connection", "close").set("Retry-After", "5")
      .status(503).json({ error: { code: "SERVER_DRAINING", message: "Please retry shortly." } });
    return;
  }
  next();
});

app.get("/health", (_request, response) => {
  response.set("Cache-Control", "no-store").status(200).json({ status: "ok", service: "fairgate-api" });
});
// Open locally; needs METRICS_TOKEN in production, where it is otherwise a 404.
app.get("/metrics", metricsEndpoint());
app.get("/ready", createReadiness({ database: () => prisma.$queryRaw`SELECT 1`, redis: () => runRedis((connection) => connection.ping()) }, () => lifecycle.draining));

app.use("/events", logRouteGroup("/events"), eventsRouter);
// Availability and customer-specific data must be fetched fresh, including errors.
app.use(["/auth", "/shows", "/bookings", "/waiting-room", "/operations"], (_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});
app.use("/auth", logRouteGroup("/auth"), express.json({ limit: "4kb", strict: false }), authRouter);
app.use("/shows", logRouteGroup("/shows"), showsRouter);
app.use("/bookings", logRouteGroup("/bookings"), express.json({ limit: "4kb", strict: false }), bookingsRouter);
app.use("/waiting-room", logRouteGroup("/waiting-room"), waitingRoomRouter);
app.use("/operations", logRouteGroup("/operations"), operationsRouter);

const handleError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  if (error instanceof AuthLimitExceeded) {
    response.set("Retry-After", String(error.retryAfterSeconds)).status(429).json({
      error: { code: "TOO_MANY_ATTEMPTS", message: `Too many attempts. Try again in ${error.retryAfterSeconds} seconds.` },
    });
    return;
  }
  if (error instanceof AuthUnavailable) {
    response.set("Retry-After", "5").status(503).json({ error: { code: "AUTH_UNAVAILABLE", message: "Sign-in is temporarily unavailable. Please try again shortly." } });
    return;
  }
  if (error instanceof WaitingRoomUnavailable) {
    response.set("Retry-After", "5").status(503).json({
      error: { code: "WAITING_ROOM_UNAVAILABLE", message: "The waiting room is unavailable. Please try again shortly." },
    });
    return;
  }
  if (error instanceof RequestLimitExceeded) {
    response.set("Retry-After", String(error.retryAfterSeconds)).status(429).json({
      error: { code: "TOO_MANY_REQUESTS", message: "Too many requests. Please wait before trying again." },
    });
    return;
  }
  if (error instanceof WaitingRoomFull) {
    response.set("Retry-After", "5").status(429).json({
      error: { code: "WAITING_ROOM_FULL", message: "The waiting room is full. Please try again shortly." },
    });
    return;
  }
  if (error instanceof WaitingRoomClosed) {
    response.status(409).json({ error: { code: "SHOW_STARTED", message: "This event has already started." } });
    return;
  }
  if (error?.type === "entity.parse.failed") {
    response.status(400).json({ error: { code: "INVALID_JSON", message: "Send a valid JSON body." } });
    return;
  }
  if (error?.type === "entity.too.large") {
    response.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "The request body is too large." } });
    return;
  }
  // The completion log records this 500 with its request ID; never log error payloads.
  response.status(500).json({
    error: { code: "INTERNAL_SERVER_ERROR", message: "Something went wrong. Please try again." },
  });
};

app.use(handleError);
