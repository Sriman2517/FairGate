import { Prisma } from "./generated/prisma/client.js";

// Each customer can hold at most this many tickets for one show, across all their bookings.
// This stops one person (or a bot) from buying up a sold-out match.
export const ticketLimitPerCustomer = 4;
// Seat labels name the section, row and seat, for example "PAV-C7".
export const seatLabelPattern = /^[A-Z]{1,4}-[A-Z][1-9]\d?$/;

// Only public fields leave this module; request IDs and customer IDs stay private.
export const bookingFields = {
  id: true, showId: true, priceInPaise: true, currency: true, createdAt: true,
  seats: { select: { seatLabel: true, priceInPaise: true, seat: { select: { section: { select: { name: true, tier: true } } } } }, orderBy: { seatLabel: "asc" } },
  show: { select: {
    eventId: true, title: true, event: { select: { title: true, category: true } },
    venueName: true, city: true, startsAt: true,
  } },
} as const;

type BookingRecord = Prisma.BookingGetPayload<{ select: typeof bookingFields }>;
export function publicBooking(booking: BookingRecord) {
  const show = booking.show;
  return {
    id: booking.id, showId: booking.showId,
    seatLabel: booking.seats[0]?.seatLabel, // Compatibility with earlier single-seat clients.
    seatLabels: booking.seats.map((seat) => seat.seatLabel),
    seats: booking.seats.map((seat) => ({ seatLabel: seat.seatLabel, priceInPaise: seat.priceInPaise,
      sectionName: seat.seat.section.name, tier: seat.seat.section.tier })),
    priceInPaise: booking.priceInPaise, currency: booking.currency, createdAt: booking.createdAt,
    show: { eventId: show.eventId, eventTitle: show.event.title, category: show.event.category, title: show.title,
      venueName: show.venueName, city: show.city, startsAt: show.startsAt },
  };
}
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
export function readBookingInput(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { showId, seatLabel, seatLabels, requestId, turnId } = body as Record<string, unknown>;
  const labels = seatLabels ?? (seatLabel === undefined ? undefined : [seatLabel]);
  if (typeof showId !== "string" || !/^[A-Za-z0-9-]{1,120}$/.test(showId) ||
      !isUuid(requestId) || (seatLabels !== undefined && seatLabel !== undefined) ||
      !Array.isArray(labels) || labels.length < 1 || labels.length > ticketLimitPerCustomer ||
      !labels.every((label): label is string => typeof label === "string" && seatLabelPattern.test(label)) ||
      new Set(labels).size !== labels.length ||
      (turnId !== undefined && (typeof turnId !== "string" || turnId.length < 1 || turnId.length > 160))) return null;
  return { showId, seatLabels: [...labels].sort(), requestId: requestId.toLowerCase(), turnId: turnId as string | undefined };
}

// How many tickets this customer already holds for this show.
export function ticketsHeld(db: Pick<Prisma.TransactionClient, "bookingSeat">, userId: string, showId: string) {
  return db.bookingSeat.count({ where: { showId, booking: { userId } } });
}
