import { randomUUID } from "node:crypto";
import type { Response } from "express";
import client from "prom-client";
import { registry } from "./metrics.js";
import { runRedis, subscribe, subscriberReady } from "./redis.js";
import { onRoomMoved, refreshWaitingRoom, type WaitingRoomState } from "./waiting-room.js";

// Live waiting-room updates over Server-Sent Events (SSE).
//
// Each browser keeps one GET /waiting-room/:showId/events request open. This process
// groups its open streams by show (a "feed"). When anything in a show's line changes, the
// feed runs ONE Redis script for all of its customers and writes an event only to the
// streams whose state actually changed.
//
// Several API processes can hold streams for the same show, and the change may happen on
// any of them. So every change is also published on a Redis pub/sub channel, and every
// process that holds a feed for that show refreshes it.
export const queueStreamRules = {
  // An SSE comment line every 15 s keeps proxies and load balancers from closing an idle stream.
  heartbeatMs: 15_000,
  // Even with no news, refresh this often. This renews the 60 s waiting heartbeat for
  // customers with an open page, and covers any pub/sub message that was lost.
  refreshMs: 15_000,
  // Coalesce bursts (for example 1,000 joins in a second) into at most one refresh per second per show.
  minRefreshGapMs: 1000,
  // End each stream after 4 minutes. The browser reconnects by itself, which spreads
  // streams across API processes and stays under the website host's 5 minute function limit.
  lifetimeMs: 240_000,
  // Tells the browser's EventSource how long to wait before reconnecting.
  retryMs: 3000,
  // One customer may have a few tabs open; older streams beyond this are closed.
  maxStreamsPerUser: 3,
};

const channel = "fairgate:waiting-room:moved";
// Lets a process ignore its own announcements: it has already refreshed its feed.
const instanceId = randomUUID();

const streamsOpen = new client.Gauge({
  name: "fairgate_queue_streams_open",
  help: "Live waiting-room update streams currently open on this API process.",
  registers: [registry],
});
const streamEvents = new client.Counter({
  name: "fairgate_queue_stream_events_total",
  help: "Events written to live waiting-room streams, by event type.",
  labelNames: ["event"] as const,
  registers: [registry],
});

interface Stream {
  userId: string;
  response: Response;
  // The last state written, so an unchanged state is not sent again.
  lastSent: string | null;
  close: () => void;
}

class ShowFeed {
  readonly streams = new Set<Stream>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dueAt = Infinity;
  private running = false;
  private rerun = false;
  private lastRun = 0;

  constructor(readonly showId: string, readonly startsAt: Date) {}

  // Ask for a refresh in about delayMs, never sooner than minRefreshGapMs after the last one.
  schedule(delayMs = 0) {
    if (this.running) { if (delayMs === 0) this.rerun = true; return; }
    const at = Math.max(Date.now() + delayMs, this.lastRun + queueStreamRules.minRefreshGapMs);
    if (this.timer && this.dueAt <= at) return;
    clearTimeout(this.timer);
    this.dueAt = at;
    this.timer = setTimeout(() => void this.refresh(), Math.max(0, at - Date.now()));
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async refresh() {
    this.timer = undefined;
    this.dueAt = Infinity;
    if (this.streams.size === 0) return;
    this.running = true;
    this.lastRun = Date.now();
    let nextInMs = subscriberReady() ? queueStreamRules.refreshMs : 5000;
    try {
      const userIds = [...new Set([...this.streams].map((stream) => stream.userId))];
      const snapshot = await refreshWaitingRoom(this.showId, this.startsAt, userIds);
      if (snapshot.closed) {
        for (const stream of [...this.streams]) { send(stream, "closed", {}); stream.close(); }
        return;
      }
      if (snapshot.changed) void publishMoved(this.showId);
      for (const stream of this.streams) {
        const state = snapshot.states.get(stream.userId);
        if (state) sendState(stream, state);
      }
      // Come back just after the next turn or heartbeat runs out, so the next person
      // is admitted promptly even if nobody else touches the queue.
      if (snapshot.nextWakeAt) nextInMs = Math.min(nextInMs, Math.max(0, snapshot.nextWakeAt - snapshot.now + 50));
    } catch {
      // Redis is unavailable. End the streams: the browser falls back to polling, which
      // reports the outage to the customer and keeps retrying.
      for (const stream of [...this.streams]) stream.close();
      return;
    } finally {
      this.running = false;
    }
    if (this.rerun) { this.rerun = false; this.schedule(0); } else this.schedule(nextInMs);
  }
}

const feeds = new Map<string, ShowFeed>();
const streamsByUser = new Map<string, Stream[]>();

function send(stream: Stream, event: string, data: unknown) {
  stream.response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  streamEvents.inc({ event });
}

function sendState(stream: Stream, state: WaitingRoomState) {
  // serverTime changes on every refresh; only a real change in the customer's state is news.
  const { serverTime: _serverTime, ...meaningful } = state;
  const key = JSON.stringify(meaningful);
  if (key === stream.lastSent) return;
  stream.lastSent = key;
  send(stream, "state", state);
  // The stream's job ends when the customer is no longer in line or in checkout.
  if (state.status === "not_joined") stream.close();
}

async function publishMoved(showId: string) {
  try {
    await runRedis((connection) => connection.publish(channel, `${instanceId}|${showId}`));
  } catch { /* Other processes still catch up on their regular refresh. */ }
}

// Called by waiting-room.ts whenever a join, leave, booking, or expiry moved the line.
onRoomMoved((showId) => {
  feeds.get(showId)?.schedule();
  void publishMoved(showId);
});

let subscribing: Promise<void> | undefined;
function ensureSubscribed() {
  subscribing ??= subscribe(channel, (message) => {
    const [from, showId] = message.split("|");
    if (from !== instanceId && showId) feeds.get(showId)?.schedule();
  }).catch(() => { subscribing = undefined; });
}

// Open an SSE stream for an already authenticated customer and a show that is on sale.
export function openQueueStream(response: Response, userId: string, showId: string, startsAt: Date) {
  ensureSubscribed();
  response.locals.longLived = true;
  response.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    Connection: "keep-alive",
    // Ask any buffering proxy (such as nginx) to pass each event through immediately.
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();
  response.socket?.setNoDelay(true);
  response.write(`retry: ${queueStreamRules.retryMs}\n\n`);

  let feed = feeds.get(showId);
  if (!feed) { feed = new ShowFeed(showId, startsAt); feeds.set(showId, feed); }
  const heartbeat = setInterval(() => response.write(": ping\n\n"), queueStreamRules.heartbeatMs);
  const lifetime = setTimeout(() => stream.close(), queueStreamRules.lifetimeMs);
  let closed = false;
  const stream: Stream = {
    userId, response, lastSent: null,
    close() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat); clearTimeout(lifetime);
      feed!.streams.delete(stream);
      if (feed!.streams.size === 0 && feeds.get(showId) === feed) { feed!.stop(); feeds.delete(showId); }
      const mine = streamsByUser.get(userId)?.filter((other) => other !== stream) ?? [];
      if (mine.length) streamsByUser.set(userId, mine); else streamsByUser.delete(userId);
      streamsOpen.dec();
      if (!response.writableEnded) response.end();
    },
  };
  feed.streams.add(stream);
  streamsOpen.inc();
  const mine = [...(streamsByUser.get(userId) ?? []), stream];
  streamsByUser.set(userId, mine);
  while (mine.length > queueStreamRules.maxStreamsPerUser) mine.shift()!.close();
  response.on("close", () => stream.close());
  // Send the customer's current state straight away.
  feed.schedule();
}

// On shutdown, end every stream so the server can close. Browsers reconnect to another process.
export function closeQueueStreams() {
  for (const feed of [...feeds.values()]) for (const stream of [...feed.streams]) stream.close();
}

export function openStreamCount() {
  let count = 0;
  for (const feed of feeds.values()) count += feed.streams.size;
  return count;
}
