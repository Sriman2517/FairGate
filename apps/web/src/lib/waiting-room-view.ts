import type { WaitingRoomResult, WaitingRoomState } from "./waiting-room-types";

// Count down from a server snapshot using elapsed time, never the device's clock.
export function turnSecondsRemaining(room: WaitingRoomState | undefined, elapsedMs = 0): number | null {
  if (room?.status !== "admitted") return null;
  const duration = Date.parse(room.expiresAt ?? "") - Date.parse(room.serverTime);
  if (!Number.isFinite(duration) || !Number.isFinite(elapsedMs)) return 0;
  return Math.max(0, Math.ceil((duration - Math.max(0, elapsedMs)) / 1000));
}

export function waitingRoomView(result: WaitingRoomResult, remaining: number | null) {
  // An error must never leave an old checkout snapshot enabled.
  if (result.signInRequired) return "sign_in";
  if (result.closed) return "closed";
  if (result.error || !result.waitingRoom) return "unavailable";
  if (result.waitingRoom.status === "admitted") return remaining !== null && remaining > 0 ? "admitted" : "expired";
  return result.waitingRoom.status;
}

// Count the server's wait estimate down between polls, using elapsed page time only.
export function waitSecondsRemaining(room: WaitingRoomState | undefined, elapsedMs = 0): number | null {
  if (room?.status !== "waiting" || typeof room.estimatedWaitMs !== "number" || !Number.isFinite(room.estimatedWaitMs)) return null;
  return Math.max(0, Math.ceil((room.estimatedWaitMs - Math.max(0, elapsedMs)) / 1000));
}

// m:ss for the middle of the countdown ring.
export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

// How full the ring is: 1 when the wait starts, 0 when the estimate runs out.
// The total only grows, so a better estimate never makes the ring jump back to full.
export function ringFraction(remainingSeconds: number, totalSeconds: number): number {
  if (!(totalSeconds > 0)) return 0;
  return Math.min(1, Math.max(0, remainingSeconds / totalSeconds));
}

// Join automatically only for a fresh visit: never after leaving, or after a turn ends.
export function shouldAutoJoin(view: string, alreadyQueued: boolean, leftByChoice: boolean) {
  return view === "not_joined" && !alreadyQueued && !leftByChoice;
}

export const turnEndedNotice = "Your checkout turn has ended. Check My bookings if you just confirmed; otherwise book tickets to get another turn.";

// Fold a state pushed over the live stream into the page's current result. It replaces the
// queue snapshot and clears any old error, but keeps what only a full request knows (tickets).
export function applyLiveState(current: WaitingRoomResult, state: WaitingRoomState): WaitingRoomResult {
  const previous = current.waitingRoom?.status;
  const notice = previous === "admitted" && state.status === "not_joined" ? turnEndedNotice
    : previous === state.status ? current.notice : undefined;
  return { tickets: current.tickets, waitingRoom: state, ...(notice ? { notice } : {}) };
}

// Keep a live stream open only while the customer is in line or in checkout.
export function wantsLiveUpdates(result: WaitingRoomResult) {
  if (result.closed || result.signInRequired || result.retryAfterSeconds) return false;
  return result.waitingRoom?.status === "waiting" || result.waitingRoom?.status === "admitted";
}
