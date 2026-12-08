import { Router } from "express";
import { prisma } from "../db.js";
import { ticketLimitPerCustomer } from "../bookings.js";

export const showsRouter = Router();

showsRouter.get("/:showId", async (request, response) => {
  const show = await prisma.show.findUnique({
    where: { id: request.params.showId },
    select: {
      id: true, eventId: true, title: true, event: { select: { title: true, category: true, competition: true } },
      venueName: true, city: true, startsAt: true, saleOpensAt: true, priceInPaise: true, currency: true,
      sections: { orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
        select: { code: true, name: true, tier: true, position: true, priceInPaise: true } },
      seats: {
        orderBy: [{ sectionCode: "asc" }, { row: "asc" }, { number: "asc" }],
        select: { label: true, sectionCode: true, row: true, number: true, booking: { select: { id: true } } },
      },
    },
  });
  if (!show) {
    response.status(404).json({ error: { code: "SHOW_NOT_FOUND", message: "Show not found." } });
    return;
  }

  const seats = show.seats.map((seat) => ({
    label: seat.label, sectionCode: seat.sectionCode, row: seat.row, number: seat.number, available: seat.booking === null,
  }));
  response.status(200).json({
    // The browser counts down to the sale from this server time, not from its own clock.
    serverTime: new Date(),
    ticketLimit: ticketLimitPerCustomer,
    show: {
      id: show.id, eventId: show.eventId, eventTitle: show.event.title, category: show.event.category,
      competition: show.event.competition, title: show.title, venueName: show.venueName, city: show.city,
      startsAt: show.startsAt, saleOpensAt: show.saleOpensAt, priceInPaise: show.priceInPaise, currency: show.currency,
    },
    sections: show.sections.map((section) => ({
      ...section, available: seats.filter((seat) => seat.sectionCode === section.code && seat.available).length,
      total: seats.filter((seat) => seat.sectionCode === section.code).length,
    })),
    seats,
  });
});
