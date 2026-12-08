import { Router } from "express";
import { prisma } from "../db.js";

export const eventsRouter = Router();
const eventFields = { id: true, title: true, category: true, competition: true, description: true, durationMinutes: true, featured: true } as const;

// Only listed events are shown. Old movie rows stay in the database for ticket history.
eventsRouter.get("/", async (_request, response) => {
  const now = new Date();
  const events = await prisma.event.findMany({
    where: { listed: true },
    orderBy: [{ featured: "desc" }, { title: "asc" }, { id: "asc" }],
    select: { ...eventFields, shows: { where: { startsAt: { gt: now } }, orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      select: { id: true, title: true, venueName: true, city: true, startsAt: true, saleOpensAt: true, priceInPaise: true } } },
  });
  response.status(200).json({ serverTime: now, events: events.map(({ shows, ...event }) => ({
    ...event, upcomingShows: shows.length,
    // The soonest show that is on sale now, and the soonest sale still to open (for the countdown).
    nextOnSale: shows.find((show) => show.saleOpensAt <= now) ?? null,
    nextSale: [...shows].filter((show) => show.saleOpensAt > now).sort((a, b) => a.saleOpensAt.getTime() - b.saleOpensAt.getTime())[0] ?? null,
    fromPriceInPaise: shows.length ? Math.min(...shows.map((show) => show.priceInPaise)) : null,
  })) });
});

eventsRouter.get("/:eventId", async (request, response) => {
  const event = await prisma.event.findFirst({ where: { id: request.params.eventId, listed: true }, select: eventFields });
  if (!event) {
    response.status(404).json({ error: { code: "EVENT_NOT_FOUND", message: "Event not found." } });
    return;
  }
  response.status(200).json({ event });
});

eventsRouter.get("/:eventId/shows", async (request, response) => {
  const now = new Date();
  const event = await prisma.event.findFirst({
    where: { id: request.params.eventId, listed: true },
    select: {
      // Past shows stay in the database for ticket history but are not listed.
      shows: { where: { startsAt: { gt: now } }, orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        select: { id: true, eventId: true, title: true, venueName: true, city: true, startsAt: true, saleOpensAt: true,
          priceInPaise: true, currency: true, _count: { select: { seats: { where: { booking: null } } } } } },
    },
  });
  if (!event) {
    response.status(404).json({ error: { code: "EVENT_NOT_FOUND", message: "Event not found." } });
    return;
  }
  response.status(200).json({ serverTime: now, shows: event.shows.map(({ _count, ...show }) => ({ ...show, seatsLeft: _count.seats })) });
});
