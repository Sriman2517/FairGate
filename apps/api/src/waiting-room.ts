import { createHash, randomUUID } from "node:crypto";
import { runRedis } from "./redis.js";
import { noteWaitingRoomShow, waitingRoomCalls } from "./metrics.js";

// All API processes must run the same rules. These are deliberately small demo limits.
export const waitingRoomRules = {
  capacity: 2,
  checkoutMs: 120_000,
  heartbeatMs: 60_000,
  maxWaiting: 1000,
  pollAfterMs: 5000,
} as const;

export interface WaitingRoomState {
  status: "not_joined" | "waiting" | "admitted";
  position: number | null;
  expiresAt: string | null;
  serverTime: string;
  pollAfterMs: number;
  turnId: string | null;
  // Everyone still in line for this show (not counting the people already in checkout).
  waitingCount: number;
  // Rough guess at how long until this customer's turn; null unless they are waiting.
  estimatedWaitMs: number | null;
}

export class WaitingRoomFull extends Error {}
export class WaitingRoomClosed extends Error {}

export function waitingRoomKeys(showId: string) {
  const showHash = createHash("sha256").update(showId).digest("hex");
  const prefix = `fairgate:waiting-room:{${showHash}}`;
  return ["waiting", "active", "leases", "sequence", "turns", "stats"].map((suffix) => `${prefix}:${suffix}`);
}

// Both scripts below start with the same header: key names, rules, Redis's clock, and the
// shared steps (expire, promote). Redis executes each script without interleaving another
// caller's commands.
// KEYS: FIFO order, checkout deadlines, waiting heartbeat deadlines, sequence counter,
// turn ids, and turn-length stats (an average, plus when each live turn started).
// ARGV 1-7 are the same for both scripts; each script reads its own arguments from ARGV[8].
const roomHeader = `
local waiting, active, leases, sequence, turns, stats = KEYS[1], KEYS[2], KEYS[3], KEYS[4], KEYS[5], KEYS[6]
local capacity, checkoutMs, heartbeatMs, maxWaiting, startsAt =
  tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local turnPrefix, canPromote = ARGV[6], ARGV[7] == '1'
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
-- Set to 1 when anyone joins, leaves, expires, or is admitted: other customers' places moved.
local changed = 0

-- Learn how long a checkout turn really takes: an exponentially weighted moving
-- average, so recent turns count most and one slow customer cannot skew it for long.
local function recordTurn(member, endedAt)
  local field = 'at:' .. member
  local startedAt = tonumber(redis.call('HGET', stats, field))
  if not startedAt then return end
  redis.call('HDEL', stats, field)
  local length = math.max(0, endedAt - startedAt)
  local average = tonumber(redis.call('HGET', stats, 'avg'))
  if average then average = math.floor(average * 0.8 + length * 0.2) else average = length end
  redis.call('HSET', stats, 'avg', average)
end

-- Drop waiters whose heartbeat ran out and checkout turns that passed their deadline.
local function expireRoom()
  local abandoned = redis.call('ZRANGEBYSCORE', leases, '-inf', now)
  for _, member in ipairs(abandoned) do
    if redis.call('ZREM', waiting, member) == 1 then changed = 1 end
  end
  redis.call('ZREMRANGEBYSCORE', leases, '-inf', now)
  local expired = redis.call('ZRANGEBYSCORE', active, '-inf', now, 'WITHSCORES')
  for i = 1, #expired, 2 do
    redis.call('HDEL', turns, expired[i])
    -- A turn that ran out lasted until its deadline, not until we noticed.
    recordTurn(expired[i], tonumber(expired[i + 1]))
    changed = 1
  end
  redis.call('ZREMRANGEBYSCORE', active, '-inf', now)
end

-- Fill free checkout slots from the front of the line.
local function promote()
  local free = math.max(0, capacity - redis.call('ZCARD', active))
  if free == 0 or now >= startsAt or not canPromote then return end
  local nextUsers = redis.call('ZRANGE', waiting, 0, free - 1)
  for _, member in ipairs(nextUsers) do
    redis.call('ZREM', waiting, member)
    redis.call('ZREM', leases, member)
    redis.call('ZADD', active, math.min(now + checkoutMs, startsAt), member)
    redis.call('HSET', turns, member, turnPrefix .. ':' .. member)
    redis.call('HSET', stats, 'at:' .. member, now)
    changed = 1
  end
end

-- Existing live turns from the previous version get an identity without extending time.
local function turnIdFor(member)
  local turn = redis.call('HGET', turns, member)
  if turn then return turn end
  turn = turnPrefix .. ':' .. member
  redis.call('HSET', turns, member, turn)
  return turn
end

-- Keep all room keys on the same lifetime, including an otherwise idle counter.
local function touchKeys()
  for _, key in ipairs(KEYS) do redis.call('PEXPIREAT', key, startsAt + 600000) end
end

local function averageTurn() return tonumber(redis.call('HGET', stats, 'avg')) or -1 end
`;

// One customer's join, status check, leave, or completed checkout.
const advanceRoom = roomHeader + `
local user, mode, expectedTurn = ARGV[8], ARGV[9], ARGV[10]
if now >= startsAt and mode ~= 'leave' and mode ~= 'complete' then return {'closed', 0, 0, now} end

-- Leaving and admitting the next live waiter happen in this same atomic script.
if mode == 'leave' or (mode == 'complete' and redis.call('HGET', turns, user) == expectedTurn) then
  if redis.call('ZSCORE', active, user) then recordTurn(user, now) end
  local removed = redis.call('ZREM', waiting, user) + redis.call('ZREM', active, user)
  redis.call('ZREM', leases, user)
  redis.call('HDEL', turns, user)
  if removed > 0 then changed = 1 end
end

-- Expire BEFORE renewing: a late poll cannot recover an abandoned position.
expireRoom()

local queued = redis.call('ZSCORE', waiting, user)
local admitted = redis.call('ZSCORE', active, user)
local full = false
if mode == 'join' and not queued and not admitted then
  if redis.call('ZCARD', waiting) >= maxWaiting then
    full = true
  else
    redis.call('ZADD', waiting, redis.call('INCR', sequence), user)
    queued = true
    changed = 1
  end
end
if queued and mode ~= 'complete' then
  redis.call('ZADD', leases, math.min(now + heartbeatMs, startsAt), user)
end

-- A newcomer enters at the tail BEFORE promotion; polling faster cannot jump the queue.
promote()
touchKeys()
if full then return {'full', 0, 0, now, '', 0, -1, changed} end
local waitingCount = redis.call('ZCARD', waiting)
local deadline = redis.call('ZSCORE', active, user)
if deadline then return {'admitted', 0, tonumber(deadline), now, turnIdFor(user), waitingCount, averageTurn(), changed} end
local rank = redis.call('ZRANK', waiting, user)
if rank then return {'waiting', rank + 1, tonumber(redis.call('ZSCORE', leases, user)), now, '', waitingCount, averageTurn(), changed} end
return {'not_joined', 0, 0, now, '', waitingCount, averageTurn(), changed}
`;

// The live-updates refresh: one call for every customer with an open stream to this
// API process. An open stream means the page is open, so it renews their heartbeat the
// way a poll used to. It also runs the same expiry and promotion as a poll, and reports
// the earliest moment something will next expire, so the caller can come back then.
const refreshRoom = roomHeader + `
if now >= startsAt then return {'closed', now} end
expireRoom()
for i = 8, #ARGV do
  if redis.call('ZSCORE', waiting, ARGV[i]) then
    redis.call('ZADD', leases, math.min(now + heartbeatMs, startsAt), ARGV[i])
  end
end
promote()
touchKeys()
local nextWake = 0
local firstTurn = redis.call('ZRANGE', active, 0, 0, 'WITHSCORES')
if firstTurn[2] then nextWake = tonumber(firstTurn[2]) end
local firstLease = redis.call('ZRANGE', leases, 0, 0, 'WITHSCORES')
if firstLease[2] and (nextWake == 0 or tonumber(firstLease[2]) < nextWake) then nextWake = tonumber(firstLease[2]) end
local result = {'open', now, changed, redis.call('ZCARD', waiting), averageTurn(), nextWake}
for i = 8, #ARGV do
  local user = ARGV[i]
  local deadline = redis.call('ZSCORE', active, user)
  local rank = redis.call('ZRANK', waiting, user)
  if deadline then
    table.insert(result, 'admitted'); table.insert(result, 0); table.insert(result, tonumber(deadline)); table.insert(result, turnIdFor(user))
  elseif rank then
    table.insert(result, 'waiting'); table.insert(result, rank + 1); table.insert(result, tonumber(redis.call('ZSCORE', leases, user))); table.insert(result, '')
  else
    table.insert(result, 'not_joined'); table.insert(result, 0); table.insert(result, 0); table.insert(result, '')
  end
end
return result
`;

// How long until a customer at this position gets a turn?
// Each of the capacity checkout slots finishes one customer every averageTurnMs on average,
// so the line moves at capacity / averageTurnMs people per ms, and position p is served after
// about p * averageTurnMs / capacity. Until real turns have been measured we assume the full
// checkout time. It can never be longer than every person ahead using their whole turn.
export function estimateWaitMs(position: number, averageTurnMs: number | null,
  rules: { capacity: number; checkoutMs: number } = waitingRoomRules): number {
  const turn = averageTurnMs !== null && averageTurnMs >= 0 ? averageTurnMs : rules.checkoutMs;
  const average = position * turn / rules.capacity;
  const worstCase = Math.ceil(position / rules.capacity) * rules.checkoutMs;
  return Math.round(Math.min(average, worstCase));
}

export function getWaitingRoom(userId: string, showId: string, startsAt: Date, join = false): Promise<WaitingRoomState> {
  return updateWaitingRoom(userId, showId, startsAt, join ? "join" : "status", true);
}

export function leaveWaitingRoom(userId: string, showId: string, startsAt: Date, hasAvailableSeats: boolean): Promise<WaitingRoomState> {
  return updateWaitingRoom(userId, showId, startsAt, "leave", hasAvailableSeats);
}

export function finishWaitingRoomTurn(userId: string, showId: string, startsAt: Date, canPromote: boolean, turnId: string) {
  return updateWaitingRoom(userId, showId, startsAt, "complete", canPromote, turnId);
}

function sharedArguments(startsAt: Date, canPromote: boolean) {
  return [String(waitingRoomRules.capacity), String(waitingRoomRules.checkoutMs), String(waitingRoomRules.heartbeatMs),
    String(waitingRoomRules.maxWaiting), String(startsAt.getTime()), randomUUID(), canPromote ? "1" : "0"];
}

function toState(status: WaitingRoomState["status"], position: number, expiresAt: number, now: number, turnId: string,
  waitingCount: number, averageTurn: number): WaitingRoomState {
  return {
    status, position: position || null, expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    serverTime: new Date(now).toISOString(), pollAfterMs: waitingRoomRules.pollAfterMs, turnId: turnId || null,
    waitingCount,
    estimatedWaitMs: status === "waiting" && position ? estimateWaitMs(position, averageTurn >= 0 ? averageTurn : null) : null,
  };
}

// Live updates register here (see queue-stream.ts). Called whenever a script reports that
// places in this show's line moved, so every API process can push the news to its clients.
let roomMoved: (showId: string) => void = () => {};
export function onRoomMoved(listener: (showId: string) => void) { roomMoved = listener; }

async function updateWaitingRoom(userId: string, showId: string, startsAt: Date, operation: "join" | "status" | "leave" | "complete", canPromote: boolean, expectedTurn = ""): Promise<WaitingRoomState> {
  const result = await runRedis((connection) => connection.eval(advanceRoom, {
    keys: waitingRoomKeys(showId),
    arguments: [...sharedArguments(startsAt, canPromote), userId, operation, expectedTurn],
  })) as [WaitingRoomState["status"] | "full" | "closed", number, number, number, string?, number?, number?, number?];
  const [status, position, expiresAt, now, turnId = "", waitingCount = 0, averageTurn = -1, changed = 0] = result;
  noteWaitingRoomShow(showId);
  waitingRoomCalls.inc({ operation, result: status });
  if (changed) roomMoved(showId);
  if (status === "full") throw new WaitingRoomFull();
  if (status === "closed") throw new WaitingRoomClosed();
  return toState(status, position, expiresAt, now, turnId, waitingCount, averageTurn);
}

export type RoomSnapshot =
  | { closed: true }
  | { closed: false; changed: boolean; now: number; nextWakeAt: number | null; states: Map<string, WaitingRoomState> };

// Renew heartbeats and read the current state for every listed customer, in one Redis call.
export async function refreshWaitingRoom(showId: string, startsAt: Date, userIds: string[]): Promise<RoomSnapshot> {
  const result = await runRedis((connection) => connection.eval(refreshRoom, {
    keys: waitingRoomKeys(showId),
    arguments: [...sharedArguments(startsAt, true), ...userIds],
  })) as (string | number)[];
  noteWaitingRoomShow(showId);
  if (result[0] === "closed") return { closed: true };
  const [, now, changed, waitingCount, averageTurn, nextWake] = result as [string, number, number, number, number, number];
  const states = new Map<string, WaitingRoomState>();
  userIds.forEach((userId, index) => {
    const [status, position, expiresAt, turnId] = result.slice(6 + index * 4, 10 + index * 4) as [WaitingRoomState["status"], number, number, string];
    states.set(userId, toState(status, position, expiresAt, now, turnId, waitingCount, averageTurn));
  });
  return { closed: false, changed: changed === 1, now, nextWakeAt: nextWake || null, states };
}
