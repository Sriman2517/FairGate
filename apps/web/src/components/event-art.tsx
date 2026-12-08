import type { EventCategory } from "../lib/api";
import { teamCode } from "../lib/format";

const labels: Record<EventCategory, string> = {
  CRICKET: "Cricket", FOOTBALL: "Football", CONCERT: "Concert", COMEDY: "Comedy", FILM: "Film",
};

// Drawn artwork instead of photos: a colour per category, team badges for matches,
// and stage lights for concerts and comedy. No logos or real photos are used.
export function EventArt({ category, title, label, size = "card" }: {
  category: EventCategory; title: string; label?: string; size?: "card" | "hero" | "small";
}) {
  const teams = title.includes(" vs ") ? title.split(" vs ").slice(0, 2) : null;
  return <div className={`event-art event-art-${category.toLowerCase()} event-art-${size}`} role="img"
    aria-label={teams ? `${teams[0]} versus ${teams[1]}` : `${title}, ${labels[category]}`}>
    <span className="event-art-category" aria-hidden="true">{labels[category]}</span>
    {teams ? <div className="event-art-teams" aria-hidden="true">
      <span className="team-badge">{teamCode(teams[0]!)}</span><span className="versus">VS</span><span className="team-badge team-badge-away">{teamCode(teams[1]!)}</span>
    </div> : <div className="event-art-stage" aria-hidden="true"><span /><span /><span /></div>}
    {label && <span className="event-art-label" aria-hidden="true">{label}</span>}
  </div>;
}

export function categoryLabel(category: EventCategory) {
  return labels[category];
}
