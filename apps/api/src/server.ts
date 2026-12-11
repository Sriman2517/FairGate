import { startReleaseWorker } from "./booking-release.js";
import { app } from "./app.js";
import { readApiConfig } from "./config.js";
import { prisma } from "./db.js";
import { closeRedis } from "./redis.js";
import { createShutdown, lifecycle } from "./lifecycle.js";
import { scheduleDemoShows, upsertDemoEvents } from "./demo-catalogue.js";
import { closeQueueStreams } from "./queue-stream.js";

const { host, port } = readApiConfig();

const server = app.listen(port, host, () => {
  console.info(JSON.stringify({ event: "server_listening", host, port }));
});
server.headersTimeout = 10_000;
server.requestTimeout = 15_000;
server.setTimeout(30_000, (socket) => socket.destroy());
const stopReleases = startReleaseWorker();
// Keep a week of demo events ahead of today. A failure only delays new shows.
// The events themselves are upserted first, so a fresh deploy works without running the seed.
function scheduleShows() {
  upsertDemoEvents(prisma).then(() => scheduleDemoShows(prisma)).then((shows) => console.info(JSON.stringify({ event: "demo_shows_scheduled", shows })),
    () => console.error(JSON.stringify({ event: "demo_shows_schedule_failed" })));
}
scheduleShows();
setInterval(scheduleShows, 6 * 60 * 60 * 1000).unref();
const shutdown = createShutdown(server, [async () => { await stopReleases(); await Promise.all([prisma.$disconnect(), closeRedis()]); }], () => {
  lifecycle.draining = true;
  // Live-update streams never finish on their own. End them so the server can close;
  // browsers reconnect to another process.
  closeQueueStreams();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void shutdown().then((clean) => {
      console.info(JSON.stringify({ event: "server_stopped", clean }));
      process.exit(clean ? 0 : 1);
    });
  });
}
server.on("error", () => {
  console.error("The API listener failed. Check HOST, PORT, and whether the port is already occupied.");
  void shutdown().then(() => process.exit(1));
});
