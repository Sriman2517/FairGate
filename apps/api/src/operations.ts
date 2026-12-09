import { prisma } from "./db.js";
import { runRedis, WaitingRoomUnavailable } from "./redis.js";
import { waitingRoomKeys, waitingRoomRules } from "./waiting-room.js";
import { setRoomReader } from "./metrics.js";

export const operationsShowLimit = 50;

// One read-only script gives all counts the same Redis clock. It never prunes,
// renews a heartbeat, or promotes a waiter. Live leases correspond to FIFO members.
const readRooms = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local result = {now}
for i = 1, #KEYS, 2 do
  table.insert(result, redis.call('ZCOUNT', KEYS[i], '(' .. now, '+inf'))
  table.insert(result, redis.call('ZCOUNT', KEYS[i + 1], '(' .. now, '+inf'))
end
return result
`;

// Live waiting and admitted counts for each show, read with one Redis call.
export async function readRoomCounts(showIds: string[]) {
  const result = await runRedis((connection) => connection.evalRo(readRooms, {
    keys: showIds.flatMap((showId) => {
      const [, active, leases] = waitingRoomKeys(showId);
      return [leases, active];
    }), arguments: [],
  })) as number[];
  return { observedAt: new Date(result[0]!).toISOString(),
    rooms: showIds.map((_, i) => ({ waiting: result[1 + i * 2]!, admitted: result[2 + i * 2]! })) };
}
setRoomReader(async (showIds) => (await readRoomCounts(showIds)).rooms);

export async function getOperationsSnapshot() {
  const inventoryObservedAt = new Date();
  // Keep seat totals and bookings consistent even if a customer books between queries.
  // Redis is read AFTER this short transaction, so an outage cannot hold it open.
  const inventory = await prisma.$transaction(async (tx) => {
    const upcoming = await tx.show.findMany({
      where: { startsAt: { gt: inventoryObservedAt } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }], take: operationsShowLimit + 1,
      select: { id: true, title: true, venueName: true, city: true, startsAt: true, saleOpensAt: true,
        event: { select: { title: true } }, _count: { select: { seats: true } } },
    });
    const shows = upcoming.slice(0, operationsShowLimit);
    const bookings = await tx.bookingSeat.groupBy({ by: ["showId"],
      where: { showId: { in: shows.map((show) => show.id) } }, _count: { _all: true } });
    const bookedByShow = new Map(bookings.map((booking) => [booking.showId, booking._count._all]));
    return { hasMore: upcoming.length > operationsShowLimit, shows: shows.map((show) => {
      const bookedSeats = bookedByShow.get(show.id) ?? 0;
      return { id: show.id, eventTitle: show.event.title, title: show.title, venueName: show.venueName,
        city: show.city, startsAt: show.startsAt.toISOString(), saleOpensAt: show.saleOpensAt.toISOString(),
        totalSeats: show._count.seats, bookedSeats, availableSeats: show._count.seats - bookedSeats };
    }) };
  }, { isolationLevel: "RepeatableRead" });

  let queue: Awaited<ReturnType<typeof readRoomCounts>> | null = null;
  try {
    queue = await readRoomCounts(inventory.shows.map((show) => show.id));
  } catch (error) {
    if (!(error instanceof WaitingRoomUnavailable)) throw error;
  }
  return {
    inventoryObservedAt: inventoryObservedAt.toISOString(), queueObservedAt: queue?.observedAt ?? null,
    queueStatus: queue ? "available" as const : "unavailable" as const,
    limit: operationsShowLimit, hasMore: inventory.hasMore,
    shows: inventory.shows.map((show, i) => ({ ...show,
      waitingCustomers: queue ? queue.rooms[i]!.waiting : null,
      activeTurns: queue ? queue.rooms[i]!.admitted : null,
      checkoutCapacity: waitingRoomRules.capacity,
    })),
  };
}
