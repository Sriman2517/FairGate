import { prisma } from "./db.js";
import { finishWaitingRoomTurn } from "./waiting-room.js";

// How long one API process may hold a release job before another process may retry it.
// Long enough for a slow Redis call; short enough that a crashed process delays a turn only briefly.
export const releaseClaimMs = 30_000;

// Several API processes run this worker. Each one claims a job before working on it, by
// moving the job's next attempt into the future in one conditional UPDATE. Postgres lets
// only one of two concurrent UPDATEs of the same row see the old time, so only one
// process wins; the others skip the job. A process that dies mid-job leaves the claim to
// run out, and another process retries it then.
async function claimRelease(bookingId: string) {
  const now = new Date();
  const claimed = await prisma.bookingRelease.updateMany({
    // A new job's time comes from the database clock. The 1 s allowance keeps a small clock
    // difference between this server and the database from sending it to the slower worker path.
    where: { bookingId, nextAttemptAt: { lte: new Date(now.getTime() + 1000) } },
    data: { nextAttemptAt: new Date(now.getTime() + releaseClaimMs) },
  });
  return claimed.count === 1;
}

// The durable row is committed WITH the ticket. Failure here never undoes a booking.
// Returns false only when this process tried the job and failed; true when the job is done,
// gone, or currently claimed by another process.
export async function releaseBookingTurn(bookingId: string, finish = finishWaitingRoomTurn): Promise<boolean> {
  try {
    if (!(await claimRelease(bookingId))) return true;
    const job = await prisma.bookingRelease.findUnique({ where: { bookingId } });
    if (!job) return true;
    const available = await prisma.showSeat.findFirst({ where: { showId: job.showId, booking: null }, select: { label: true } });
    await finish(job.userId, job.showId, job.startsAt, available !== null, job.turnId);
    await prisma.bookingRelease.deleteMany({ where: { bookingId } });
    return true;
  } catch {
    await prisma.bookingRelease.updateMany({ where: { bookingId }, data: {
      attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + 5000),
    } }).catch(() => undefined);
    return false;
  }
}

export function startReleaseWorker() {
  let stopped = false;
  let running: Promise<void> | undefined;
  async function batch() {
    try {
      const jobs = await prisma.bookingRelease.findMany({ where: { nextAttemptAt: { lte: new Date() } },
        orderBy: [{ nextAttemptAt: "asc" }, { bookingId: "asc" }], take: 20, select: { bookingId: true } });
      for (const job of jobs) {
        if (stopped) break;
        await releaseBookingTurn(job.bookingId);
      }
    } catch { /* Dependencies may be down. Durable jobs remain for the next batch. */ }
  }
  function tick() {
    if (!stopped && !running) running = batch().finally(() => { running = undefined; });
  }
  const timer = setInterval(tick, 5000);
  timer.unref();
  tick();
  return async () => { stopped = true; clearInterval(timer); await running; };
}
