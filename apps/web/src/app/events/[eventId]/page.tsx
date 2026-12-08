import Link from "next/link";
import { notFound } from "next/navigation";
import { getEvent, getShows } from "../../../lib/api";
import { dateParts, formatPrice, formatShortDate, formatTime } from "../../../lib/format";
import { PhotoBanner, categoryLabel } from "../../../components/event-art";
import { eventPhoto } from "../../../lib/event-images";
import { BookTicketsButton } from "../../../components/book-tickets-button";
import { SaleCountdown } from "../../../components/sale-countdown";

export const metadata = { title: "Dates and tickets" };
export default async function EventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const event = await getEvent(eventId);
  if (!event) notFound();
  const { shows, serverTime } = await getShows(event.id);
  const now = Date.parse(serverTime);
  const banner = eventPhoto(event.id, event.category, "banner");
  return <>
    <PhotoBanner photoId={banner.id} position={banner.position} className="event-banner">
      <Link className="banner-back" href="/">← All events</Link>
      <p className="hero-kicker">{categoryLabel(event.category)} · {event.competition}</p>
      <h1>{event.title}</h1>
      <p className="hero-meta">{event.description}</p>
      <p className="banner-facts"><span>About {Math.round(event.durationMinutes / 30) / 2} hours</span><span>Up to 4 tickets per fan</span><span>{shows.length} {shows.length === 1 ? "date" : "dates"}</span></p>
      <div className="hero-actions"><a className="button button-bright" href="#dates">Choose a date</a></div>
    </PhotoBanner>
    <section id="dates" className="home-section" aria-labelledby="dates-heading">
      <div className="section-heading"><h2 id="dates-heading">Fixtures and dates</h2><p>All times in IST</p></div>
      {!shows.length ? <div className="notice"><h3>No dates scheduled yet</h3><p>Check back soon for new dates.</p></div> :
        <ul className="show-list" aria-label="Dates">{shows.map((show) => {
          const onSale = Date.parse(show.saleOpensAt) <= now;
          return <li className="show-row" key={show.id}>
            <div className="show-date" aria-hidden="true"><span>{dateParts(show.startsAt).weekday}</span><strong>{dateParts(show.startsAt).day}</strong><span>{dateParts(show.startsAt).month}</span></div>
            <div className="show-info"><span className={`sale-badge ${onSale ? (show.seatsLeft ? "sale-badge-open" : "sale-badge-sold") : "sale-badge-soon"}`}>{onSale ? (show.seatsLeft ? "On sale now" : "Sold out") : "Sale opens soon"}</span>
              <h3>{show.title}</h3><p className="screen-name">{show.venueName}, {show.city}</p>
              <time dateTime={show.startsAt}>{formatShortDate(show.startsAt)} · {formatTime(show.startsAt)}</time>
            </div>
            <div className="show-booking-link"><p className="ticket-price"><span>from</span>{formatPrice(show.priceInPaise)}<span>{show.seatsLeft} seats left</span></p>
              {onSale ? (show.seatsLeft ? <BookTicketsButton showId={show.id} /> : <Link className="button button-secondary" href={`/shows/${show.id}`}>View seats</Link>)
                : <><SaleCountdown opensAt={show.saleOpensAt} serverTime={serverTime}><BookTicketsButton showId={show.id} /></SaleCountdown>
                  <Link className="preview-link" href={`/shows/${show.id}`}>Preview stands</Link></>}
            </div>
          </li>;
        })}</ul>}
    </section>
  </>;
}
