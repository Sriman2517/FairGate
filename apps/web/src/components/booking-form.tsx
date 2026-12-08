"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { bookSeat } from "../app/actions/bookings";
import type { EventCategory } from "../lib/api";
import type { Seat, Section } from "../lib/bookings";
import { formatPrice } from "../lib/format";
import { StadiumMap } from "./stadium-map";
import { useRetryDelay } from "./use-retry-delay";

export function BookingForm({ showId, category, sections, seats, maxSeats, turnId, initialRequestId, enabled = true }: {
  showId: string; category: EventCategory; sections: Section[]; seats: Seat[]; maxSeats: number; turnId: string | null;
  initialRequestId: string; enabled?: boolean;
}) {
  const [selection, setSelection] = useState<{ labels: string[]; requestId: string; turnId: string | null }>({ labels: [], requestId: initialRequestId, turnId });
  const [state, action, pending] = useActionState(bookSeat, { error: "" });
  const retryDelay = useRetryDelay(state);
  const sameRequest = !state.requestId || state.requestId === selection.requestId;
  const uncertain = sameRequest && state.uncertain;
  const selectedAvailable = selection.labels.length > 0 && selection.labels.every((label) => seats.some((seat) => seat.label === label && seat.available));
  const selectionCurrent = selection.turnId === turnId;
  function toggle(label: string) {
    setSelection((previous) => ({
      labels: (previous.labels.includes(label) ? previous.labels.filter((seat) => seat !== label) : [...previous.labels, label]).sort(),
      requestId: crypto.randomUUID(), turnId,
    }));
  }
  // The price of each seat comes from its stand. The server recalculates it when booking.
  const priceOf = (label: string) => sections.find((section) => label.startsWith(`${section.code}-`));
  const total = selection.labels.reduce((sum, label) => sum + (priceOf(label)?.priceInPaise ?? 0), 0);
  return <form className="booking-form" action={action} hidden={!enabled && !uncertain}>
    <input type="hidden" name="showId" value={showId} />
    <input type="hidden" name="requestId" value={selection.requestId} />
    <input type="hidden" name="turnId" value={selection.turnId ?? ""} />
    {selection.labels.map((label) => <input key={label} type="hidden" name="seatLabels" value={label} />)}
    <p className="picker-hint">Pick a stand on the map, then choose up to {maxSeats} {maxSeats === 1 ? "seat" : "seats"}. You can mix stands.</p>
    <StadiumMap category={category} sections={sections} seats={seats} selected={selection.labels} onToggle={toggle}
      canAddMore={selection.labels.length < maxSeats} disabled={!enabled || pending || uncertain || state.showStarted} />
    <div className="booking-summary" aria-live="polite">
      <div><span className="summary-label">YOUR TICKETS ({selection.labels.length}/{maxSeats})</span>
        {selection.labels.length ? <ul className="summary-seats">{selection.labels.map((label) => {
          const section = priceOf(label);
          return <li key={label}><span>{section?.name} · {label.slice(label.indexOf("-") + 1)}</span><span>{formatPrice(section?.priceInPaise ?? 0)}</span></li>;
        })}</ul> : <p>Pick your seats</p>}
      </div>
      <div><span className="summary-label">TOTAL</span><p>{formatPrice(total)}</p></div>
    </div>
    {!selectionCurrent && selection.labels.length > 0 && !uncertain && <p role="status">A new checkout turn has opened. Change your selection to confirm it for this turn.</p>}
    {sameRequest && state.error && <p className="form-error" role="alert">{state.error}</p>}
    {retryDelay > 0 && <p className="field-help">Retry in {retryDelay} seconds.</p>}
    <button className="button" disabled={pending || retryDelay > 0 || state.showStarted || (!uncertain && (!enabled || !selectionCurrent || !selectedAvailable))}>
      {pending ? "Confirming…" : uncertain ? "Retry same selection" : `Confirm demo booking · ${formatPrice(total)}`}
    </button>
    <p className="field-help">No payment required. Seats are yours only once confirmed, and all of them are booked together or none are.</p>
    <Link href="/bookings">View My bookings</Link>
  </form>;
}
