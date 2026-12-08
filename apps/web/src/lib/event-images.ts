import type { EventCategory } from "./api";

// Photos from Unsplash (https://unsplash.com/license): free for commercial use, no permission needed.
// They are served from Unsplash's image CDN, which resizes and compresses them for each screen.
// None of them show an official logo, trophy design, or team crest.
export type Photo = { id: string; alt: string; position?: string };

const photo = (id: string, alt: string, position?: string): Photo => ({ id, alt, position });

export const photos = {
  // unsplash.com/photos/cricket-stadium-under-red-evening-sky-K3cI9zl79Bg
  cricketStadium: photo("photo-1675693303492-9a5bc898bf94", "A cricket stadium under a red evening sky", "50% 60%"),
  // unsplash.com/photos/cricket-batsman-hitting-ball-on-field-dE3exzmYlKc
  cricketAction: photo("photo-1593341646782-e0b495cff86d", "A batsman playing a shot", "50% 40%"),
  // unsplash.com/photos/soccer-game-played-in-a-packed-stadium-at-night-gq7DkfsEHVU
  footballStadium: photo("photo-1767916732786-a83902ffc25c", "A packed football stadium at night"),
  // unsplash.com/photos/man-playing-soccer-game-on-field-AWdCgDDedH0
  footballAction: photo("photo-1574629810360-7efbbe195018", "A footballer striking the ball", "50% 35%"),
  // unsplash.com/photos/stage-light-front-of-audience-NYrVisodQ2M
  concert: photo("photo-1470229722913-7c0e2dbbafd3", "Stage lights over a concert crowd"),
  // unsplash.com/photos/group-of-people-in-front-of-stage-ZhQCZjr9fHo
  festival: photo("photo-1514525253161-7a46d19cd819", "A festival crowd under lasers"),
  // unsplash.com/photos/black-microphone-on-red-curtain-DG8kp9B-eRA
  comedy: photo("photo-1580188928585-0ef5c1a5c4dd", "A microphone in front of a red curtain"),
  // unsplash.com/photos/yellow-and-white-trophy-_XTY6lD8jgM
  trophy: photo("photo-1578269174936-2709b6aeb913", "A gold trophy"),
  // unsplash.com/photos/crowd-of-people-sitting-on-stadium-seats-bY4cqxp7vos
  crowd: photo("photo-1540747913346-19e32dc3e97e", "Fans filling a stadium"),
} satisfies Record<string, Photo>;

const byEvent: Record<string, { card: Photo; banner: Photo }> = {
  ipl: { card: photos.cricketAction, banner: photos.cricketStadium },
  fifa: { card: photos.footballAction, banner: photos.footballStadium },
  "echoes-tour": { card: photos.concert, banner: photos.concert },
  bassline: { card: photos.festival, banner: photos.festival },
  "laugh-riot": { card: photos.comedy, banner: photos.comedy },
};

const byCategory: Record<EventCategory, { card: Photo; banner: Photo }> = {
  CRICKET: byEvent.ipl!, FOOTBALL: byEvent.fifa!, CONCERT: byEvent["echoes-tour"]!, COMEDY: byEvent["laugh-riot"]!,
  FILM: { card: photos.crowd, banner: photos.crowd },
};

export function eventPhoto(eventId: string | undefined, category: EventCategory, kind: "card" | "banner" = "card"): Photo {
  return (eventId && byEvent[eventId]?.[kind]) || byCategory[category][kind];
}

