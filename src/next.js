// Next.js (middleware.ts): `export default withRelevant({ key: process.env.RELEVANT_TELEMETRY_KEY })`, or wrap your
// own middleware: `withRelevant(options, myMiddleware)`. The report is sent after the response through
// `event.waitUntil`, so the page is never delayed.
//
// Next.js middleware runs before the page renders, so it cannot see the final status: a request is reported with
// the status your middleware returned (a redirect, a 401) and as 200 otherwise. Pages that end in a 404 or 500 are
// therefore reported as 200 here; for exact statuses use the Node middleware on a custom server.
import { createClient } from "./core.js";

// The address: `request.ip` when the platform sets it (Vercel), else nothing, unless `trustProxy` (the number of
// proxies in front) says which X-Forwarded-For entry, counted from the right, your own proxies wrote. The host is the
// Host header unless trustProxy is set. See src/node.js for why forwarded headers are not trusted by default.
export function nextFacts(request, status, trustProxy = 0) {
  const h = request.headers;
  const get = (k) => (h && typeof h.get === "function" ? h.get(k) : undefined) || undefined;
  const url = request.nextUrl || new URL(request.url);
  const hops = Number(trustProxy) || 0;
  const xff = (get("x-forwarded-for") || "").split(",").map((p) => p.trim()).filter(Boolean);
  return {
    method: request.method,
    host: (hops > 0 && get("x-forwarded-host") ? get("x-forwarded-host").split(",").pop().trim() : get("host")) || url.host,
    path: url.pathname,
    status,
    userAgent: get("user-agent"),
    referrer: get("referer"),
    ip: request.ip || (hops > 0 && xff.length >= hops ? xff[xff.length - hops] : undefined),
  };
}

export function withRelevant(options = {}, middleware) {
  const client = options.client || createClient({ ...options, flushIntervalMs: 0 });
  return async function relevantNextMiddleware(request, event) {
    let response;
    if (typeof middleware === "function") response = await middleware(request, event);
    try {
      const status = response && typeof response.status === "number" ? response.status : 200;
      if (client.report(nextFacts(request, status, options.trustProxy))) {
        const sending = client.flush();
        if (event && typeof event.waitUntil === "function") event.waitUntil(sending);
      }
    } catch {
      /* never break the app */
    }
    return response;
  };
}

export { createClient };
