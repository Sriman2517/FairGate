// Shared steps for FairGate's k6 scripts: sign up or sign in, join the line,
// poll like the browser does, and check out once admitted.
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import exec from "k6/execution";

export const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:4000").replace(/\/$/, "");

// Refuse to point this at a hosted deployment. These scripts are for a local stack only.
const host = BASE_URL.replace(/^https?:\/\//, "").split(/[/:]/)[0];
if (!["127.0.0.1", "localhost", "api", "lb", "host.docker.internal"].includes(host) && __ENV.I_AM_SURE_THIS_IS_LOCAL !== "yes") {
  throw new Error(`Refusing to load test ${host}. Run these scripts against a local stack only.`);
}

// 409 and 429 are answers the API is designed to give under load (seat taken, line full,
// rate limit). Count them separately instead of as transport failures.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 409, 429));

export const metrics = {
  signInOk: new Rate("fg_sign_in_ok"),
  joinOk: new Rate("fg_join_ok"),
  admitted: new Counter("fg_admitted"),
  booked: new Counter("fg_booked"),
  seatConflicts: new Counter("fg_seat_conflicts"),
  rateLimited: new Counter("fg_rate_limited"),
  unexpected: new Counter("fg_unexpected_responses"),
  // Time a customer spent in line, from joining to seeing "admitted" on a poll.
  queueWait: new Trend("fg_queue_wait", true),
  // Time from seeing "admitted" to holding a confirmed booking (seat map + POST /bookings).
  checkoutTime: new Trend("fg_checkout_time", true),
};

function json(response) {
  try { return response.json(); } catch { return null; }
}

function note(response, expected) {
  if (response.status === 429) metrics.rateLimited.add(1);
  else if (!expected.includes(response.status)) metrics.unexpected.add(1, { status: String(response.status) });
}

// Pick an on-sale show once, in setup(), so every virtual user targets the same line.
// Defaults to the unlisted show that `npm run loadtest:show` creates (1,000 free seats,
// empty line). Reset it before every run so runs are comparable.
export function pickShow() {
  const fixture = __ENV.SHOW_ID || "loadtest-show";
  const found = http.get(`${BASE_URL}/shows/${fixture}`, { tags: { name: "setup" } });
  if (found.status === 200) {
    const free = json(found).seats.filter((seat) => seat.available).length;
    console.log(`Target show ${fixture}: ${free} free seats.`);
    return fixture;
  }
  if (__ENV.SHOW_ID) throw new Error(`Show ${__ENV.SHOW_ID} was not found (${found.status}).`);
  const response = http.get(`${BASE_URL}/events`, { tags: { name: "events" } });
  const body = json(response);
  if (response.status !== 200 || !body) throw new Error(`GET /events failed with ${response.status}. Is the API running at ${BASE_URL}?`);
  const preferred = __ENV.EVENT_ID || "ipl";
  const events = [...body.events].sort((a, b) => (b.id === preferred) - (a.id === preferred));
  const event = events.find((candidate) => candidate.nextOnSale);
  if (!event) throw new Error("No show is on sale. Start the API once so it schedules demo shows, or pass SHOW_ID.");
  return event.nextOnSale.id;
}

// A unique customer per virtual user and run, so reruns do not collide on emails.
export function customer(runId) {
  const id = exec.vu.idInTest;
  return { name: `Load Test ${id}`, email: `k6-${runId}-${id}@fairgate.test`, password: `k6-load-test-password-${runId}` };
}

export function signUpOrIn(person) {
  const params = { headers: { "Content-Type": "application/json" }, tags: { name: "register" } };
  let response = http.post(`${BASE_URL}/auth/register`, JSON.stringify(person), params);
  if (response.status === 409) {
    response = http.post(`${BASE_URL}/auth/login`, JSON.stringify({ email: person.email, password: person.password }),
      { ...params, tags: { name: "login" } });
  }
  note(response, [200, 201]);
  const token = json(response)?.session?.token;
  metrics.signInOk.add(Boolean(token));
  return token || null;
}

function authed(token, name) {
  return { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, tags: { name } };
}

export function join(token, showId) {
  const response = http.post(`${BASE_URL}/waiting-room/${showId}/join`, null, authed(token, "join"));
  note(response, [200, 409]);
  const ok = check(response, { "join answered 200": (r) => r.status === 200 });
  metrics.joinOk.add(ok);
  return ok ? json(response).waitingRoom : null;
}

export function status(token, showId) {
  const response = http.get(`${BASE_URL}/waiting-room/${showId}`, authed(token, "status"));
  note(response, [200, 409]);
  if (response.status === 200) return json(response).waitingRoom;
  // 409 means sold out or started: a real customer would stop waiting here.
  if (response.status === 409) return { status: "closed" };
  return null;
}

// Poll every pollAfterMs (5 s, like the web app) until admitted or the deadline passes.
export function waitForTurn(token, showId, first, deadlineMs) {
  const joinedAt = Date.now();
  let room = first;
  while (room && room.status === "waiting" && Date.now() < deadlineMs) {
    sleep((room.pollAfterMs || 5000) / 1000);
    room = status(token, showId) || room;
  }
  if (room && room.status === "admitted") {
    metrics.admitted.add(1);
    metrics.queueWait.add(Date.now() - joinedAt);
    return room;
  }
  return null;
}

// Load the seat map, try a random free seat, and retry a few times if someone beats us to it.
export function checkout(token, showId, room) {
  const started = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    const seatMap = http.get(`${BASE_URL}/shows/${showId}`, { tags: { name: "seat_map" } });
    note(seatMap, [200]);
    const free = (json(seatMap)?.seats || []).filter((seat) => seat.available);
    if (free.length === 0) return false;
    const seat = free[Math.floor(Math.random() * Math.min(free.length, 40))];
    const response = http.post(`${BASE_URL}/bookings`,
      JSON.stringify({ showId, seatLabels: [seat.label], requestId: crypto.randomUUID(), turnId: room.turnId }), authed(token, "book"));
    note(response, [200, 201, 409]);
    if (response.status === 201 || response.status === 200) {
      metrics.booked.add(1);
      metrics.checkoutTime.add(Date.now() - started);
      return true;
    }
    if (response.status !== 409) return false;
    metrics.seatConflicts.add(1);
  }
  return false;
}

// Per-endpoint thresholds make k6 print p95/p99 for each named request in its summary.
export function endpointThresholds(names) {
  const thresholds = { http_req_failed: ["rate<0.01"], fg_unexpected_responses: ["count<1"] };
  for (const name of names) thresholds[`http_req_duration{name:${name}}`] = ["p(95)<2000"];
  return thresholds;
}

export function summaryWriter(prefix) {
  return (data) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return {
      [`/results/${prefix}-${stamp}.json`]: JSON.stringify(data, null, 2),
      stdout: textSummary(data),
    };
  };
}

// A compact summary: the numbers the write-up needs, one line each.
function textSummary(data) {
  const lines = [];
  const m = data.metrics;
  const fmt = (v) => (v === undefined ? "-" : `${Math.round(v * 10) / 10}`);
  for (const [key, metric] of Object.entries(m).sort()) {
    if (metric.type === "trend") {
      const v = metric.values;
      lines.push(`${key.padEnd(44)} avg=${fmt(v.avg)} p50=${fmt(v.med)} p95=${fmt(v["p(95)"])} p99=${fmt(v["p(99)"])} max=${fmt(v.max)}`);
    } else if (metric.type === "counter") {
      lines.push(`${key.padEnd(44)} count=${metric.values.count} rate=${fmt(metric.values.rate)}/s`);
    } else if (metric.type === "rate") {
      lines.push(`${key.padEnd(44)} ${fmt(metric.values.rate * 100)}% (${metric.values.passes} of ${metric.values.passes + metric.values.fails})`);
    }
  }
  const failed = Object.entries(m).filter(([, metric]) => metric.thresholds && Object.values(metric.thresholds).some((t) => !t.ok)).map(([k]) => k);
  lines.push("", failed.length ? `Thresholds crossed: ${failed.join(", ")}` : "All thresholds held.");
  return lines.join("\n") + "\n";
}
