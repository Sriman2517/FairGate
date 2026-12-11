import "dotenv/config";
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { fixtureEvent, fixtureSeat, fixtureSection, fixtureShow } from "./helpers/fixtures.js";

const database = new URL(process.env.DATABASE_URL ?? "http://missing.invalid");
const redisUrl = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6380");
if (database.hostname !== "127.0.0.1" || database.port !== "5433" || redisUrl.hostname !== "127.0.0.1" || redisUrl.port !== "6380") {
  throw new Error("Live-update tests require local PostgreSQL at 127.0.0.1:5433/fairgate and Redis at 127.0.0.1:6380/0.");
}
const { prisma } = await import("../src/db.js");
const { getRedis, closeRedis } = await import("../src/redis.js");
const { waitingRoomKeys, waitingRoomRules } = await import("../src/waiting-room.js");
const { requestLimitKey } = await import("../src/request-limits.js");

interface StreamEvent { event: string; data: any }

// A minimal SSE reader: collects events as they arrive and lets a test wait for the next one.
function readStream(response: Response) {
  const events: StreamEvent[] = [];
  const waiters: (() => void)[] = [];
  let ended = false;
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  void (async () => {
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let split;
        while ((split = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, split); buffer = buffer.slice(split + 2);
          const event = block.match(/^event: (.*)$/m)?.[1];
          const data = block.match(/^data: (.*)$/m)?.[1];
          if (event && data) { events.push({ event, data: JSON.parse(data) }); waiters.splice(0).forEach((wake) => wake()); }
        }
      }
    } catch { /* cancelled */ }
    ended = true; waiters.splice(0).forEach((wake) => wake());
  })();
  return {
    events,
    get ended() { return ended; },
    async next(predicate: (event: StreamEvent) => boolean, timeoutMs = 6000): Promise<StreamEvent> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const found = events.find(predicate);
        if (found) return found;
        if (ended) throw new Error(`Stream ended before the expected event. Saw: ${JSON.stringify(events)}`);
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`Timed out waiting for an event. Saw: ${JSON.stringify(events)}`);
        await new Promise<void>((resolve) => { waiters.push(resolve); setTimeout(resolve, left); });
      }
    },
    async waitForEnd(timeoutMs = 6000) {
      const deadline = Date.now() + timeoutMs;
      while (!ended && Date.now() < deadline) await new Promise<void>((resolve) => { waiters.push(resolve); setTimeout(resolve, 200); });
      return ended;
    },
    cancel() { void reader.cancel().catch(() => undefined); },
  };
}

test("live waiting-room updates over Server-Sent Events", async (t) => {
  const runId = randomUUID();
  const eventId = `stream-test-${runId}`;
  const showIds = ["moves", "timer", "past"].map((name) => `${name}-${runId}`);
  const [movesShow, timerShow, pastShow] = showIds;
  const users = Array.from({ length: 6 }, (_unused, index) => ({
    id: randomUUID(), email: `stream-${index}-${runId}@fairgate.test`, token: randomBytes(32).toString("base64url"),
  }));
  const children: ChildProcess[] = [];
  const servers: string[] = [];
  const streams: ReturnType<typeof readStream>[] = [];

  async function startServer() {
    const child = fork(fileURLToPath(new URL("./helpers/booking-server.ts", import.meta.url)), {
      execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    children.push(child); child.stderr?.resume();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error("Stream test API startup timed out.")); }, 30000);
      child.on("message", (message: any) => {
        if (typeof message?.port === "number") { clearTimeout(timer); resolve(`http://127.0.0.1:${message.port}`); }
      });
      child.once("exit", () => { clearTimeout(timer); reject(new Error("Stream test API exited before listening.")); });
    });
  }
  function call(server: number, path: string, customer?: number, method = "GET") {
    const headers = new Headers();
    if (customer !== undefined) headers.set("Authorization", `Bearer ${users[customer].token}`);
    return fetch(`${servers[server]}${path}`, { method, headers });
  }
  async function join(customer: number, showId: string, server = 0) {
    const response = await call(server, `/waiting-room/${showId}/join`, customer, "POST");
    assert.equal(response.status, 200);
    return (await response.json()).waitingRoom;
  }
  async function openStream(customer: number, showId: string, server: number) {
    const response = await call(server, `/waiting-room/${showId}/events`, customer);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/);
    assert.equal(response.headers.get("cache-control"), "no-store, no-transform");
    const stream = readStream(response);
    streams.push(stream);
    return stream;
  }

  try {
    const tomorrow = new Date(Date.now() + 86400000);
    await prisma.$transaction([
      prisma.event.create({ data: fixtureEvent(eventId, "Stream test") }),
      prisma.show.createMany({ data: showIds.map((id) => fixtureShow(id, eventId, id === pastShow ? new Date(Date.now() - 60000) : tomorrow, 30000)) }),
      prisma.showSection.createMany({ data: showIds.map((id) => fixtureSection(id, 30000)) }),
      prisma.showSeat.createMany({ data: showIds.flatMap((showId) => [1, 2, 3].map((number) => fixtureSeat(showId, "A", number))) }),
      prisma.user.createMany({ data: users.map(({ id, email }) => ({ id, email, name: "Stream test", passwordHash: "synthetic-no-password-login" })) }),
      prisma.session.createMany({ data: users.map(({ id, token }) => ({ userId: id,
        tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: tomorrow })) }),
    ]);
    const redis = await getRedis();
    servers.push(...await Promise.all([startServer(), startServer()]));

    await t.test("the stream needs a signed-in customer and an upcoming show", async () => {
      const anonymous = await call(0, `/waiting-room/${movesShow}/events`);
      assert.equal(anonymous.status, 401); await anonymous.text();
      const started = await call(0, `/waiting-room/${pastShow}/events`, 0);
      assert.equal(started.status, 409); await started.text();
      const missing = await call(0, `/waiting-room/missing-${runId}/events`, 0);
      assert.equal(missing.status, 404); await missing.text();
    });

    await t.test("a change made on one API process reaches a stream held by another", async () => {
      assert.equal((await join(0, movesShow)).status, "admitted");
      assert.equal((await join(1, movesShow)).status, "admitted");
      assert.equal((await join(2, movesShow)).position, 1);
      assert.equal((await join(3, movesShow)).position, 2);
      // Customer 3 watches from process 1.
      const watcher = await openStream(3, movesShow, 1);
      const first = await watcher.next((event) => event.event === "state");
      assert.equal(first.data.status, "waiting"); assert.equal(first.data.position, 2); assert.equal(first.data.waitingCount, 2);
      // The open stream renews the waiting heartbeat, as a poll used to.
      const lease = await redis.zScore(waitingRoomKeys(movesShow)[2], users[3].id);
      assert.ok(lease! > Date.now() + waitingRoomRules.heartbeatMs - 5000);
      // Customer 0 gives up their turn through process 0: customer 2 is admitted and 3 moves up.
      const left = await call(0, `/waiting-room/${movesShow}/leave`, 0, "POST");
      assert.equal(left.status, 200); await left.text();
      const moved = await watcher.next((event) => event.event === "state" && event.data.position === 1, 4000);
      assert.equal(moved.data.status, "waiting"); assert.equal(moved.data.waitingCount, 1);
      // Customer 1 leaves too: customer 3's turn arrives on the stream, with a turn id for checkout.
      const second = await call(0, `/waiting-room/${movesShow}/leave`, 1, "POST");
      assert.equal(second.status, 200); await second.text();
      const admitted = await watcher.next((event) => event.event === "state" && event.data.status === "admitted", 4000);
      assert.ok(admitted.data.turnId); assert.ok(admitted.data.expiresAt);
    });

    await t.test("a stream ends after the customer leaves", async () => {
      const watcher = await openStream(2, movesShow, 0);
      assert.equal((await watcher.next((event) => event.event === "state")).data.status, "admitted");
      const left = await call(1, `/waiting-room/${movesShow}/leave`, 2, "POST");
      assert.equal(left.status, 200); await left.text();
      await watcher.next((event) => event.event === "state" && event.data.status === "not_joined", 4000);
      assert.ok(await watcher.waitForEnd());
    });

    await t.test("an expired turn admits the next customer with nobody polling", async () => {
      assert.equal((await join(0, timerShow)).status, "admitted");
      assert.equal((await join(1, timerShow)).status, "admitted");
      assert.equal((await join(4, timerShow)).position, 1);
      // Both checkout turns run out in about two seconds.
      const soon = Date.now() + 2000;
      await redis.zAdd(waitingRoomKeys(timerShow)[1], [{ value: users[0].id, score: soon }, { value: users[1].id, score: soon }]);
      const watcher = await openStream(4, timerShow, 1);
      assert.equal((await watcher.next((event) => event.event === "state")).data.status, "waiting");
      const admitted = await watcher.next((event) => event.event === "state" && event.data.status === "admitted", 5000);
      assert.ok(Date.now() >= soon);
      assert.ok(admitted.data.turnId);
    });
  } finally {
    for (const stream of streams) stream.cancel();
    await Promise.allSettled(children.map((child) => new Promise<void>((resolve) => {
      if (child.exitCode !== null) { resolve(); return; }
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      child.send("shutdown", (error) => { if (error) child.kill(); });
    })));
    try {
      await prisma.show.deleteMany({ where: { id: { in: showIds } } }).catch(async () => {
        await prisma.showSeat.deleteMany({ where: { showId: { in: showIds } } });
        await prisma.showSection.deleteMany({ where: { showId: { in: showIds } } });
        await prisma.show.deleteMany({ where: { id: { in: showIds } } });
      });
      await prisma.event.deleteMany({ where: { id: eventId } });
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
      await (await getRedis()).del(showIds.flatMap(waitingRoomKeys));
      await (await getRedis()).del(users.map(({ id }) => requestLimitKey(id, "waiting-room")));
    } finally { await closeRedis(); await prisma.$disconnect(); }
  }
});
