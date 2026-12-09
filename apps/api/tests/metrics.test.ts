import assert from "node:assert/strict";
import test from "node:test";
import express, { Router } from "express";
import { readApiConfig } from "../src/config.js";
import { logRouteGroup } from "../src/request-logging.js";
import { httpMetrics, metricsEndpoint, registry } from "../src/metrics.js";

const localEnv = { DATABASE_URL: "postgresql://fairgate:fairgate_dev@127.0.0.1:5433/fairgate" };
const token = "a-long-local-metrics-token-for-tests";

async function serve(options: Parameters<typeof metricsEndpoint>[0], run: (url: string) => Promise<void>) {
  const app = express();
  app.use(httpMetrics());
  app.get("/metrics", metricsEndpoint(options));
  const orders = Router();
  orders.get("/:orderId", (_request, response) => { response.json({ ok: true }); });
  orders.get("/:orderId/fail", (_request, response) => { response.status(503).json({ ok: false }); });
  app.use("/orders", logRouteGroup("/orders"), orders);
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    const address = server.address(); assert.ok(address && typeof address !== "string");
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("/metrics is open in development and absent in production without a token", async () => {
  await serve({ token: null, production: false }, async (url) => {
    const response = await fetch(`${url}/metrics`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/plain/);
    assert.match(await response.text(), /fairgate_http_request_duration_seconds/);
  });
  await serve({ token: null, production: true }, async (url) => {
    assert.equal((await fetch(`${url}/metrics`)).status, 404);
  });
});

test("/metrics requires the bearer token when one is configured", async () => {
  await serve({ token, production: true }, async (url) => {
    assert.equal((await fetch(`${url}/metrics`)).status, 401);
    assert.equal((await fetch(`${url}/metrics`, { headers: { Authorization: "Bearer wrong-token-of-a-similar-length!!" } })).status, 401);
    assert.equal((await fetch(`${url}/metrics`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
  });
});

test("HTTP metrics use the route pattern, never the real URL, and count 5xx as errors", async () => {
  registry.resetMetrics();
  await serve({ token: null, production: false }, async (url) => {
    await fetch(`${url}/orders/customer-secret-1`);
    await fetch(`${url}/orders/customer-secret-2`);
    await fetch(`${url}/orders/customer-secret-3/fail`);
    const text = await (await fetch(`${url}/metrics`)).text();
    assert.doesNotMatch(text, /customer-secret/);
    assert.match(text, /fairgate_http_requests_total\{method="GET",route="\/orders\/:orderId",status_code="200"\} 2/);
    assert.match(text, /fairgate_http_request_errors_total\{method="GET",route="\/orders\/:orderId\/fail",kind="server"\} 1/);
    assert.match(text, /fairgate_http_request_duration_seconds_count\{method="GET",route="\/orders\/:orderId",status_code="200"\} 2/);
  });
});

test("config validates the metrics token and keeps the load-test auth override out of production", () => {
  assert.equal(readApiConfig(localEnv).metricsToken, null);
  assert.equal(readApiConfig({ ...localEnv, METRICS_TOKEN: token }).metricsToken, token);
  assert.throws(() => readApiConfig({ ...localEnv, METRICS_TOKEN: "short" }), /METRICS_TOKEN/);
  assert.equal(readApiConfig({ ...localEnv, AUTH_SERVICE_LIMIT_PER_MINUTE: "5000" }).authServiceLimit, 5000);
  assert.throws(() => readApiConfig({ ...localEnv, AUTH_SERVICE_LIMIT_PER_MINUTE: "0" }), /positive integer/);
  assert.throws(() => readApiConfig({ DATABASE_URL: "postgresql://u:p@db.example.com/fairgate", REDIS_URL: "rediss://cache.example.com",
    NODE_ENV: "production", AUTH_SERVICE_LIMIT_PER_MINUTE: "5000" }), /not allowed in production/);
});
