// Checkout path: a small crowd joins at the same moment and everyone stays until they have
// booked a seat. This measures how fast 2 checkout slots drain a line, and the
// booking latency and seat conflicts when admitted customers race for seats.
//
//   docker compose --profile loadtest run --rm k6 run /scripts/checkout.js
//   USERS=30 MAX_WAIT_SECONDS=600 ... (optional)
import { sleep } from "k6";
import { checkout, customer, endpointThresholds, join, pickShow, signUpOrIn, summaryWriter, waitForTurn } from "./lib/fairgate.js";

const USERS = Number(__ENV.USERS || 30);
const MAX_WAIT_SECONDS = Number(__ENV.MAX_WAIT_SECONDS || 600);

export const options = {
  scenarios: {
    checkout: { executor: "per-vu-iterations", vus: USERS, iterations: 1, maxDuration: `${MAX_WAIT_SECONDS + 60}s` },
  },
  thresholds: { ...endpointThresholds(["register", "join", "status", "seat_map", "book"]), fg_booked: [`count>=${USERS}`] },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
};

export function setup() {
  return { showId: pickShow(), runId: `${Date.now().toString(36)}`, startedAt: Date.now() };
}

export default function (data) {
  // Everyone arrives within half a second, so a line forms behind the 2 checkout slots.
  sleep(Math.random() * 0.5);
  const token = signUpOrIn(customer(data.runId));
  if (!token) return;
  const room = join(token, data.showId);
  if (!room) return;
  const admitted = room.status === "admitted" ? room : waitForTurn(token, data.showId, room, data.startedAt + MAX_WAIT_SECONDS * 1000);
  if (admitted) checkout(token, data.showId, admitted);
}

export const handleSummary = summaryWriter("checkout");
