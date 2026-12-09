// Creates (or resets) one unlisted show for k6 runs, so every run starts with the same
// empty line and the same number of free seats. Local services only.
//   npm run loadtest:show
import "dotenv/config";
import { requireLocalServices } from "./traffic-metrics.js";

export const loadTestShow = { eventId: "loadtest", showId: "loadtest-show", rows: 20, seatsPerRow: 50, priceInPaise: 150_000 };

async function main() {
  // Validate BEFORE importing database/Redis modules.
  requireLocalServices(process.env.DATABASE_URL, process.env.REDIS_URL);
  const { prisma } = await import("../src/db.js");
  const { getRedis, closeRedis } = await import("../src/redis.js");
  const { waitingRoomKeys } = await import("../src/waiting-room.js");
  const { eventId, showId, rows, seatsPerRow, priceInPaise } = loadTestShow;
  const now = Date.now();
  const startsAt = new Date(now + 2 * 86_400_000);
  try {
    await prisma.$transaction(async (tx) => {
      // Unlisted, so it never shows up on the site's home page.
      await tx.event.upsert({ where: { id: eventId }, update: {}, create: { id: eventId, title: "Load test", category: "CONCERT",
        competition: "Synthetic k6 fixture", description: "Created by npm run loadtest:show.", durationMinutes: 120, listed: false } });
      // Bookings cascade to their seats and release jobs.
      const removed = await tx.booking.deleteMany({ where: { showId } });
      await tx.show.upsert({ where: { id: showId },
        update: { startsAt, saleOpensAt: new Date(now - 3_600_000) },
        create: { id: showId, eventId, title: "Load test night", venueName: "Local machine", city: "Localhost", startsAt,
          saleOpensAt: new Date(now - 3_600_000), priceInPaise, currency: "INR" } });
      await tx.showSection.upsert({ where: { showId_code: { showId, code: "LT" } }, update: {},
        create: { showId, code: "LT", name: "Load test stand", tier: "Standard", position: "south", priceInPaise, sortOrder: 0 } });
      const seats = Array.from({ length: rows * seatsPerRow }, (_, i) => {
        const row = String.fromCharCode(65 + Math.floor(i / seatsPerRow));
        const number = (i % seatsPerRow) + 1;
        return { showId, sectionCode: "LT", row, number, label: `LT-${row}${number}` };
      });
      await tx.showSeat.createMany({ data: seats, skipDuplicates: true });
      console.info(JSON.stringify({ event: "loadtest_show_ready", showId, seats: seats.length, bookingsRemoved: removed.count }));
    }, { timeout: 30_000 });
    // Start with an empty line and no leftover checkout turns.
    const redis = await getRedis();
    await redis.del(waitingRoomKeys(showId));
  } finally {
    await prisma.$disconnect();
    await closeRedis();
  }
}

await main();
