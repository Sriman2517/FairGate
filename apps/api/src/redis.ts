import { randomUUID } from "node:crypto";
import { readApiConfig } from "./config.js";
import { createClient } from "redis";

function makeConnection() {
  return createClient({
    url: readApiConfig().redisUrl,
    socket: { connectTimeout: 1500, reconnectStrategy: false },
    disableOfflineQueue: true,
    commandsQueueMaxLength: 1000,
  });
}

type Redis = ReturnType<typeof makeConnection>;
let client: Redis | undefined;
let connecting: Promise<Redis> | undefined;

export class WaitingRoomUnavailable extends Error {
  constructor() { super("The waiting room is temporarily unavailable."); }
}

// A TCP connection can succeed while Redis never answers its handshake/command.
// Bound the whole operation and close that connection on timeout.
async function deadline<T>(operation: Promise<T>, connection: Redis): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          if (connection.isOpen) connection.destroy();
          reject(new WaitingRoomUnavailable());
        }, 1500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function getRedis(): Promise<Redis> {
  if (client?.isReady) return client;
  if (connecting) return connecting;
  const next = makeConnection();
  // The listener is required. Request handlers return a sanitized 503 on failure.
  next.on("error", () => {});
  client = next;
  connecting = deadline(next.connect(), next).then(() => next).catch((error) => {
    if (next.isOpen) next.destroy();
    throw error;
  }).finally(() => { connecting = undefined; });
  return connecting;
}

export async function runRedis<T>(operation: (connection: Redis) => Promise<T>): Promise<T> {
  try {
    const connection = await getRedis();
    return await deadline(operation(connection), connection);
  } catch {
    // Never fall back to a process-local queue or grant access during an outage.
    throw new WaitingRoomUnavailable();
  }
}

// Pub/sub needs its own connection: a subscribed connection cannot run other commands.
// Unlike the command connection, it reconnects by itself, because live updates should
// recover from a Redis blip without a restart. Messages sent while it is down are lost;
// the live-updates code covers that gap with its regular refresh.
let subscriber: Redis | undefined;
export async function subscribe(channel: string, listener: (message: string) => void): Promise<void> {
  if (subscriber) return;
  const next = createClient({
    url: readApiConfig().redisUrl,
    socket: { connectTimeout: 1500, reconnectStrategy: (retries) => Math.min(250 * 2 ** retries, 5000) },
  });
  next.on("error", () => {});
  subscriber = next;
  try {
    await next.connect();
    await next.subscribe(channel, listener);
  } catch (error) {
    subscriber = undefined;
    if (next.isOpen) next.destroy();
    throw error;
  }
}

export function subscriberReady() {
  return subscriber?.isReady ?? false;
}

export async function closeRedis() {
  if (client?.isOpen) client.destroy();
  if (subscriber?.isOpen) subscriber.destroy();
  subscriber = undefined;
}

// Run a job on only one API process at a time. The lock is a Redis key that only one
// process can create (SET NX). It expires by itself after ttlMs, so a process that dies
// while holding it cannot block the job for ever. Only the holder may delete it: the
// script checks the random value first, so a slow process never removes a newer holder's lock.
// Returns "skipped" when another process holds the lock.
const releaseLock = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;
export async function withJobLock<T>(name: string, ttlMs: number, job: () => Promise<T>): Promise<T | "skipped"> {
  const key = `fairgate:job-lock:${name}`;
  const holder = randomUUID();
  const acquired = await runRedis((connection) => connection.set(key, holder, { NX: true, PX: ttlMs }));
  if (acquired !== "OK") return "skipped";
  try {
    return await job();
  } finally {
    await runRedis((connection) => connection.eval(releaseLock, { keys: [key], arguments: [holder] })).catch(() => undefined);
  }
}
