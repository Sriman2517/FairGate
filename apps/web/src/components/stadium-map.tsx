"use client";

import { useState } from "react";
import type { EventCategory } from "../lib/api";
import type { Seat, Section } from "../lib/bookings";
import { formatPrice } from "../lib/format";

const positions = ["north", "west", "east", "south"] as const;
const centreLabel: Record<EventCategory, string> = {
  CRICKET: "Pitch", FOOTBALL: "Field", CONCERT: "Stage", COMEDY: "Stage", FILM: "Screen",
};

// Step 1: pick a stand on the venue map. Step 2: pick seats in that stand.
// With `onToggle` left out, the map is a read-only preview of availability.
export function StadiumMap({ category, sections, seats, selected = [], onToggle, canAddMore = false, disabled = false }: {
  category: EventCategory; sections: Section[]; seats: Seat[]; selected?: string[];
  onToggle?: (label: string) => void; canAddMore?: boolean; disabled?: boolean;
}) {
  const firstOpen = sections.find((section) => section.available > 0) ?? sections[0];
  const [active, setActive] = useState(firstOpen?.code ?? "");
  const section = sections.find((item) => item.code === active) ?? firstOpen;
  const stage = category === "CONCERT" || category === "COMEDY" || category === "FILM";
  const rows = new Map<string, Seat[]>();
  for (const seat of seats) if (seat.sectionCode === section?.code) rows.set(seat.row, [...(rows.get(seat.row) ?? []), seat]);
  const picked = (code: string) => selected.filter((label) => label.startsWith(`${code}-`)).length;

  function stand(item: Section) {
    const count = picked(item.code);
    return <button key={item.code} type="button" className={`stand stand-${item.tier.toLowerCase()}`}
      aria-pressed={item.code === section?.code} onClick={() => setActive(item.code)}>
      <span className="stand-name">{item.name}</span>
      <span className="stand-meta">{item.tier} · {formatPrice(item.priceInPaise)}</span>
      <span className="stand-left">{item.available === 0 ? "Sold out" : `${item.available} left`}{count > 0 && ` · ${count} picked`}</span>
    </button>;
  }

  return <div className="stadium">
    <div className={`venue-map ${stage ? "venue-map-stage" : "venue-map-stadium"}`} role="group" aria-label="Choose a stand">
      {stage ? <>
        <div className="venue-centre venue-centre-stage">{centreLabel[category]}</div>
        <div className="venue-side venue-south">{sections.map(stand)}</div>
      </> : <>
        {positions.map((position) => <div key={position} className={`venue-side venue-${position}`}>
          {sections.filter((item) => item.position === position).map(stand)}
        </div>)}
        <div className={`venue-centre venue-centre-${category.toLowerCase()}`}><span>{centreLabel[category]}</span></div>
      </>}
    </div>

    {section && <fieldset className="seat-fieldset" disabled={disabled}>
      <legend>{section.name} <span>· {section.tier} · {formatPrice(section.priceInPaise)} each</span></legend>
      <p className="seat-direction" aria-hidden="true">{stage ? "▲ Stage this way" : "▲ Facing the " + centreLabel[category].toLowerCase()}</p>
      <div className="seat-map-scroll" role="region" aria-label={`${section.name} seats. Scroll horizontally if needed.`} tabIndex={0}>
        <div className="seat-rows">{[...rows].map(([row, rowSeats]) => <div className="seat-row" key={row}>
          <span className="row-label" aria-hidden="true">{row}</span>
          {rowSeats.map((seat) => {
            const isSelected = selected.includes(seat.label);
            const name = `${section.name}, row ${seat.row}, seat ${seat.number}, ${seat.available ? "available" : "booked"}`;
            return onToggle
              ? <label className="seat-choice" key={seat.label}>
                <input type="checkbox" checked={isSelected} disabled={!seat.available || (!isSelected && !canAddMore)}
                  onChange={() => onToggle(seat.label)} aria-label={name} />
                <span className={seat.available ? "seat" : "seat seat-booked"}>{seat.number}</span>
              </label>
              : <span key={seat.label} className={seat.available ? "seat" : "seat seat-booked"} aria-label={name}>{seat.number}</span>;
          })}
        </div>)}</div>
      </div>
    </fieldset>}
    <p className="seat-legend"><span><i className="legend-swatch" /> Available</span>{onToggle && <span><i className="legend-swatch legend-selected" /> Selected</span>}<span><i className="legend-swatch legend-booked" /> Booked</span></p>
  </div>;
}
