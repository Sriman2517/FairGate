import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Request, RequestHandler, Response } from "express";

export interface RequestLog {
  event: "http_request";
  timestamp: string;
  requestId: string;
  method: string;
  route: string;
  statusCode: number | null;
  durationMs: number;
  outcome: "completed" | "aborted";
}

type LogWriter = (entry: RequestLog) => void;
const standardMethods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

// A bounded route label: the declared pattern (never the real URL), so IDs in paths
// cannot create a new log value or metric series per customer.
export function routeLabel(request: Request, response: Response) {
  const group: string = response.locals.logRouteGroup ?? "";
  // Express stores the declared route pattern here, not the actual customer URL.
  const pattern: unknown = request.route?.path;
  return typeof pattern === "string" ? `${group}${pattern}` : group ? `${group}/*` : "unmatched";
}

// Call with a literal mount path from app.ts, never with a request URL or parameter.
export function logRouteGroup(group: string): RequestHandler {
  return (_request, response, next) => {
    response.locals.logRouteGroup = group;
    next();
  };
}

export function requestLogging(write: LogWriter = (entry) => console.info(JSON.stringify(entry))): RequestHandler {
  return (request, response, next) => {
    const requestId = randomUUID();
    const started = performance.now();
    let logged = false;
    // Incoming IDs are untrusted. Each API attempt receives a new server-generated ID.
    response.set("X-Request-ID", requestId);

    function record(outcome: RequestLog["outcome"]) {
      if (logged) return;
      logged = true;
      const route = routeLabel(request, response);
      const entry: RequestLog = {
        event: "http_request", timestamp: new Date().toISOString(), requestId,
        method: standardMethods.has(request.method) ? request.method : "OTHER",
        route, statusCode: outcome === "completed" ? response.statusCode : null,
        durationMs: Math.round((performance.now() - started) * 100) / 100, outcome,
      };
      // A broken log destination must not turn a completed response into a crash.
      try { write(entry); } catch { /* A logging failure must not interrupt the response. */ }
    }

    response.once("finish", () => record("completed"));
    response.once("close", () => record(response.writableFinished ? "completed" : "aborted"));
    next();
  };
}
