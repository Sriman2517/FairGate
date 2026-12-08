const showDateTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});
const shortDate = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const shortTime = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: "Asia/Kolkata" });

const ticketPrice = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

export function formatShowTime(value: string): string {
  return showDateTime.format(new Date(value));
}

// "Tue, 8 Dec" and "7:30 pm", in India time.
export function formatShortDate(value: string): string {
  return shortDate.format(new Date(value));
}
export function formatTime(value: string): string {
  return shortTime.format(new Date(value));
}

export function formatPrice(priceInPaise: number): string {
  return ticketPrice.format(priceInPaise / 100);
}

// "2d 04h 13m" when more than a day is left, otherwise "04:13:09".
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const pad = (value: number) => String(value).padStart(2, "0");
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(minutes)}m`;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds % 60)}`;
}

// Short team codes for match art: "Mumbai Indians" -> "MI", "Brazil" -> "BRA".
export function teamCode(name: string): string {
  const words = name.trim().split(/\s+/);
  return words.length === 1 ? words[0]!.slice(0, 3).toUpperCase() : words.map((word) => word[0]).join("").slice(0, 4).toUpperCase();
}

// Pieces for a calendar-style date tile: { weekday: "Tue", day: "8", month: "Dec" }.
export function dateParts(value: string) {
  const parts = shortDate.formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return { weekday: part("weekday"), day: part("day"), month: part("month") };
}
