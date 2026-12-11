import assert from "node:assert/strict";
import test from "node:test";
import { applyLiveState, formatClock, ringFraction, shouldAutoJoin, turnEndedNotice, turnSecondsRemaining, waitSecondsRemaining, waitingRoomView, wantsLiveUpdates } from "../src/lib/waiting-room-view";
import type { WaitingRoomState } from "../src/lib/waiting-room-types";

const turn: WaitingRoomState = {
  status: "admitted", position: null, pollAfterMs: 5000,
  serverTime: "2026-01-01T10:00:00.000Z", expiresAt: "2026-01-01T10:02:00.000Z",
};

test("checkout closes at the deadline without waiting for another poll", () => {
  const result = { waitingRoom: turn };
  assert.equal(turnSecondsRemaining(turn), 120);
  assert.equal(waitingRoomView(result, turnSecondsRemaining(turn, 119999)), "admitted");
  assert.equal(waitingRoomView(result, turnSecondsRemaining(turn, 120000)), "expired");
  assert.equal(turnSecondsRemaining(turn, 180000), 0);
});

test("a fresh server snapshot recovers from an expired turn and ignores device wall time", () => {
  const expired = { ...turn, expiresAt: turn.serverTime };
  assert.equal(turnSecondsRemaining(expired), 0);
  // These fixture dates are in the past; only server-relative elapsed time matters.
  assert.equal(waitingRoomView({ waitingRoom: turn }, turnSecondsRemaining(turn)), "admitted");
  assert.equal(turnSecondsRemaining(turn, 60250), 60);
});

test("missing or invalid deadlines cannot open checkout", () => {
  for (const expiresAt of [null, "invalid", "2026-01-01T09:59:00.000Z"]) {
    const room = { ...turn, expiresAt };
    assert.equal(waitingRoomView({ waitingRoom: room }, turnSecondsRemaining(room)), "expired");
  }
  assert.equal(turnSecondsRemaining({ ...turn, serverTime: "invalid" }), 0);
});

test("sign-in, closure, and failed checks override a stale admission", () => {
  assert.equal(waitingRoomView({ waitingRoom: turn, signInRequired: true, error: "Sign in" }, 100), "sign_in");
  assert.equal(waitingRoomView({ waitingRoom: turn, closed: true, error: "Sold out" }, 100), "closed");
  assert.equal(waitingRoomView({ waitingRoom: turn, error: "Unavailable" }, 100), "unavailable");
  assert.equal(waitingRoomView({ retryAfterSeconds: 60, error: "Slow down" }, null), "unavailable");
});

test("joining and waiting never enable seat selection", () => {
  for (const status of ["not_joined", "waiting"] as const) {
    const room = { ...turn, status };
    assert.equal(turnSecondsRemaining(room), null);
    assert.equal(waitingRoomView({ waitingRoom: room }, null), status);
  }
  assert.equal(waitingRoomView({}, null), "unavailable");
});

test("the wait estimate counts down between polls and never goes negative", () => {
  const waiting: WaitingRoomState = { ...turn, status: "waiting", position: 3, expiresAt: null, estimatedWaitMs: 90_000, waitingCount: 5 };
  assert.equal(waitSecondsRemaining(waiting), 90);
  assert.equal(waitSecondsRemaining(waiting, 30_000), 60);
  assert.equal(waitSecondsRemaining(waiting, 200_000), 0);
  assert.equal(waitSecondsRemaining(turn), null);
  assert.equal(waitSecondsRemaining({ ...waiting, estimatedWaitMs: null }), null);
});

test("the ring starts full, empties with the clock, and shows m:ss", () => {
  assert.equal(ringFraction(120, 120), 1);
  assert.equal(ringFraction(30, 120), 0.25);
  assert.equal(ringFraction(0, 120), 0);
  assert.equal(ringFraction(10, 0), 0);
  assert.equal(formatClock(125), "2:05");
  assert.equal(formatClock(-3), "0:00");
});

test("Book tickets joins automatically, but never after leaving or after a turn ends", () => {
  assert.equal(shouldAutoJoin("not_joined", false, false), true);
  assert.equal(shouldAutoJoin("not_joined", true, false), false);
  assert.equal(shouldAutoJoin("not_joined", false, true), false);
  assert.equal(shouldAutoJoin("waiting", false, false), false);
  assert.equal(shouldAutoJoin("expired", false, false), false);
});

test("a live state replaces the snapshot, clears old errors, and keeps the ticket count", () => {
  const waiting: WaitingRoomState = { status: "waiting", position: 4, expiresAt: null, serverTime: turn.serverTime, pollAfterMs: 5000 };
  const before = { waitingRoom: waiting, error: "We could not check your turn.", retryAfterSeconds: 5, tickets: { held: 1, limit: 4 } };
  const after = applyLiveState(before, { ...waiting, position: 2 });
  assert.equal(after.waitingRoom?.position, 2);
  assert.equal(after.error, undefined); assert.equal(after.retryAfterSeconds, undefined);
  assert.deepEqual(after.tickets, { held: 1, limit: 4 });
});

test("a live update explains a turn that ended instead of silently resetting", () => {
  const ended = applyLiveState({ waitingRoom: turn }, { ...turn, status: "not_joined", expiresAt: null });
  assert.equal(ended.notice, turnEndedNotice);
  // A notice about an earlier status does not linger once the status moves on.
  const admitted = applyLiveState({ waitingRoom: { ...turn, status: "waiting" }, notice: "old" }, turn);
  assert.equal(admitted.notice, undefined);
});

test("the live stream stays open only while in line or in checkout", () => {
  assert.equal(wantsLiveUpdates({ waitingRoom: turn }), true);
  assert.equal(wantsLiveUpdates({ waitingRoom: { ...turn, status: "waiting" } }), true);
  assert.equal(wantsLiveUpdates({ waitingRoom: { ...turn, status: "not_joined" } }), false);
  assert.equal(wantsLiveUpdates({ waitingRoom: turn, closed: true }), false);
  assert.equal(wantsLiveUpdates({ waitingRoom: turn, signInRequired: true }), false);
  assert.equal(wantsLiveUpdates({ waitingRoom: turn, retryAfterSeconds: 10 }), false);
  assert.equal(wantsLiveUpdates({ error: "unavailable" }), false);
});
