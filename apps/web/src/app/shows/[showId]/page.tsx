import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { WaitingRoom } from "../../../components/waiting-room";
import { EventArt } from "../../../components/event-art";
import { SaleCountdown } from "../../../components/sale-countdown";
import { StadiumMap } from "../../../components/stadium-map";
import { BookTicketsButton } from "../../../components/book-tickets-button";
import { getCurrentUser } from "../../../lib/auth";
import { getShow } from "../../../lib/bookings";
import { readWaitingRoom } from "../../../lib/waiting-room";
import { formatPrice, formatShowTime } from "../../../lib/format";

export const metadata = { title: "Get tickets" };
export default async function ShowPage({ params, searchParams }: {
  params: Promise<{ showId: string }>; searchParams: Promise<{ entry?: string }>;
}) {
  const { showId } = await params;
  const data = await getShow(showId);
  if (!data) notFound();
  const { show, sections, seats, serverTime, ticketLimit } = data;
  const user = await getCurrentUser();
  const now = Date.parse(serverTime);
  const started = Date.parse(show.startsAt) <= now;
  const saleOpen = Date.parse(show.saleOpensAt) <= now;
  const availableCount = seats.filter((seat) => seat.available).length;
  const bookable = !started && saleOpen && availableCount > 0;
  // Viewing/prefetching this page never joins the line.
  const waitingRoom = user && bookable ? await readWaitingRoom(showId) : undefined;
  const entryFailed = (await searchParams).entry === "unavailable";
  return <>
    <Link className="back-link" href={`/events/${show.eventId}`}>← All dates</Link>
    <div className="checkout-heading">
      <div className="checkout-art"><EventArt category={show.category} eventId={show.eventId} title={show.title} size="small" preload /></div>
      <div><p className="eyebrow">{show.competition.toUpperCase()}</p><h1>{show.title}</h1>
        <p>{show.venueName}, {show.city}</p><p><time dateTime={show.startsAt}>{formatShowTime(show.startsAt)}</time> (IST)</p></div>
    </div>
    <section className="notice seating-panel" aria-labelledby="seating-heading">
      <div className="section-heading"><div><p className="eyebrow">CHOOSE YOUR STAND</p><h2 id="seating-heading">Get your tickets</h2></div>
        <p>{availableCount} of {seats.length} seats left · from {formatPrice(show.priceInPaise)}</p></div>
      <p className="ticket-rule-note">Up to {ticketLimit} tickets per fan for this event · Seats are held only once your booking is confirmed</p>
      {entryFailed && waitingRoom?.waitingRoom?.status !== "admitted" && waitingRoom?.waitingRoom?.status !== "waiting" && <p className="form-error" role="alert">We couldn’t add you to the queue. It may be full, not open yet, or temporarily unavailable. Please try again shortly.</p>}
      {user && bookable ? <WaitingRoom key={show.id} showId={show.id} eventId={show.eventId} category={show.category} sections={sections} seats={seats}
        ticketLimit={ticketLimit} initialRequestId={randomUUID()} initialResult={waitingRoom!} /> : <div className="booking-empty">
        {!started && !saleOpen && <div className="presale">
          <h3>Tickets go on sale soon</h3>
          <SaleCountdown opensAt={show.saleOpensAt} serverTime={serverTime} size="large" refreshWhenOpen>
            <p role="status">The sale is open. Joining the queue…</p>
          </SaleCountdown>
          <p>{user ? "Keep this page open. When the countdown ends you’ll join the queue automatically, and seat selection opens as soon as it’s your turn."
            : "When the countdown ends, everyone can join the queue at the same moment. Turns are handed out in the order people join."}</p>
          {!user && <p><Link href={`/login?returnTo=${encodeURIComponent(`/shows/${show.id}`)}`}>Sign in now</Link> so you’re ready when the sale opens.</p>}
        </div>}
        <StadiumMap category={show.category} sections={sections} seats={seats} />
        {started ? <p>This event has started. Booking is closed.</p> : availableCount === 0 ? <p>This event is sold out. Choose another date.</p>
          : saleOpen && <><p>Sign in to join the queue for this event.</p><BookTicketsButton showId={show.id} /></>}
        {(started || availableCount === 0) && <Link className="button" href={`/events/${show.eventId}`}>Choose another date</Link>}
      </div>}
    </section>
  </>;
}
