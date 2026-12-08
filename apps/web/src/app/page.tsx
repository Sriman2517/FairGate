import Image from "next/image";
import Link from "next/link";
import { getEvents } from "../lib/api";
import { formatPrice, formatShortDate, formatTime } from "../lib/format";
import { EventArt, PhotoBanner, categoryLabel } from "../components/event-art";
import { SaleCountdown } from "../components/sale-countdown";
import { eventPhoto, photos } from "../lib/event-images";

export default async function EventsPage() {
  const { events, serverTime } = await getEvents();
  const hero = events.find((event) => event.id === "ipl" && event.nextOnSale) ?? events.find((event) => event.nextOnSale);
  const heroShow = hero?.nextOnSale;
  const heroPhoto = hero ? eventPhoto(hero.id, hero.category, "banner") : photos.crowd;
  // Every sale that has not opened yet, soonest first.
  const openingSoon = events.filter((event) => event.nextSale)
    .sort((a, b) => Date.parse(a.nextSale!.saleOpensAt) - Date.parse(b.nextSale!.saleOpensAt)).slice(0, 3);
  const quickLinks = [
    { href: "/events/ipl", label: "Cricket", photo: photos.cricketStadium },
    { href: "/events/fifa", label: "Football", photo: photos.footballStadium },
    { href: "/events/echoes-tour", label: "Concerts", photo: photos.concert },
    { href: "/events/laugh-riot", label: "Comedy", photo: photos.comedy },
  ];
  return <>
    <PhotoBanner photoId={heroPhoto.id} position={heroPhoto.position} className="home-hero">
      {hero && heroShow ? <>
        <p className="hero-kicker"><span className="live-dot" aria-hidden="true" />{hero.competition} · On sale now</p>
        <h1>{heroShow.title}</h1>
        <p className="hero-meta">{heroShow.venueName}, {heroShow.city} · {formatShortDate(heroShow.startsAt)} · {formatTime(heroShow.startsAt)} IST</p>
        <div className="hero-actions">
          <Link className="button button-bright" href={`/shows/${heroShow.id}`}>Get tickets</Link>
          <Link className="button button-ghost" href={`/events/${hero.id}`}>All {hero.title} dates</Link>
        </div>
      </> : <>
        <p className="hero-kicker">Cricket · Football · Concerts · Comedy</p>
        <h1>The biggest nights, with a fair shot at tickets</h1>
        <div className="hero-actions"><a className="button button-bright" href="#events">Browse events</a></div>
      </>}
    </PhotoBanner>

    <nav className="quick-links" aria-label="Browse by category">
      {quickLinks.map((link) => <Link key={link.href} href={link.href} className="quick-link">
        <Image src={link.photo.id} alt="" fill sizes="(max-width: 700px) 50vw, 280px" style={{ objectFit: "cover", objectPosition: link.photo.position ?? "50% 50%" }} />
        <span>{link.label}</span>
      </Link>)}
    </nav>

    {openingSoon.length > 0 && <section className="home-section" aria-labelledby="opening-heading">
      <div className="section-heading"><h2 id="opening-heading">Sales opening soon</h2><p>Everyone joins the queue at the same moment</p></div>
      <ul className="opening-list">{openingSoon.map((event) => <li key={event.id} className="opening-card">
        <Link href={`/shows/${event.nextSale!.id}`} className="opening-photo" tabIndex={-1} aria-hidden="true">
          <EventArt category={event.category} eventId={event.id} title={event.nextSale!.title} size="small" />
        </Link>
        <div className="opening-body">
          <span className="opening-category">{event.competition}</span>
          <h3><Link href={`/shows/${event.nextSale!.id}`}>{event.nextSale!.title}</Link></h3>
          <p>{event.nextSale!.city} · {formatShortDate(event.nextSale!.startsAt)}</p>
          <SaleCountdown opensAt={event.nextSale!.saleOpensAt} serverTime={serverTime}><Link className="button" href={`/shows/${event.nextSale!.id}`}>On sale now</Link></SaleCountdown>
        </div>
      </li>)}</ul>
    </section>}

    <section className="home-section" id="events" aria-labelledby="events-heading">
      <div className="section-heading"><h2 id="events-heading">Upcoming events</h2><Link href="/bookings" className="see-all">My bookings <span aria-hidden="true">→</span></Link></div>
      {!events.length ? <div className="notice"><h3>No events listed yet</h3><p>Check back soon for new dates.</p></div> :
        <ul className="event-grid">{events.map((event) => <li className="event-card" key={event.id}>
          <Link className="art-link" href={`/events/${event.id}`} tabIndex={-1} aria-hidden="true">
            <EventArt category={event.category} eventId={event.id} title={event.title} label={event.competition} />
          </Link>
          <div className="event-card-copy">
            <h3><Link href={`/events/${event.id}`}>{event.title}</Link></h3>
            <p className="event-meta">{event.upcomingShows} upcoming {event.upcomingShows === 1 ? "date" : "dates"}{event.fromPriceInPaise !== null && <> · From {formatPrice(event.fromPriceInPaise)}</>}</p>
            {event.nextOnSale && <p className="event-next">Next: {event.nextOnSale.title} · {formatShortDate(event.nextOnSale.startsAt)}</p>}
          </div>
        </li>)}</ul>}
    </section>

    <section className="fair-band" id="how-it-works" aria-labelledby="booking-guide-heading">
      <div className="fair-band-photo"><Image src={photos.trophy.id} alt="" fill sizes="(max-width: 850px) 100vw, 45vw" style={{ objectFit: "cover" }} /></div>
      <div className="fair-band-copy">
        <p className="eyebrow">How the fair queue works</p>
        <h2 id="booking-guide-heading">No bots. No refresh races. Just your turn.</h2>
        <ol className="booking-steps">
          <li><h3>Be there when the sale opens</h3><p>Every sale has a countdown. When it ends, everyone can join the queue at the same moment.</p></li>
          <li><h3>Wait your turn, in order</h3><p>A few fans at a time get a 2-minute checkout turn. Everyone else keeps their place in line.</p></li>
          <li><h3>Pick your stand and seats</h3><p>Choose a stand on the venue map, then up to 4 seats. They are booked together or not at all.</p></li>
        </ol>
      </div>
    </section>
  </>;
}
