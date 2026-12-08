import "server-only";
import { AuthenticationRequired, bookingRequest } from "./bookings";
import type { WaitingRoomResult } from "./waiting-room-types";
import { retryAfterSeconds } from "./retry-after";

export async function readWaitingRoom(showId: unknown, operation: "join" | "status" | "leave" = "status"): Promise<WaitingRoomResult> {
  if (typeof showId !== "string" || showId.length > 120 || !/^[A-Za-z0-9-]+$/.test(showId)) {
    return { error: "Choose a show and try again.", closed: true };
  }
  try {
    const response = await bookingRequest(`/waiting-room/${encodeURIComponent(showId)}${operation === "status" ? "" : `/${operation}`}`, {
      method: operation === "status" ? "GET" : "POST",
    });
    if (response.ok) return response.json();
    const data: { error: { code: string }; tickets?: { held: number; limit: number } } = await response.json();
    if (data.error.code === "TOO_MANY_REQUESTS") return {
      error: "You’re checking too frequently. Please pause and keep just one waiting-room tab open.",
      retryAfterSeconds: retryAfterSeconds(response),
    };
    if (data.error.code === "SHOW_STARTED") return { error: "This event has started. Booking is closed.", closed: true };
    if (data.error.code === "SHOW_SOLD_OUT") return { error: "This event is sold out. Please choose another date.", closed: true };
    if (data.error.code === "SALE_NOT_OPEN") return { error: "Tickets are not on sale yet. Keep this page open and the queue opens when the countdown ends." };
    if (data.error.code === "TICKET_LIMIT_REACHED") return {
      error: `You already hold ${data.tickets?.limit ?? 4} tickets for this event, the most one customer can buy. Your tickets are in My bookings.`,
      closed: true, tickets: data.tickets,
    };
    if (response.status === 404) return { error: "This event is no longer available.", closed: true };
    if (data.error.code === "WAITING_ROOM_FULL") return { error: "The waiting room is full. Please try again shortly." };
    return { error: operation === "leave" ? "We could not confirm that you left. Check your turn and try again." : "We could not check your turn. Please try again shortly." };
  } catch (error) {
    if (error instanceof AuthenticationRequired) return { error: "Sign in again to check your turn.", signInRequired: true };
    return { error: "The waiting room is unavailable. Please try again shortly." };
  }
}
