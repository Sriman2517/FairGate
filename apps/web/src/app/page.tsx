import Link from "next/link";
import { getEvents } from "../lib/api";
import { formatPrice, formatShortDate, formatTime } from "../lib/format";
import { EventArt, categoryLabel } from "../components/event-art";
import { SaleCountdown } from "../components/sale-countdown";

export default async function EventsPage() {
  const { events, serverTime } = await getEvents();
  const hero = events.find((event) => event.id === "ipl" && event.nextOnSale) ?? events.find((event) => event.nextOnSale);
  const heroShow = hero?.nextOnSale;
  // Every sale that has not opened yet, soonest first.
  const openingSoon = events.filter((event) => event.nextSale)
    .sort((a, b) => Date.parse(a.nextSale!.saleOpensAt) - Date.parse(b.nextSale!.saleOpensAt)).slice(0, 3);
  return <>
    {hero && heroShow && <section className="event-hero" aria-labelledby="hero-heading">
      <div className="hero-copy">
        <p className="eyebrow">{hero.competition.toUpperCase()} · ON SALE NOW</p>
        <h1 id="hero-heading">Big games sell out in minutes.<br /><em>Here, everyone gets a fair turn.</em></h1>
        <p>{heroShow.title} · {heroShow.venueName}, {heroShow.city}<br />{formatShortDate(heroShow.startsAt)} · {formatTime(heroShow.startsAt)} IST</p>
        <Link className="button" href={`/shows/${heroShow.id}`}>Get tickets<span aria-hidden="true">↗</span></Link>
        <span className="hero-caption">VIRTUAL QUEUE · UP TO 4 TICKETS PER FAN · DEMO ONLY</span>
      </div>
      <div className="hero-art"><EventArt category={hero.category} title={heroShow.title} label={hero.competition} size="hero" /></div>
    </section>}

    {openingSoon.length > 0 && <section className="opening-soon" aria-labelledby="opening-heading">
      <div className="section-heading"><div><p className="eyebrow">SET A REMINDER</p><h2 id="opening-heading">Sales opening soon</h2></div><p>The queue opens for everyone at the same moment</p></div>
      <ul className="opening-list">{openingSoon.map((event) => <li key={event.id}>
        <div><span className="opening-category">{categoryLabel(event.category)}</span><h3>{event.nextSale!.title}</h3>
          <p>{event.nextSale!.city} · {formatShortDate(event.nextSale!.startsAt)}</p></div>
        <SaleCountdown opensAt={event.nextSale!.saleOpensAt} serverTime={serverTime}><Link className="button" href={`/shows/${event.nextSale!.id}`}>On sale now ↗</Link></SaleCountdown>
        <Link className="preview-link" href={`/shows/${event.nextSale!.id}`}>Preview stands</Link>
      </li>)}</ul>
    </section>}

    <section className="catalogue" aria-labelledby="events-heading">
      <div className="section-heading"><div><p className="eyebrow">MATCHES, CONCERTS AND COMEDY</p><h2 id="events-heading">Big events, fair tickets</h2></div><p>Real competitions, fictional fixtures</p></div>
      {!events.length ? <div className="notice"><h3>No events listed yet</h3><p>Check back soon for new dates.</p></div> :
        <ul className="event-grid">{events.map((event) => <li className="event-card" key={event.id}>
          <Link className="art-link" href={`/events/${event.id}`} aria-label={`See dates for ${event.title}`}>
            <EventArt category={event.category} title={event.nextOnSale?.title ?? event.nextSale?.title ?? event.title} label={event.competition} />
          </Link>
          <div className="event-card-copy"><p className="event-meta">{categoryLabel(event.category)} <span aria-hidden="true">/</span> {event.upcomingShows} upcoming {event.upcomingShows === 1 ? "date" : "dates"}</p>
            <h3>{event.title}</h3><p className="genre">{event.fromPriceInPaise !== null ? `From ${formatPrice(event.fromPriceInPaise)}` : "Dates coming soon"}</p>
            <Link className="event-action" href={`/events/${event.id}`}>See dates <span aria-hidden="true">↗</span></Link>
          </div>
        </li>)}</ul>}
    </section>

    <section className="booking-guide" aria-labelledby="booking-guide-heading">
      <div className="section-heading"><div><p className="eyebrow">HOW THE FAIR QUEUE WORKS</p><h2 id="booking-guide-heading">From countdown to confirmed, in three steps.</h2></div></div>
      <ol className="booking-steps">
        <li><h3>Be there when the sale opens</h3><p>Every sale has a countdown. When it ends, everyone can join the queue at the same moment.</p></li>
        <li><h3>Wait your turn, in order</h3><p>A few fans at a time get a 2-minute checkout turn. Everyone else keeps their place in line.</p></li>
        <li><h3>Pick your stand and seats</h3><p>Choose a stand on the venue map, then up to 4 seats. They are booked together or not at all.</p></li>
      </ol>
      <p className="field-help">A place in line is not a reservation. Your seats are yours once confirmed. No payment is collected.</p>
    </section>
  </>;
}
