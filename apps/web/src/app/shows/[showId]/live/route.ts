import { cookies } from "next/headers";
import { sessionCookie } from "../../../../lib/auth";
import { readApiOrigin } from "../../../../lib/api-origin";

// The browser's live waiting-room connection (EventSource) lands here, on the website's own
// origin, so it carries the session cookie. This handler adds the session as a Bearer token,
// opens the API's event stream, and passes the bytes straight through. The token never
// reaches the browser, and the API needs no CORS setup.
//
// Vercel ends a function after 5 minutes on the Hobby plan. The API closes each stream after
// 4 minutes and the browser reconnects, so a connection is never cut mid-event.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

function failed(status: number) {
  // EventSource gives up on any non-200 answer; the page then falls back to polling,
  // which shows the customer the real reason (signed out, show started, outage...).
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  if (!/^[A-Za-z0-9-]{1,120}$/.test(showId)) return failed(404);
  const token = (await cookies()).get(sessionCookie)?.value;
  if (!token) return failed(401);

  const origin = readApiOrigin();
  // Give up if the API does not answer within 5 seconds, but never time out the stream itself.
  const connect = new AbortController();
  const timer = setTimeout(() => connect.abort(), 5000);
  let upstream: Response;
  try {
    upstream = await fetch(new URL(`/waiting-room/${encodeURIComponent(showId)}/events`, origin), {
      headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
      cache: "no-store", redirect: "error",
      // When the customer closes the page, request.signal aborts and the API stream closes too.
      signal: AbortSignal.any([request.signal, connect.signal]),
    });
  } catch {
    return failed(502);
  } finally {
    clearTimeout(timer);
  }
  if (!upstream.ok || !upstream.body || !upstream.headers.get("content-type")?.startsWith("text/event-stream")) {
    await upstream.body?.cancel().catch(() => undefined);
    return failed(upstream.status === 401 ? 401 : upstream.ok ? 502 : upstream.status);
  }
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
