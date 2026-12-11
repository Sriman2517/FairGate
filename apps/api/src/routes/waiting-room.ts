import { Router } from "express";
import { currentUser } from "../auth/sessions.js";
import { prisma } from "../db.js";
import { getWaitingRoom, leaveWaitingRoom } from "../waiting-room.js";
import { enforceRequestLimit } from "../request-limits.js";
import { ticketLimitPerCustomer, ticketsHeld } from "../bookings.js";
import { openQueueStream } from "../queue-stream.js";

export const waitingRoomRouter = Router();

// Live updates for a customer already in line or in checkout. Joining and leaving stay
// ordinary POST requests; this stream only carries news from the server to the browser.
waitingRoomRouter.get("/:showId/events", async (request, response) => {
  const user = await currentUser(request);
  if (!user) {
    response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to join the waiting room." } });
    return;
  }
  // Opening a stream counts against the same budget as a poll. Browsers reconnect every few minutes.
  await enforceRequestLimit(user.id, "waiting-room");
  const show = await prisma.show.findUnique({ where: { id: request.params.showId }, select: { startsAt: true } });
  if (!show) {
    response.status(404).json({ error: { code: "SHOW_NOT_FOUND", message: "Show not found." } });
    return;
  }
  if (show.startsAt <= new Date()) {
    response.status(409).json({ error: { code: "SHOW_STARTED", message: "This event has already started." } });
    return;
  }
  openQueueStream(response, user.id, request.params.showId, show.startsAt);
});

// Only POST /join creates membership. POST /leave removes only the signed-in account.
waitingRoomRouter.route("/:showId{/:operation}").all(async (request, response, next) => {
  const join = request.method === "POST" && request.params.operation === "join";
  const leave = request.method === "POST" && request.params.operation === "leave";
  if (!join && !leave && !(request.method === "GET" && !request.params.operation)) { next(); return; }
  const user = await currentUser(request);
  if (!user) {
    response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to join the waiting room." } });
    return;
  }
  // Joins, status checks, and leaves share the same account budget across shows and sessions.
  await enforceRequestLimit(user.id, "waiting-room");
  const showId = request.params.showId;
  const show = await prisma.show.findUnique({ where: { id: showId }, select: { startsAt: true, saleOpensAt: true } });
  if (!show) {
    response.status(404).json({ error: { code: "SHOW_NOT_FOUND", message: "Show not found." } });
    return;
  }
  if (!leave && show.startsAt <= new Date()) {
    response.status(409).json({ error: { code: "SHOW_STARTED", message: "This event has already started." } });
    return;
  }
  // The sale opens for everyone at the same moment. Before that, nobody can take a place in line.
  if (join && show.saleOpensAt > new Date()) {
    response.status(409).json({ error: { code: "SALE_NOT_OPEN", message: "Tickets for this event are not on sale yet.", saleOpensAt: show.saleOpensAt } });
    return;
  }
  const available = await prisma.showSeat.findFirst({
    where: { showId, booking: null }, select: { label: true },
  });
  if (!leave && !available) {
    response.status(409).json({ error: { code: "SHOW_SOLD_OUT", message: "No seats are available for this event." } });
    return;
  }
  // A customer who already holds the maximum should not use up a checkout slot someone else needs.
  const held = await ticketsHeld(prisma, user.id, showId);
  const tickets = { held, limit: ticketLimitPerCustomer };
  if (join && held >= ticketLimitPerCustomer) {
    response.status(409).json({ error: { code: "TICKET_LIMIT_REACHED", message: `You already hold ${ticketLimitPerCustomer} tickets for this event, the most one customer can buy.` }, tickets });
    return;
  }
  const waitingRoom = leave
    ? await leaveWaitingRoom(user.id, showId, show.startsAt, available !== null)
    : await getWaitingRoom(user.id, showId, show.startsAt, join);
  response.status(200).json({ waitingRoom, tickets });
});
