"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { formatCountdown } from "../lib/format";

// Seconds left until the sale opens, measured from the SERVER's clock plus time
// elapsed on this page. A customer's wrong device clock cannot open the sale early.
function secondsLeft(opensAt: string, serverTime: string, elapsedMs: number) {
  return Math.max(0, Math.ceil((Date.parse(opensAt) - Date.parse(serverTime) - elapsedMs) / 1000));
}

export function SaleCountdown({ opensAt, serverTime, children, refreshWhenOpen = false, size = "compact" }: {
  opensAt: string; serverTime: string; children?: ReactNode; refreshWhenOpen?: boolean; size?: "compact" | "large";
}) {
  const router = useRouter();
  const [seconds, setSeconds] = useState(() => secondsLeft(opensAt, serverTime, 0));
  useEffect(() => {
    const mounted = performance.now();
    const update = () => setSeconds(secondsLeft(opensAt, serverTime, performance.now() - mounted));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [opensAt, serverTime]);
  useEffect(() => {
    // Reload the page's data so the server confirms the sale is open before showing the queue.
    if (seconds === 0 && refreshWhenOpen) router.refresh();
  }, [seconds, refreshWhenOpen, router]);

  if (seconds === 0) return <>{children}</>;
  return <div className={`sale-countdown sale-countdown-${size}`}>
    <span className="sale-countdown-label">Sale opens in</span>
    <strong role="timer" aria-live="off">{formatCountdown(seconds)}</strong>
  </div>;
}
