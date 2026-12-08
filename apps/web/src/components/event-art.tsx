import Image from "next/image";
import type { EventCategory } from "../lib/api";
import { eventPhoto } from "../lib/event-images";

const labels: Record<EventCategory, string> = {
  CRICKET: "Cricket", FOOTBALL: "Football", CONCERT: "Concert", COMEDY: "Comedy", FILM: "Film",
};

const sizes = {
  card: "(max-width: 600px) 100vw, (max-width: 1100px) 50vw, 380px",
  hero: "(max-width: 850px) 100vw, 400px",
  small: "120px",
};

// A licensed photo for the event (see lib/event-images.ts), with a category tag on top.
export function EventArt({ category, title, label, size = "card", eventId, preload = false }: {
  category: EventCategory; title: string; label?: string; size?: "card" | "hero" | "small"; eventId?: string; preload?: boolean;
}) {
  const photo = eventPhoto(eventId, category);
  return <div className={`event-art event-art-${category.toLowerCase()} event-art-${size}`}>
    <Image src={photo.id} alt={`${title}: ${photo.alt.toLowerCase()}`} fill sizes={sizes[size]} preload={preload}
      style={{ objectFit: "cover", objectPosition: photo.position ?? "50% 50%" }} />
    {size !== "small" && <span className="event-art-category" aria-hidden="true">{labels[category]}</span>}
    {label && size !== "small" && <span className="event-art-label" aria-hidden="true">{label}</span>}
  </div>;
}

// A full-width photo behind a page's headline.
export function PhotoBanner({ photoId, position, children, className = "", preload = true }: {
  photoId: string; position?: string; children: React.ReactNode; className?: string; preload?: boolean;
}) {
  return <section className={`photo-banner ${className}`}>
    <Image src={photoId} alt="" fill sizes="100vw" preload={preload} quality={75}
      style={{ objectFit: "cover", objectPosition: position ?? "50% 50%" }} />
    <div className="photo-banner-shade" aria-hidden="true" />
    <div className="container photo-banner-content">{children}</div>
  </section>;
}

export function categoryLabel(category: EventCategory) {
  return labels[category];
}
