import "server-only";
import { apiRequest } from "./api-request";

// These describe the API's JSON contract, not runtime validation.
export type EventCategory = "CRICKET" | "FOOTBALL" | "CONCERT" | "COMEDY" | "FILM";

export interface ShowSummary {
  id: string;
  title: string;
  venueName: string;
  city: string;
  startsAt: string;
  saleOpensAt: string;
  priceInPaise: number;
}

export interface EventItem {
  id: string;
  title: string;
  category: EventCategory;
  competition: string;
  description: string;
  durationMinutes: number;
  featured?: boolean;
}

export interface EventListing extends EventItem {
  upcomingShows: number;
  fromPriceInPaise: number | null;
  nextOnSale: ShowSummary | null;
  nextSale: ShowSummary | null;
}

export interface Show extends ShowSummary {
  eventId: string;
  currency: "INR";
  seatsLeft: number;
}

const request = apiRequest;

export async function getEvents(): Promise<{ serverTime: string; events: EventListing[] }> {
  const response = await request("/events");
  if (!response.ok) throw new Error(`Could not load events: HTTP ${response.status}`);
  return response.json();
}

export async function getEvent(eventId: string): Promise<EventItem | null> {
  const response = await request(`/events/${encodeURIComponent(eventId)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not load event: HTTP ${response.status}`);
  const data: { event: EventItem } = await response.json();
  return data.event;
}

export async function getShows(eventId: string): Promise<{ serverTime: string; shows: Show[] }> {
  const response = await request(`/events/${encodeURIComponent(eventId)}/shows`);
  if (!response.ok) throw new Error(`Could not load shows: HTTP ${response.status}`);
  return response.json();
}
