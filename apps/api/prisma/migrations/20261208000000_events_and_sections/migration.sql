-- Pivot from a cinema to big events (matches, concerts, comedy).
-- Nothing is deleted: old movies become unlisted FILM events, and every old seat moves
-- into one "General" section so existing tickets keep working.
BEGIN;

-- 1. Movie -> Event.
CREATE TYPE "EventCategory" AS ENUM ('CRICKET', 'FOOTBALL', 'CONCERT', 'COMEDY', 'FILM');
ALTER TABLE "Movie" RENAME TO "Event";
ALTER TABLE "Event" RENAME CONSTRAINT "Movie_pkey" TO "Event_pkey";
ALTER TABLE "Event" RENAME CONSTRAINT "Movie_durationMinutes_positive" TO "Event_durationMinutes_positive";
ALTER TABLE "Event" RENAME COLUMN "synopsis" TO "description";
ALTER TABLE "Event"
  ADD COLUMN "category" "EventCategory" NOT NULL DEFAULT 'FILM',
  ADD COLUMN "competition" TEXT NOT NULL DEFAULT 'Cinema',
  ADD COLUMN "listed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Event" ALTER COLUMN "category" DROP DEFAULT, ALTER COLUMN "competition" DROP DEFAULT;
UPDATE "Event" SET "featured" = false;
ALTER TABLE "Event" DROP COLUMN "language", DROP COLUMN "genre", DROP COLUMN "posterPath";

-- 2. Shows get their own title, a venue and city, and a sale-open time.
ALTER TABLE "Show" RENAME COLUMN "movieId" TO "eventId";
ALTER TABLE "Show" RENAME CONSTRAINT "Show_movieId_fkey" TO "Show_eventId_fkey";
ALTER INDEX "Show_movieId_startsAt_idx" RENAME TO "Show_eventId_startsAt_idx";
ALTER TABLE "Show" RENAME COLUMN "cinemaName" TO "venueName";
ALTER TABLE "Show" RENAME COLUMN "screenName" TO "city";
ALTER TABLE "Show" ADD COLUMN "title" TEXT, ADD COLUMN "saleOpensAt" TIMESTAMPTZ(3);
UPDATE "Show" AS s SET "title" = e."title", "saleOpensAt" = s."startsAt" - INTERVAL '7 days'
FROM "Event" AS e WHERE e."id" = s."eventId";
ALTER TABLE "Show" ALTER COLUMN "title" SET NOT NULL, ALTER COLUMN "saleOpensAt" SET NOT NULL;
ALTER TABLE "Show" ADD CONSTRAINT "Show_saleOpensAt_before_start" CHECK ("saleOpensAt" < "startsAt");

-- 3. Sections: each stand has its own name, tier, and price.
CREATE TABLE "ShowSection" (
  "showId" TEXT NOT NULL,
  "code" VARCHAR(4) NOT NULL,
  "name" TEXT NOT NULL,
  "tier" TEXT NOT NULL,
  "position" TEXT NOT NULL,
  "priceInPaise" INTEGER NOT NULL,
  "sortOrder" INTEGER NOT NULL,
  CONSTRAINT "ShowSection_pkey" PRIMARY KEY ("showId", "code"),
  CONSTRAINT "ShowSection_code_check" CHECK ("code" ~ '^[A-Z]{1,4}$'),
  CONSTRAINT "ShowSection_position_check" CHECK ("position" IN ('north', 'south', 'east', 'west')),
  CONSTRAINT "ShowSection_priceInPaise_check" CHECK ("priceInPaise" >= 0),
  CONSTRAINT "ShowSection_showId_fkey" FOREIGN KEY ("showId") REFERENCES "Show"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "ShowSection" ("showId", "code", "name", "tier", "position", "priceInPaise", "sortOrder")
SELECT "id", 'GEN', 'General', 'Standard', 'south', "priceInPaise", 0 FROM "Show";

-- 4. Seats belong to a section, and the label includes it ("A1" becomes "GEN-A1").
-- Renaming a seat label cascades to BookingSeat through its ON UPDATE CASCADE foreign key.
ALTER TABLE "ShowSeat" ADD COLUMN "sectionCode" VARCHAR(4);
UPDATE "ShowSeat" SET "sectionCode" = 'GEN';
ALTER TABLE "ShowSeat" ALTER COLUMN "sectionCode" SET NOT NULL;
ALTER TABLE "ShowSeat" DROP CONSTRAINT "ShowSeat_label_check";
UPDATE "ShowSeat" SET "label" = 'GEN-' || "label";
ALTER TABLE "ShowSeat" ADD CONSTRAINT "ShowSeat_label_check"
  CHECK ("label" = "sectionCode" || '-' || "row" || "number"::text);
DROP INDEX "ShowSeat_showId_row_number_key";
CREATE UNIQUE INDEX "ShowSeat_showId_sectionCode_row_number_key" ON "ShowSeat"("showId", "sectionCode", "row", "number");
ALTER TABLE "ShowSeat" ADD CONSTRAINT "ShowSeat_showId_sectionCode_fkey"
  FOREIGN KEY ("showId", "sectionCode") REFERENCES "ShowSection"("showId", "code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Fast lookup for "how many tickets does this customer already hold for this show?".
CREATE INDEX "Booking_userId_showId_idx" ON "Booking"("userId", "showId");

COMMIT;
