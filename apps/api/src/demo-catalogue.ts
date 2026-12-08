import type { PrismaClient } from "./generated/prisma/client.js";

// Real competitions with fictional fixtures, plus fictional concerts and comedy nights.
export const demoEvents = [
  { id: "ipl", title: "Indian Premier League", category: "CRICKET", competition: "IPL 2027 · T20", featured: true, durationMinutes: 210,
    description: "Floodlit T20 cricket between India's biggest franchises. Every night is a new match-up and a full house." },
  { id: "fifa", title: "FIFA Series India", category: "FOOTBALL", competition: "FIFA Series 2027 · International friendlies", featured: true, durationMinutes: 120,
    description: "International football comes to India, with national teams from four continents playing under the lights." },
  { id: "echoes-tour", title: "Aanya Rao: Echoes Tour", category: "CONCERT", competition: "Live in concert", featured: false, durationMinutes: 150,
    description: "A fictional chart-topper's arena tour, with a full live band, the big singalongs, and a brand-new stage show." },
  { id: "bassline", title: "Bassline Festival", category: "CONCERT", competition: "Electronic music night", featured: false, durationMinutes: 300,
    description: "Five hours of fictional headline DJs, lasers, and confetti cannons. Gates open an hour before the first set." },
  { id: "laugh-riot", title: "The Late Night Laugh Riot", category: "COMEDY", competition: "Stand-up comedy", featured: false, durationMinutes: 100,
    description: "Four fictional comics, one sharp host, and no topic off limits. Recommended for ages 16 and up." },
] as const;

type Venue = "cricket" | "football" | "arena" | "theatre";
// Each section is a block of seats with one price. Rows are lettered from A; seats are numbered from 1.
const layouts: Record<Venue, { code: string; name: string; tier: string; position: "north" | "south" | "east" | "west"; priceInPaise: number; rows: number; perRow: number }[]> = {
  cricket: [
    { code: "VIP", name: "Corporate Box", tier: "Platinum", position: "north", priceInPaise: 1_200_000, rows: 2, perRow: 10 },
    { code: "PAV", name: "Pavilion Stand", tier: "Premium", position: "north", priceInPaise: 650_000, rows: 3, perRow: 14 },
    { code: "W", name: "West Stand", tier: "Standard", position: "west", priceInPaise: 250_000, rows: 6, perRow: 8 },
    { code: "E", name: "East Stand", tier: "Standard", position: "east", priceInPaise: 250_000, rows: 6, perRow: 8 },
    { code: "S", name: "South Stand", tier: "Value", position: "south", priceInPaise: 120_000, rows: 6, perRow: 16 },
  ],
  football: [
    { code: "VIP", name: "Presidential Box", tier: "Platinum", position: "west", priceInPaise: 900_000, rows: 2, perRow: 6 },
    { code: "MAIN", name: "Main Stand", tier: "Premium", position: "west", priceInPaise: 450_000, rows: 4, perRow: 8 },
    { code: "E", name: "East Stand", tier: "Standard", position: "east", priceInPaise: 220_000, rows: 6, perRow: 8 },
    { code: "N", name: "North End", tier: "Value", position: "north", priceInPaise: 90_000, rows: 4, perRow: 14 },
    { code: "S", name: "South End", tier: "Value", position: "south", priceInPaise: 90_000, rows: 4, perRow: 14 },
  ],
  arena: [
    { code: "PIT", name: "Fan Pit", tier: "Platinum", position: "south", priceInPaise: 800_000, rows: 2, perRow: 16 },
    { code: "GLD", name: "Gold", tier: "Premium", position: "south", priceInPaise: 450_000, rows: 4, perRow: 16 },
    { code: "SLV", name: "Silver", tier: "Standard", position: "south", priceInPaise: 250_000, rows: 5, perRow: 16 },
    { code: "BAL", name: "Balcony", tier: "Value", position: "south", priceInPaise: 120_000, rows: 4, perRow: 18 },
  ],
  theatre: [
    { code: "FRT", name: "Front Rows", tier: "Premium", position: "south", priceInPaise: 250_000, rows: 2, perRow: 12 },
    { code: "STL", name: "Stalls", tier: "Standard", position: "south", priceInPaise: 150_000, rows: 5, perRow: 14 },
    { code: "BAL", name: "Balcony", tier: "Value", position: "south", priceInPaise: 80_000, rows: 3, perRow: 14 },
  ],
};

const iplTeams = [
  { name: "Mumbai Indians", venue: "Wankhede Stadium", city: "Mumbai" },
  { name: "Chennai Super Kings", venue: "M. A. Chidambaram Stadium", city: "Chennai" },
  { name: "Royal Challengers Bengaluru", venue: "M. Chinnaswamy Stadium", city: "Bengaluru" },
  { name: "Kolkata Knight Riders", venue: "Eden Gardens", city: "Kolkata" },
  { name: "Sunrisers Hyderabad", venue: "Rajiv Gandhi International Stadium", city: "Hyderabad" },
  { name: "Delhi Capitals", venue: "Arun Jaitley Stadium", city: "Delhi" },
  { name: "Rajasthan Royals", venue: "Sawai Mansingh Stadium", city: "Jaipur" },
];
const nations = ["India", "Brazil", "Argentina", "Japan", "Morocco", "Portugal", "Nigeria", "Australia"];
const footballVenues = [
  { venue: "Salt Lake Stadium", city: "Kolkata" },
  { venue: "Jawaharlal Nehru Stadium", city: "Kochi" },
  { venue: "Jawaharlal Nehru Stadium", city: "Delhi" },
];

// How each event is scheduled. `every: 2` means every second day. `saleHours` is how long
// before the start the sale opens, so later dates always show a countdown.
const schedules: Record<(typeof demoEvents)[number]["id"], { every: number; offset: number; time: string; saleHours: number; venue: Venue }> = {
  "ipl": { every: 1, offset: 0, time: "19:30", saleHours: 48, venue: "cricket" },
  "fifa": { every: 1, offset: 0, time: "20:00", saleHours: 72, venue: "football" },
  "echoes-tour": { every: 2, offset: 0, time: "19:00", saleHours: 96, venue: "arena" },
  "bassline": { every: 2, offset: 1, time: "18:00", saleHours: 72, venue: "arena" },
  "laugh-riot": { every: 2, offset: 1, time: "21:00", saleHours: 120, venue: "theatre" },
};
const tourStops = [
  { venue: "DY Patil Stadium", city: "Navi Mumbai" }, { venue: "NSCI Dome", city: "Mumbai" },
  { venue: "Gachibowli Indoor Stadium", city: "Hyderabad" }, { venue: "Palace Grounds", city: "Bengaluru" },
];
const theatres = [
  { venue: "The Canvas Laugh Club", city: "Mumbai" }, { venue: "Phoenix Comedy Theatre", city: "Bengaluru" },
  { venue: "Habitat Studio", city: "Delhi" },
];

export const demoScheduleDays = 7;
const istOffsetMs = 330 * 60_000;
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

// Who plays, and where, is worked out from the date alone, so the same date always gives the same fixture.
function fixture(eventId: (typeof demoEvents)[number]["id"], day: number) {
  if (eventId === "ipl") {
    const home = iplTeams[day % iplTeams.length]!;
    const away = iplTeams[(day + 1 + (day % 3)) % iplTeams.length]!;
    return { title: `${home.name} vs ${away.name}`, venueName: home.venue, city: home.city };
  }
  if (eventId === "fifa") {
    const home = nations[day % nations.length]!;
    const away = nations[(day + 3) % nations.length]!;
    const place = footballVenues[day % footballVenues.length]!;
    return { title: `${home} vs ${away}`, venueName: place.venue, city: place.city };
  }
  const place = eventId === "laugh-riot" ? theatres[day % theatres.length]! : tourStops[day % tourStops.length]!;
  const event = demoEvents.find((item) => item.id === eventId)!;
  return { title: `${event.title} · ${place.city}`, venueName: place.venue, city: place.city };
}

// Shows roll forward from `now`, so the demo always has upcoming events.
// IDs include the date, so the same show always gets the same ID.
export function demoShows(now: Date, days = demoScheduleDays) {
  const dates = Array.from({ length: days }, (_unused, day) =>
    new Date(now.getTime() + istOffsetMs + day * 86_400_000).toISOString().slice(0, 10));
  return dates.flatMap((date) => demoEvents.flatMap((event) => {
    const plan = schedules[event.id];
    const day = dayNumber(date);
    if (day % plan.every !== plan.offset) return [];
    const startsAt = new Date(`${date}T${plan.time}:00+05:30`);
    return [{
      id: `${event.id}-${date}`, eventId: event.id, ...fixture(event.id, day), startsAt,
      saleOpensAt: new Date(startsAt.getTime() - plan.saleHours * 3_600_000),
      priceInPaise: Math.min(...layouts[plan.venue].map((section) => section.priceInPaise)), currency: "INR" as const,
    }];
  })).filter((show) => show.startsAt > now);
}

function venueFor(showId: string): Venue {
  const event = demoEvents.find((item) => showId.startsWith(`${item.id}-`));
  return event ? schedules[event.id].venue : "theatre";
}

export function demoSections(showId: string) {
  return layouts[venueFor(showId)].map(({ rows: _rows, perRow: _perRow, ...section }, sortOrder) => ({ showId, ...section, sortOrder }));
}

// Every seat in every section. A label looks like "PAV-C7": section, row letter, seat number.
export function demoSeats(showId: string) {
  return layouts[venueFor(showId)].flatMap((section) =>
    Array.from({ length: section.rows }, (_unused, rowIndex) => String.fromCharCode(65 + rowIndex)).flatMap((row) =>
      Array.from({ length: section.perRow }, (_unused, index) => ({
        showId, sectionCode: section.code, label: `${section.code}-${row}${index + 1}`, row, number: index + 1,
      }))));
}

// Makes sure the demo events exist and are listed. Existing rows are left alone otherwise.
export async function upsertDemoEvents(db: PrismaClient) {
  for (const event of demoEvents) {
    await db.event.upsert({ where: { id: event.id }, create: { ...event, listed: true }, update: { listed: true, featured: event.featured } });
  }
}

// Inserts only missing shows, sections, and seats; existing shows and bookings are never changed.
export async function scheduleDemoShows(db: PrismaClient, now = new Date()) {
  const catalogue = await db.event.findMany({ where: { id: { in: demoEvents.map((event) => event.id) } }, select: { id: true } });
  const listed = new Set(catalogue.map((event) => event.id));
  const shows = demoShows(now).filter((show) => listed.has(show.eventId));
  await db.$transaction([
    db.show.createMany({ data: shows, skipDuplicates: true }),
    db.showSection.createMany({ data: shows.flatMap((show) => demoSections(show.id)), skipDuplicates: true }),
    db.showSeat.createMany({ data: shows.flatMap((show) => demoSeats(show.id)), skipDuplicates: true }),
  ]);
  return shows.length;
}
