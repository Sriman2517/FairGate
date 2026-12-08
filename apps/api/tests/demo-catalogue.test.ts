import assert from "node:assert/strict";
import test from "node:test";
import { demoMovies, demoSeats, demoShows } from "../src/demo-catalogue.js";

test("demo showtimes roll forward from the current time", () => {
  // 10:00 IST: both of today's screenings are still ahead.
  const morning = demoShows(new Date("2026-12-08T04:30:00Z"), 2);
  assert.equal(morning.length, 2 * 2 * demoMovies.length);
  assert.ok(morning.every((show) => show.startsAt > new Date("2026-12-08T04:30:00Z")));
  assert.deepEqual(morning.filter((show) => show.movieId === "rrr").map((show) => [show.id, show.startsAt.toISOString()]), [
    ["rrr-2026-12-08-matinee", "2026-12-08T08:30:00.000Z"],
    ["rrr-2026-12-08-evening", "2026-12-08T13:30:00.000Z"],
    ["rrr-2026-12-09-matinee", "2026-12-09T08:30:00.000Z"],
    ["rrr-2026-12-09-evening", "2026-12-09T13:30:00.000Z"],
  ]);
});

test("started screenings are skipped and IDs stay stable for the same date", () => {
  // 20:00 IST: today's screenings have started.
  const night = demoShows(new Date("2026-12-08T14:30:00Z"), 2);
  assert.ok(night.every((show) => !show.id.includes("2026-12-08")));
  // 00:30 IST on the 9th is still the 8th in UTC; dates follow India time.
  const afterMidnight = demoShows(new Date("2026-12-08T19:00:00Z"), 1);
  assert.deepEqual(afterMidnight.map((show) => show.id), night.filter((show) => show.id.includes("2026-12-09")).map((show) => show.id));
  assert.equal(new Set(demoShows(new Date()).map((show) => show.id)).size, demoShows(new Date()).length);
});

test("every screening gets the same 32-seat layout", () => {
  const seats = demoSeats("rrr-2026-12-08-evening");
  assert.equal(seats.length, 32);
  assert.deepEqual(seats.slice(0, 2), [
    { showId: "rrr-2026-12-08-evening", label: "A1", row: "A", number: 1 },
    { showId: "rrr-2026-12-08-evening", label: "A2", row: "A", number: 2 },
  ]);
});
