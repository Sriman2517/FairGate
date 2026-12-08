import "server-only";
import { cookies } from "next/headers";
import { sessionCookie } from "./auth";
import { apiRequest } from "./api-request";
import type { EventCategory } from "./api";

export interface Seat {
  label: string;
  sectionCode: string;
  row: string;
  number: number;
  available: boolean;
}

// A stand or block of seats with one price.
export interface Section {
  code: string;
  name: string;
  tier: string;
  position: "north" | "south" | "east" | "west";
  priceInPaise: number;
  available: number;
  total: number;
}

export interface BookingShow {
  eventId: string;
  eventTitle: string;
  category: EventCategory;
  title: string;
  venueName: string;
  city: string;
  startsAt: string;
}

export interface ShowDetails extends BookingShow {
  id: string;
  competition: string;
  saleOpensAt: string;
  priceInPaise: number;
  currency: "INR";
}

export interface Booking {
  id: string;
  showId: string;
  seatLabel: string;
  seatLabels: string[];
  seats: { seatLabel: string; priceInPaise: number; sectionName: string; tier: string }[];
  priceInPaise: number;
  currency: "INR";
  createdAt: string;
  show: BookingShow;
}

export class AuthenticationRequired extends Error {}


export async function bookingRequest(path: string, options: RequestInit = {}): Promise<Response> {
  const token = (await cookies()).get(sessionCookie)?.value;
  if (!token) throw new AuthenticationRequired();

  const headers = new Headers(options.headers);
  // Forward only this session, never the browser's complete Cookie header.
  headers.set("Authorization", `Bearer ${token}`);
  const response = await apiRequest(path, {
    ...options,
    headers,
  });
  if (response.status === 401) throw new AuthenticationRequired();
  return response;
}

export interface ShowData { serverTime: string; ticketLimit: number; show: ShowDetails; sections: Section[]; seats: Seat[] }

export async function getShow(showId: string): Promise<ShowData | null> {
  const response = await apiRequest(`/shows/${encodeURIComponent(showId)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Could not load this show's seats.");
  return response.json();
}

export async function getBookings(): Promise<Booking[]> {
  const response = await bookingRequest("/bookings");
  if (!response.ok) throw new Error("Could not load your bookings.");
  const data: { bookings: Booking[] } = await response.json();
  return data.bookings;
}

export async function getBooking(bookingId: string): Promise<Booking | null> {
  const response = await bookingRequest(`/bookings/${encodeURIComponent(bookingId)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Could not load your booking.");
  const data: { booking: Booking } = await response.json();
  return data.booking;
}
