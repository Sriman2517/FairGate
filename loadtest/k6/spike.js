// Spike test: many customers arrive for one show within about a minute, sign up
// (or sign in), join the waiting room, then poll every 5 s like the web app.
// Whoever is admitted checks out one seat, which frees the slot for the next person.
//
//   docker compose --profile loadtest run --rm k6 run /scripts/spike.js
//   USERS=1000 RAMP_SECONDS=60 HOLD_SECONDS=120 ... (all optional)
import { sleep } from "k6";
import exec from "k6/execution";
import { checkout, customer, endpointThresholds, join, pickShow, signUpOrIn, summaryWriter, waitForTurn } from "./lib/fairgate.js";

const USERS = Number(__ENV.USERS || 500);
const RAMP_SECONDS = Number(__ENV.RAMP_SECONDS || 60);
// How long people keep polling after the last arrival before the test ends.
const HOLD_SECONDS = Number(__ENV.HOLD_SECONDS || 120);
const CHECKOUT = __ENV.CHECKOUT !== "0";

export const options = {
  scenarios: {
    spike: {
      // One virtual user is one customer who arrives once.
      executor: "per-vu-iterations", vus: USERS, iterations: 1,
      maxDuration: `${RAMP_SECONDS + HOLD_SECONDS + 60}s`, gracefulStop: "10s",
    },
  },
  thresholds: endpointThresholds(["register", "join", "status", "seat_map", "book"]),
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
  setupTimeout: "60s",
};

export function setup() {
  return { showId: pickShow(), runId: `${Date.now().toString(36)}`, startedAt: Date.now() };
}

export default function (data) {
  // Spread arrivals evenly over the ramp, with a little jitter, so ~USERS/RAMP arrive each second.
  const slot = (exec.vu.idInTest - 1) / USERS;
  sleep(Math.max(0, slot * RAMP_SECONDS + (Math.random() - 0.5)));
  const token = signUpOrIn(customer(data.runId));
  if (!token) return;
  const room = join(token, data.showId);
  if (!room) return;
  const deadline = data.startedAt + (RAMP_SECONDS + HOLD_SECONDS) * 1000;
  const admitted = room.status === "admitted" ? room : waitForTurn(token, data.showId, room, deadline);
  if (admitted && CHECKOUT) checkout(token, data.showId, admitted);
}

export const handleSummary = summaryWriter("spike");
