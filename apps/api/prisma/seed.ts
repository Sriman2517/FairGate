import { prisma } from "../src/db.js";
import { demoMovies, scheduleDemoShows } from "../src/demo-catalogue.js";

async function seed() {
  for (const movie of demoMovies) {
    await prisma.movie.upsert({ where: { id: movie.id }, create: movie, update: {} });
  }
  // The API also runs this on startup, so showtimes keep rolling forward without re-seeding.
  return scheduleDemoShows(prisma);
}

try {
  const shows = await seed();
  console.log(`Demo catalogue seeded with ${shows} upcoming shows. Existing rows and bookings were preserved.`);
} catch {
  console.error("Seeding failed. Check DATABASE_URL, database health, and applied migrations.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
