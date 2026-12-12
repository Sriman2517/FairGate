import "dotenv/config";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { cpuBudget, workerCount } from "../src/cluster-config.js";

const database = new URL(process.env.DATABASE_URL ?? "http://missing.invalid");
const redisUrl = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6380");
if (database.hostname !== "127.0.0.1" || database.port !== "5433" || redisUrl.hostname !== "127.0.0.1" || redisUrl.port !== "6380") {
  throw new Error("Cluster tests require local PostgreSQL at 127.0.0.1:5433/fairgate and Redis at 127.0.0.1:6380/0.");
}

test("worker count follows the CPUs the container may really use", () => {
  // Render Free: 0.1 CPU on a 16-core host. Extra workers would only share that slice.
  assert.equal(cpuBudget(() => "10000 100000", 16), 0.1);
  assert.equal(workerCount({}, 0.1), 1);
  assert.equal(cpuBudget(() => "200000 100000\n", 16), 2);
  assert.equal(workerCount({}, 2), 2);
  assert.equal(workerCount({}, 1.5), 1);
  // No limit, or no cgroup file (macOS, Windows): unknown, so one process unless told otherwise.
  assert.equal(cpuBudget(() => "max 100000", 8), null);
  // cgroup v1 writes -1 for "no limit".
  assert.equal(cpuBudget(() => "-1 100000", 8), null);
  assert.equal(cpuBudget(() => "100000 100000", 8), 1);
  assert.equal(cpuBudget(() => { throw new Error("ENOENT"); }, 4), null);
  assert.equal(workerCount({}, null), 1);
  // A quota above the host's cores cannot give more than the cores.
  assert.equal(cpuBudget(() => "800000 100000", 4), 4);
  assert.equal(workerCount({ WEB_CONCURRENCY: "3" }, 0.1), 3);
  assert.equal(workerCount({ WEB_CONCURRENCY: "" }, 2), 2);
  for (const bad of ["0", "-1", "two", "1.5", "33"]) assert.throws(() => workerCount({ WEB_CONCURRENCY: bad }, 2), /WEB_CONCURRENCY/);
});

test("only one process runs a locked job at a time, and only the holder releases it", async () => {
  const { withJobLock, closeRedis, getRedis } = await import("../src/redis.js");
  try {
    const name = `test-${randomUUID()}`;
    let running = 0;
    let most = 0;
    const job = async () => {
      running += 1; most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 100));
      running -= 1;
      return "done";
    };
    const results = await Promise.all(Array.from({ length: 5 }, () => withJobLock(name, 10_000, job)));
    assert.equal(results.filter((result) => result === "done").length, 1);
    assert.equal(results.filter((result) => result === "skipped").length, 4);
    assert.equal(most, 1);
    // Released afterwards, so the next run can take it.
    assert.equal(await withJobLock(name, 10_000, job), "done");

    // A holder whose lock already ran out must not delete the next holder's lock.
    const redis = await getRedis();
    const key = `fairgate:job-lock:${name}`;
    await withJobLock(name, 10_000, async () => { await redis.set(key, "someone-else"); });
    assert.equal(await redis.get(key), "someone-else");
    await redis.del(key);
  } finally { await closeRedis(); }
});

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => typeof address === "object" && address ? resolve(address.port) : reject(new Error("No port")));
    });
  });
}

test("cluster mode: several workers share one port, metrics add up, and SIGTERM stops them all", async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const primary = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../src/cluster.ts", import.meta.url))], {
    env: { ...process.env, WEB_CONCURRENCY: "3", PORT: String(port), HOST: "127.0.0.1", NODE_ENV: "development", METRICS_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  primary.stderr.resume();
  const workerPids = new Set<number>();
  const exited = new Promise<number | null>((resolve) => primary.once("exit", (code) => resolve(code)));
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Only ${workerPids.size} of 3 workers started listening.`)), 45_000);
      let buffer = "";
      primary.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        for (let split; (split = buffer.indexOf("\n")) >= 0;) {
          const line = buffer.slice(0, split); buffer = buffer.slice(split + 1);
          try {
            const entry = JSON.parse(line);
            if (entry.event === "server_listening") workerPids.add(entry.pid);
          } catch { /* not a log line */ }
          if (workerPids.size === 3) { clearTimeout(timer); resolve(); }
        }
      });
      primary.once("exit", () => { clearTimeout(timer); reject(new Error("The cluster exited while starting.")); });
    });
    assert.equal(workerPids.size, 3);
    assert.ok(!workerPids.has(primary.pid!), "Workers are separate processes from the primary");

    // A new connection per request, so the primary spreads them over the workers.
    const requests = 30;
    for (let i = 0; i < requests; i += 1) {
      const response = await fetch(`${base}/health`, { headers: { Connection: "close" } });
      assert.equal(response.status, 200); await response.text();
    }
    // Whichever worker answers /metrics reports the whole machine: all 30 health checks.
    for (let i = 0; i < 3; i += 1) {
      const response = await fetch(`${base}/metrics`, { headers: { Connection: "close" } });
      assert.equal(response.status, 200);
      const body = await response.text();
      const counted = body.split("\n").filter((line) => line.startsWith("fairgate_http_requests_total{") && line.includes('route="/health"'))
        .reduce((total, line) => total + Number(line.split(" ").at(-1)), 0);
      assert.equal(counted, requests);
    }
  } finally {
    primary.kill("SIGTERM");
  }
  assert.equal(await exited, 0, "A clean drain exits 0");
  // Every worker has gone too.
  for (const pid of workerPids) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});
