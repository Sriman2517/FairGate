export interface WaitingRoomState {
  status: "not_joined" | "waiting" | "admitted";
  position: number | null;
  expiresAt: string | null;
  serverTime: string;
  pollAfterMs: number;
  turnId?: string | null;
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
