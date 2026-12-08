import { EventArt } from "../../components/event-art";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthenticationRequired, getBookings, type Booking } from "../../lib/bookings";
import { formatPrice, formatShowTime } from "../../lib/format";

export const metadata = { title: "My bookings" };

export default async function BookingsPage() {
  let bookings: Booking[];
  try {
    bookings = await getBookings();
  } catch (error) {
    if (error instanceof AuthenticationRequired) redirect("/login?returnTo=%2Fbookings");
    throw error;
  }

  return (
    <>
      <div className="page-heading">
        <p className="eyebrow">YOUR FAIRGATE ACCOUNT</p>
        <h1>My bookings</h1>
        <p>All your confirmed tickets in one place.</p>
      </div>
      {bookings.length === 0 ? (
        <section className="notice">
          <h2>No bookings yet</h2>
          <p>Pick an event, wait for your turn, and book your first tickets.</p>
          <p><Link href="/">Browse events</Link></p>
        </section>
      ) : (
        <ul className="show-list" aria-label="Your bookings">
          {bookings.map((booking) => (
            <li className="show-row" key={booking.id}>
              <div className="booking-list-film"><div className="booking-list-art"><EventArt category={booking.show.category} eventId={booking.show.eventId} title={booking.show.title} size="small" /></div><div>
                <p className="opening-category">{booking.show.eventTitle}</p>
                <h2 className="booking-movie-title">{booking.show.title}</h2>
                <p className="screen-name">{booking.show.venueName}, {booking.show.city} · {booking.seatLabels.length} {booking.seatLabels.length === 1 ? "ticket" : "tickets"}: {booking.seatLabels.join(", ")}</p>
                <p><time dateTime={booking.show.startsAt}>{formatShowTime(booking.show.startsAt)}</time> (IST)</p></div>
              </div>
              <div className="show-booking-link">
                <p className="ticket-price">{formatPrice(booking.priceInPaise)}<span>total</span></p>
                <Link href={`/bookings/${encodeURIComponent(booking.id)}`}>View booking</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
