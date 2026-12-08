import assert from "node:assert/strict";
import test from "node:test";
import { demoEvents, demoSeats, demoSections, demoShows } from "../src/demo-catalogue.js";

test("demo shows roll forward from the current time", () => {
  // 10:00 IST on 8 December: today's evening events are still ahead.
  const now = new Date("2026-12-08T04:30:00Z");
  const shows = demoShows(now, 2);
  assert.ok(shows.every((show) => show.startsAt > now));
  // Daily events appear on both days; every-other-day events appear on exactly one.
  assert.deepEqual(shows.filter((show) => show.eventId === "ipl").map((show) => [show.id, show.startsAt.toISOString()]), [
    ["ipl-2026-12-08", "2026-12-08T14:00:00.000Z"],
    ["ipl-2026-12-09", "2026-12-09T14:00:00.000Z"],
  ]);
  assert.equal(shows.filter((show) => show.eventId === "echoes-tour").length, 1);
  assert.equal(shows.filter((show) => show.eventId === "laugh-riot").length, 1);
  assert.ok(demoEvents.every((event) => shows.some((show) => show.eventId === event.id)));
});

test("started shows are skipped and IDs and fixtures stay stable for the same date", () => {
  // 21:00 IST: today's IPL match has started.
  const night = demoShows(new Date("2026-12-08T15:30:00Z"), 2);
  assert.ok(!night.some((show) => show.id === "ipl-2026-12-08"));
  // 00:30 IST on the 9th is still the 8th in UTC; dates follow India time.
  const afterMidnight = demoShows(new Date("2026-12-08T19:00:00Z"), 1);
  assert.deepEqual(afterMidnight.map((show) => show.id), night.filter((show) => show.id.endsWith("2026-12-09")).map((show) => show.id));
  assert.deepEqual(afterMidnight.find((show) => show.eventId === "ipl"), night.find((show) => show.id === "ipl-2026-12-09"));
  const week = demoShows(new Date());
  assert.equal(new Set(week.map((show) => show.id)).size, week.length);
  // A team never plays itself.
  for (const show of week.filter((item) => item.eventId === "ipl" || item.eventId === "fifa")) {
    const [home, away] = show.title.split(" vs ");
    assert.notEqual(home, away);
  }
});

test("each sale opens before its show starts, and later dates are not on sale yet", () => {
  const now = new Date("2026-12-08T04:30:00Z");
  const shows = demoShows(now);
  assert.ok(shows.every((show) => show.saleOpensAt < show.startsAt));
  assert.ok(shows.some((show) => show.saleOpensAt <= now), "something must be on sale now");
  assert.ok(shows.some((show) => show.saleOpensAt > now && show.saleOpensAt.getTime() - now.getTime() < 86_400_000),
    "some sale must open within a day, so the countdown is always visible");
});

test("stadium seats are split into priced sections with section-prefixed labels", () => {
  const sections = demoSections("ipl-2026-12-08");
  const seats = demoSeats("ipl-2026-12-08");
  assert.ok(seats.length >= 250, "a stadium has a large inventory");
  assert.equal(new Set(seats.map((seat) => seat.label)).size, seats.length);
  assert.deepEqual(new Set(seats.map((seat) => seat.sectionCode)), new Set(sections.map((section) => section.code)));
  assert.ok(seats.every((seat) => seat.label === `${seat.sectionCode}-${seat.row}${seat.number}` && /^[A-Z]{1,4}-[A-Z][1-9]\d?$/.test(seat.label)));
  assert.ok(new Set(sections.map((section) => section.priceInPaise)).size > 1, "sections have different prices");
  const show = demoShows(new Date("2026-12-08T04:30:00Z")).find((item) => item.id === "ipl-2026-12-08")!;
  assert.equal(show.priceInPaise, Math.min(...sections.map((section) => section.priceInPaise)));
});
