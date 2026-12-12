import cluster from "node:cluster";
import { randomUUID } from "node:crypto";
import client from "prom-client";

// In cluster mode each worker counts only its own requests, and any worker can receive
// Prometheus's scrape. So the worker that gets GET /metrics asks the primary, the primary
// collects every worker's numbers over the cluster's message channel and adds them up
// (prom-client's AggregatorRegistry), and the worker sends back the total. Prometheus
// then sees one machine, whichever worker answered.

const requestType = "fairgate:metrics-request";
const responseType = "fairgate:metrics-response";

// Primary side.
export function serveClusterMetrics() {
  const aggregator = new client.AggregatorRegistry();
  cluster.on("message", (worker, message: { type?: string; id?: string }) => {
    if (message?.type !== requestType) return;
    aggregator.clusterMetrics().then(
      (body) => worker.send({ type: responseType, id: message.id, body }),
      () => worker.send({ type: responseType, id: message.id, error: true }),
    );
  });
}

// Worker side. Lets the primary read this worker's registry, and returns a function that
// fetches the whole machine's metrics.
export function clusterMetricsReader(registry: client.Registry) {
  // Constructing it in a worker installs prom-client's listener for the primary's requests.
  new client.AggregatorRegistry();
  client.AggregatorRegistry.setRegistries([registry]);
  const pending = new Map<string, { resolve: (body: string) => void; reject: (error: Error) => void }>();
  process.on("message", (message: { type?: string; id?: string; body?: string; error?: boolean }) => {
    if (message?.type !== responseType || !message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error || typeof message.body !== "string") request.reject(new Error("Cluster metrics unavailable"));
    else request.resolve(message.body);
  });
  return () => new Promise<string>((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Cluster metrics timed out")); }, 6000);
    pending.set(id, {
      resolve: (body) => { clearTimeout(timer); resolve(body); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    process.send!({ type: requestType, id });
  });
}
