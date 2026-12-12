import cluster, { type Worker } from "node:cluster";
import { workerCount } from "./cluster-config.js";
import { readApiConfig } from "./config.js";

// The API's entry point. It runs the API in one process, or in several worker processes
// on the same machine (Node's cluster module) when the machine has more than one CPU.
//
// Node runs JavaScript on one thread, so one process can keep at most one CPU core busy.
// With cluster mode, a small primary process starts N workers. They all share one port:
// the primary accepts each new connection and hands it to the workers in turn
// (round robin). Each worker is a full copy of the API with its own database pool and
// Redis connections. Everything shared (sessions, the queue, rate limits, jobs) already
// lives in PostgreSQL or Redis, so it does not matter which worker gets a request.

async function runPrimary(workers: number) {
  // Check the configuration once here, so a mistake fails fast instead of crash-looping workers.
  readApiConfig();
  const { serveClusterMetrics } = await import("./cluster-metrics.js");
  serveClusterMetrics();
  console.info(JSON.stringify({ event: "cluster_starting", workers }));

  let stopping = false;
  let recentCrashes = 0;
  const start = () => cluster.fork();
  for (let i = 0; i < workers; i += 1) start();

  // Replace a worker that dies unexpectedly, waiting longer after each crash in a row so a
  // broken dependency cannot turn into a fast restart loop.
  cluster.on("exit", (worker: Worker, code, signal) => {
    if (stopping) return;
    console.error(JSON.stringify({ event: "worker_exited", pid: worker.process.pid, code, signal }));
    const delayMs = Math.min(30_000, 1000 * 2 ** recentCrashes);
    recentCrashes += 1;
    setTimeout(start, delayMs).unref();
  });
  cluster.on("listening", () => {
    // A worker that is serving again ends the crash streak after a minute.
    setTimeout(() => { recentCrashes = 0; }, 60_000).unref();
  });

  // Render sends SIGTERM before replacing an instance. Pass it on so each worker drains its
  // requests and live streams, then exit once all of them have stopped.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      const running = Object.values(cluster.workers ?? {}).filter((worker): worker is Worker => worker !== undefined);
      let clean = true;
      let left = running.length;
      if (left === 0) process.exit(0);
      for (const worker of running) {
        worker.once("exit", (code) => {
          if (code !== 0) clean = false;
          left -= 1;
          if (left === 0) {
            console.info(JSON.stringify({ event: "cluster_stopped", clean }));
            process.exit(clean ? 0 : 1);
          }
        });
        worker.process.kill("SIGTERM");
      }
      // Workers give up on their own after 10 s; this is a backstop.
      setTimeout(() => process.exit(1), 15_000).unref();
    });
  }
}

const workers = cluster.isPrimary ? workerCount() : 1;
if (cluster.isPrimary && workers > 1) await runPrimary(workers);
else await import("./server.js");
