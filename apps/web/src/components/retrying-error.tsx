"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { PageSkeleton } from "./page-skeleton";

// The free API host sleeps when idle and needs up to a minute to wake.
// Retry quietly with growing gaps (about 60 seconds in total) before showing an error.
const retryDelaysMs = [1500, 3000, 5000, 8000, 12000, 15000, 15000];
const freshForMs = 120_000;
// Survives the error boundary remounting between attempts.
const attempts = new Map<string, { count: number; startedAt: number }>();

export function RetryingError({ retry, title, message }: { retry: () => void; title: string; message: string }) {
  const path = usePathname();
  const [count, setCount] = useState(() => {
    const previous = attempts.get(path);
    return previous && Date.now() - previous.startedAt < freshForMs ? previous.count : 0;
  });
  const retrying = count < retryDelaysMs.length;

  useEffect(() => {
    if (!retrying) return;
    const timer = setTimeout(() => {
      const startedAt = count === 0 ? Date.now() : attempts.get(path)?.startedAt ?? Date.now();
      attempts.set(path, { count: count + 1, startedAt });
      setCount(count + 1);
      retry();
    }, retryDelaysMs[count]);
    return () => clearTimeout(timer);
  }, [count, path, retry, retrying]);

  if (retrying) {
    return <PageSkeleton label="Still loading…"
      note={count > 0 ? "Waking up the ticket office. After a quiet spell this can take up to a minute." : undefined} />;
  }
  return (
    <section className="notice page-notice" role="alert">
      <p className="eyebrow">PLEASE TRY AGAIN</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <button className="button" onClick={() => { attempts.delete(path); setCount(0); retry(); }}>Try again</button>
    </section>
  );
}
