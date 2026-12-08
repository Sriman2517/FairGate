import { prisma } from "../src/db.js";
import { scheduleDemoShows, upsertDemoEvents } from "../src/demo-catalogue.js";

async function seed() {
  await upsertDemoEvents(prisma);
  // The API also runs this on startup, so shows keep rolling forward without re-seeding.
  return scheduleDemoShows(prisma);
}

try {
  const shows = await seed();
  console.log(`Demo events seeded with ${shows} upcoming shows. Existing rows and bookings were preserved.`);
} catch {
  console.error("Seeding failed. Check DATABASE_URL, database health, and applied migrations.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
