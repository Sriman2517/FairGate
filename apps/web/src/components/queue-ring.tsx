import { formatClock, ringFraction } from "../lib/waiting-room-view";

const radius = 52;
const circumference = 2 * Math.PI * radius;

// A full ring when the wait starts that empties as the estimated wait runs down.
export function QueueRing({ seconds, totalSeconds }: { seconds: number | null; totalSeconds: number }) {
  const known = seconds !== null;
  const fraction = known ? ringFraction(seconds, totalSeconds) : 0;
  return <div className="queue-ring" role="timer" aria-live="off"
    aria-label={known ? `Estimated wait ${Math.ceil(seconds / 60)} minutes` : "Estimating your wait"}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle className="queue-ring-track" cx="60" cy="60" r={radius} />
      <circle className="queue-ring-fill" cx="60" cy="60" r={radius}
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - fraction)} />
    </svg>
    <div className="queue-ring-label">
      <strong>{known ? (seconds > 0 ? formatClock(seconds) : "Soon") : "…"}</strong>
      <span>{known && seconds <= 0 ? "any moment now" : "estimated wait"}</span>
    </div>
  </div>;
}
