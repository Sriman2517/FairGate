"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { visitWaitingRoom } from "../app/actions/waiting-room";
import type { EventCategory } from "../lib/api";
import type { Seat, Section } from "../lib/bookings";
import type { WaitingRoomResult } from "../lib/waiting-room-types";
import { applyLiveState, shouldAutoJoin, turnSecondsRemaining, waitSecondsRemaining, waitingRoomView, wantsLiveUpdates } from "../lib/waiting-room-view";
import { BookingForm } from "./booking-form";
import { QueueRing } from "./queue-ring";
import { StadiumMap } from "./stadium-map";
import { useQueueStream } from "./use-queue-stream";
import { useRetryDelay } from "./use-retry-delay";

export function WaitingRoom({ showId, eventId, category, sections, seats, ticketLimit, initialRequestId, initialResult }: {
  showId: string; eventId: string; category: EventCategory; sections: Section[]; seats: Seat[]; ticketLimit: number;
  initialRequestId: string; initialResult: WaitingRoomResult;
}) {
  const [actionResult, action, pending] = useActionState(visitWaitingRoom, initialResult);
  // States pushed over the live stream. Each one is tied to the action result it was applied
  // to, so the next button press or poll (a newer action result) takes over again.
  const [live, setLive] = useState<{ base: WaitingRoomResult; result: WaitingRoomResult } | null>(null);
  const result = live?.base === actionResult ? live.result : actionResult;
  const retryDelay = useRetryDelay(result);
  const [, startTransition] = useTransition();
  const streaming = useQueueStream(showId, wantsLiveUpdates(result), {
    onState: (state) => setLive((previous) => ({
      base: actionResult,
      result: applyLiveState(previous?.base === actionResult ? previous.result : actionResult, state),
    })),
    onClosed: () => setLive({ base: actionResult, result: { error: "This event has started. Booking is closed.", closed: true } }),
  });
  const room = result.waitingRoom;
  const [countdown, setCountdown] = useState({ snapshot: room, seconds: turnSecondsRemaining(room) });
  // A new snapshot must not inherit zero from a previous, expired turn.
  const remaining = countdown.snapshot === room ? countdown.seconds : turnSecondsRemaining(room);
  const view = waitingRoomView(result, remaining);
  const admitted = view === "admitted";
  // Remember whether this visit has been in line, and whether the customer chose to leave,
  // so we only join on their behalf when they arrive, never after they leave or a turn ends.
  const [alreadyQueued, setAlreadyQueued] = useState(false);
  const [leftByChoice, setLeftByChoice] = useState(false);
  const autoJoin = shouldAutoJoin(view, alreadyQueued, leftByChoice);
  const canJoin = (view === "not_joined" || view === "expired") && !autoJoin;
  const [estimate, setEstimate] = useState({ snapshot: room, seconds: waitSecondsRemaining(room), total: waitSecondsRemaining(room) ?? 0 });
  const waitSeconds = estimate.snapshot === room ? estimate.seconds : waitSecondsRemaining(room);
  const bookingRef = useRef<HTMLDivElement>(null);
  const wasAdmitted = useRef(admitted);
  // The 4-ticket limit covers all of this customer's bookings for the show.
  const tickets = result.tickets ?? { held: 0, limit: ticketLimit };
  const maxSeats = Math.max(0, tickets.limit - tickets.held);
  const heading = {
    admitted: "It’s your turn",
    waiting: "You’re in the queue",
    not_joined: autoJoin ? "Joining the queue…" : "The sale is open",
    expired: "Your checkout turn has ended",
    closed: "Booking is closed",
    sign_in: "Sign in to continue",
    unavailable: "We couldn’t check your turn",
  }[view];

  useEffect(() => {
    if (room?.status !== "admitted") return;
    // Use elapsed time from the server snapshot, not the customer's wall clock.
    const received = performance.now();
    const update = () => setCountdown({ snapshot: room, seconds: turnSecondsRemaining(room, performance.now() - received) });
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [room]);

  useEffect(() => {
    if (room?.status === "waiting" || room?.status === "admitted") setAlreadyQueued(true);
  }, [room]);

  useEffect(() => {
    // Clicking Book tickets is the request to join: no second "Join the queue" click.
    if (!autoJoin || pending || retryDelay > 0) return;
    const data = new FormData(); data.set("showId", showId); data.set("operation", "join");
    startTransition(() => action(data));
  }, [action, autoJoin, pending, retryDelay, showId]);

  useEffect(() => {
    if (room?.status !== "waiting") return;
    // Tick the server's estimate down between polls. Each poll brings a fresh estimate.
    const received = performance.now();
    const update = () => setEstimate((previous) => {
      const seconds = waitSecondsRemaining(room, performance.now() - received);
      // The ring's "full" size is the longest estimate seen this visit, so it only ever empties.
      return { snapshot: room, seconds, total: Math.max(previous.total, waitSecondsRemaining(room) ?? 0) };
    });
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [room]);

  useEffect(() => {
    // The moment a turn starts, take the customer straight to seat selection.
    if (admitted && !wasAdmitted.current) {
      bookingRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    wasAdmitted.current = admitted;
  }, [admitted]);

  useEffect(() => {
    // Show the turn in the tab title too, for customers waiting in another tab.
    if (!admitted && view !== "waiting") return;
    const original = document.title;
    document.title = admitted ? "It’s your turn · FairGate" : `#${room?.position ?? ""} in line · FairGate`;
    return () => { document.title = original; };
  }, [admitted, view, room?.position]);

  useEffect(() => {
    // When the stream announces a turn, make one ordinary request: it refreshes the seat map
    // and ticket count on the server before checkout opens.
    if (live?.base === actionResult && live.result.waitingRoom?.status === "admitted" && actionResult.waitingRoom?.status !== "admitted" && !pending) {
      const data = new FormData(); data.set("showId", showId); data.set("operation", "status");
      startTransition(() => action(data));
    }
  }, [action, actionResult, live, pending, showId]);

  useEffect(() => {
    // Live updates replace polling while the stream is connected. Polling is the fallback
    // when the stream cannot connect (blocked by a network, an old browser, a server problem).
    if (streaming) return;
    if (pending || result.closed || result.signInRequired || room?.status === "not_joined") return;
    // Chain one check after the previous response; no overlapping polling requests.
    const timer = setTimeout(() => {
      const data = new FormData(); data.set("showId", showId); data.set("operation", "status");
      startTransition(() => action(data));
    }, result.retryAfterSeconds ? result.retryAfterSeconds * 1000 : room?.pollAfterMs ?? 5000);
    return () => clearTimeout(timer);
  }, [action, pending, result, room, showId, streaming]);

  return (
    <>
      <section className="waiting-room" aria-labelledby="waiting-room-heading">
        <h3 id="waiting-room-heading" aria-live="polite" aria-atomic="true">{heading}</h3>
        {result.notice && <p role="status">{result.notice}</p>}
        {result.error && <p className="form-error" role="alert">{result.error}</p>}
        {retryDelay > 0 && <p>Checking resumes in {retryDelay} seconds. Your place or checkout turn may expire during this pause.</p>}
        {autoJoin && <p role="status">Saving your place in line. This only takes a moment.</p>}
        {view === "waiting" && <>
          <div className="queue-status">
            <QueueRing seconds={waitSeconds} totalSeconds={estimate.total} />
            <dl className="queue-facts">
              <div><dt>Your place</dt><dd className="queue-position" role="status">{room?.position === 1 ? "Next in line" : `#${room?.position}`}</dd></div>
              <div><dt>People waiting</dt><dd>{room?.waitingCount ?? "—"}</dd></div>
              <div><dt>Ahead of you</dt><dd>{Math.max(0, (room?.position ?? 1) - 1)}</dd></div>
            </dl>
          </div>
          <p>Keep this page open. Everyone who joined before you is served first, and seat selection opens here automatically when it’s your turn.</p>
          <p className="field-help">The wait time is an estimate from how long recent checkouts took, so it can move up or down.</p>
          <p className="field-help">{streaming ? "This page updates live while it stays open." : "This page checks your place every few seconds."} If it cannot check in for a minute, your place expires. A turn does not guarantee a seat.</p>
        </>}
        {admitted && <>
          <p>You have up to 2 minutes to pick a stand and your seats, then confirm. We’ll let you know when time is running low.</p>
          <details className="turn-details"><summary>Time left</summary><p className="turn-countdown"><strong role="timer" aria-live="off">{Math.floor(remaining! / 60)}:{String(remaining! % 60).padStart(2, "0")}</strong></p></details>
          {remaining! <= 30 && <p className="time-warning" role="status">Please confirm soon — less than 30 seconds remain before your checkout turn expires.</p>}
        </>}
        {canJoin && !autoJoin && <p>{view === "expired"
          ? "Your checkout turn expired. Check My bookings if you just confirmed; otherwise book tickets to get another turn."
          : "Join the queue to continue. If checkout is busy, we’ll save your place in line automatically."}</p>}
        {tickets.held > 0 && <p className="ticket-limit-note">You already hold {tickets.held} of {tickets.limit} tickets for this event, so you can add {maxSeats} more.</p>}
        {result.signInRequired ? <Link className="button" href={`/login?returnTo=${encodeURIComponent(`/shows/${showId}`)}`}>Sign in again</Link>
          : !result.closed && !autoJoin && <form action={(data) => { if (data.get("operation") === "leave") setLeftByChoice(true); return action(data); }} className="queue-controls">
            <input type="hidden" name="showId" value={showId} />
            <button className={`button ${!canJoin && view !== "unavailable" ? "manual-refresh" : ""}`} name="operation" value={canJoin ? "join" : "status"} disabled={pending || retryDelay > 0}>
              {pending ? "Updating…" : retryDelay > 0 ? "Please wait" : view === "expired" ? "Join the queue again" : canJoin ? "Join the queue" : "Check my turn"}
            </button>
            {(view === "waiting" || admitted) && <button className="button button-secondary" name="operation" value="leave" disabled={pending || retryDelay > 0}>
              {admitted ? "Leave checkout" : "Leave waiting room"}
            </button>}
          </form>}
        {(view === "waiting" || admitted) && <p>If you leave, rejoining puts you at the back of the line. Leaving does not cancel a booking.</p>}
        {view === "unavailable" && <p>Seat selection is paused until we can check your turn. We’ll try again automatically while this page stays open.</p>}
        {result.closed && <p className="queue-controls"><Link className="button" href={`/events/${encodeURIComponent(eventId)}`}>Choose another date</Link><Link className="button button-secondary" href="/bookings">My bookings</Link></p>}
        <noscript><style>{`.manual-refresh { display: inline-flex !important; }`}</style><p>Use “Check my turn” every few seconds to keep your place. After a request-limit pause, wait the displayed time and reload this page.</p></noscript>
      </section>
      {/* Stay mounted so an uncertain booking retry retains its request ID. */}
      <div ref={bookingRef} className="booking-anchor">
        <BookingForm showId={showId} category={category} sections={sections} seats={seats} maxSeats={Math.max(1, maxSeats)}
          turnId={room?.turnId ?? null} initialRequestId={initialRequestId} enabled={admitted && maxSeats > 0} />
      </div>
      {!admitted && <>
        <StadiumMap category={category} sections={sections} seats={seats} />
        {!result.closed && <p className="booking-status">Seat selection opens when it’s your turn. A place in line does not hold a seat.</p>}
        <p className="booking-status"><Link href="/bookings">Check My bookings</Link></p>
      </>}
    </>
  );
}
