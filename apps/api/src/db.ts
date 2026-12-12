import { readApiConfig } from "./config.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

const { databaseUrl: connectionString, databasePoolSize } = readApiConfig();

const adapter = new PrismaPg({
  connectionString,
  connectionTimeoutMillis: 3000,
  // Per process. Every API process (and every cluster worker) opens its own pool, so the
  // database sees processes × this many connections. Keep that under the database's limit.
  max: databasePoolSize,
  statement_timeout: 3000,
  query_timeout: 4000,
});

// One client and connection pool per API process, shared by all route handlers.
export const prisma = new PrismaClient({ adapter });
