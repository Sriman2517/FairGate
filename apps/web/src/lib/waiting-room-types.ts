export interface WaitingRoomState {
  status: "not_joined" | "waiting" | "admitted";
  position: number | null;
  expiresAt: string | null;
  serverTime: string;
  pollAfterMs: number;
  turnId?: string | null;
  // Everyone still in line for this show, not counting people already in checkout.
  waitingCount?: number;
  // The server's rough guess at the wait for this customer's turn, while they are waiting.
  estimatedWaitMs?: number | null;
}

export interface WaitingRoomResult {
  waitingRoom?: WaitingRoomState;
  error?: string;
  notice?: string;
  signInRequired?: boolean;
  closed?: boolean;
  retryAfterSeconds?: number;
  // How many tickets this customer already holds for the show, and the most they may hold.
  tickets?: { held: number; limit: number };
}
