"use client";

import { useEffect, useRef, useState } from "react";
import type { WaitingRoomState } from "../lib/waiting-room-types";

// Opens one EventSource to /shows/:showId/live while `enabled`, and reports each state the
// server pushes. Returns true while the stream is connected: the page pauses polling then.
//
// EventSource reconnects by itself when a stream ends normally (the API ends each one after
// a few minutes) or drops. If the server refuses the connection (any non-200 answer), the
// browser gives up for good; we then rely on polling and try the stream again later.
export function useQueueStream(showId: string, enabled: boolean, handlers: {
  onState: (state: WaitingRoomState) => void; onClosed: () => void;
}) {
  const [connected, setConnected] = useState(false);
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") { setConnected(false); return; }
    let source: EventSource | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;

    function open() {
      source = new EventSource(`/shows/${encodeURIComponent(showId)}/live`);
      source.onopen = () => { failures = 0; setConnected(true); };
      source.addEventListener("state", (event) => {
        try { latest.current.onState(JSON.parse((event as MessageEvent<string>).data)); } catch { /* ignore a malformed event */ }
      });
      source.addEventListener("closed", () => { latest.current.onClosed(); source?.close(); setConnected(false); });
      source.onerror = () => {
        setConnected(false);
        if (source?.readyState !== EventSource.CLOSED || stopped) return;
        // Refused for good. Polling takes over; try the stream again after 10, 20, 40, then 60 s.
        failures += 1;
        retryTimer = setTimeout(open, Math.min(60_000, 10_000 * 2 ** (failures - 1)));
      };
    }
    open();
    return () => { stopped = true; clearTimeout(retryTimer); source?.close(); setConnected(false); };
  }, [enabled, showId]);

  return connected;
}
