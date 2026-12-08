import type { PrismaClient } from "./generated/prisma/client.js";

// Real films with fictional demo screenings.
export const demoMovies = [
  { id: "rrr", title: "RRR", language: "Telugu", durationMinutes: 182, genre: "Action · Drama", featured: true, posterPath: "/posters/rrr.jpg", synopsis: "Two men on opposing missions form an extraordinary friendship in a story of courage, loyalty and rebellion." },
  { id: "interstellar", title: "Interstellar", language: "English", durationMinutes: 169, genre: "Sci-fi · Adventure", featured: true, posterPath: "/posters/interstellar.jpg", synopsis: "A pilot leaves his family behind to search beyond our solar system for a future for humanity." },
  { id: "dune-part-two", title: "Dune: Part Two", language: "English", durationMinutes: 166, genre: "Sci-fi · Adventure", featured: true, posterPath: "/posters/dune-part-two.jpg", synopsis: "On the desert world of Arrakis, Paul Atreides joins the Fremen as love, revenge and the weight of prophecy collide." },
];

// Two daily screenings, in India Standard Time.
const demoSlots = [
  { name: "matinee", time: "14:00", priceInPaise: 28000 },
  { name: "evening", time: "19:00", priceInPaise: 35000 },
] as const;
export const demoScheduleDays = 7;
const istOffsetMs = 330 * 60_000;

// Showtimes roll forward from `now`, so the demo never runs out of bookable shows.
// IDs include the date, so the same screening always gets the same ID.
export function demoShows(now: Date, days = demoScheduleDays) {
  return Array.from({ length: days }, (_unused, day) =>
    new Date(now.getTime() + istOffsetMs + day * 86_400_000).toISOString().slice(0, 10),
  ).flatMap((date) => demoMovies.flatMap((movie, index) => demoSlots.map((slot) => ({
    id: `${movie.id}-${date}-${slot.name}`, movieId: movie.id,
    cinemaName: "FairGate Demo Cinema", screenName: `Screen ${index + 1}`,
    startsAt: new Date(`${date}T${slot.time}:00+05:30`), priceInPaise: slot.priceInPaise, currency: "INR" as const,
  })))).filter((show) => show.startsAt > now);
}

// Four rows of eight seats per screening.
export function demoSeats(showId: string) {
  return ["A", "B", "C", "D"].flatMap((row) =>
    Array.from({ length: 8 }, (_unused, index) => ({ showId, label: `${row}${index + 1}`, row, number: index + 1 })));
}

// Inserts only missing shows and seats; existing screenings and bookings are never changed.
export async function scheduleDemoShows(db: PrismaClient, now = new Date()) {
  const catalogue = await db.movie.findMany({ where: { id: { in: demoMovies.map((movie) => movie.id) } }, select: { id: true } });
  const listed = new Set(catalogue.map((movie) => movie.id));
  const shows = demoShows(now).filter((show) => listed.has(show.movieId));
  await db.$transaction([
    db.show.createMany({ data: shows, skipDuplicates: true }),
    db.showSeat.createMany({ data: shows.flatMap((show) => demoSeats(show.id)), skipDuplicates: true }),
  ]);
  return shows.length;
}
