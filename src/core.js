// The shared client: queues request reports and sends them in batches to Relevant's server intake, in the
// background. It never throws into the host app, never delays a response, keeps at most MAX_QUEUE reports in memory
// (older ones are dropped first) and never sends a query string or a fragment.
//
// Which requests are worth sending (`worthReporting`): GET and HEAD for pages (not static assets), plus the files
// crawlers read (robots.txt, llms.txt, llms-full.txt, sitemaps). Deciding WHO made the request (an AI crawler, a
// person, an AI referral) happens on Relevant's side with its maintained bot registry and referrer rules, so this
// package carries no copy of those lists and never goes out of date.

export const DEFAULT_ENDPOINT = "https://api.gorelevant.ai/api/v1/t/v1/server";
export const MAX_BATCH = 100;
export const MAX_QUEUE = 1000;
const ASSET = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|json|xml|txt|mp4|webm|mp3|gz)$/i;
const CRAWLER_FILE = /^\/(?:robots\.txt|llms\.txt|llms-full\.txt|(?:[^/]*\/)*sitemap[^/]*\.xml(?:\.gz)?)$/i;
const SKIP_PREFIX = ["/_next/", "/_vercel/", "/__nextjs", "/favicon"];

export function cleanPath(raw) {
  const s = String(raw || "/");
  let path = s;
  try {
    if (/^https?:\/\//i.test(s)) path = new URL(s).pathname;
  } catch {
    path = "/";
  }
  path = path.split("?")[0].split("#")[0] || "/";
  return (path.startsWith("/") ? path : `/${path}`).slice(0, 1024);
}

export function cleanHost(raw) {
  const h = String(raw || "").trim().toLowerCase().replace(/\.$/, "");
  return h.startsWith("[") ? "" : h.split(":")[0];
}

/** The referrer's host only: its path and query (search terms, ids) never leave the server. */
export function refHost(raw) {
  if (!raw) return undefined;
  try {
    return new URL(String(raw)).hostname || undefined;
  } catch {
    return undefined;
  }
}

export function isCrawlerFile(path) {
  return CRAWLER_FILE.test(path);
}

export function worthReporting({ method, path }) {
  const m = String(method || "GET").toUpperCase();
  if (m !== "GET" && m !== "HEAD") return false;
  if (isCrawlerFile(path)) return true;
  if (SKIP_PREFIX.some((p) => path.startsWith(p))) return false;
  return !ASSET.test(path);
}

function eventId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID().replace(/-/g, "");
  let s = "";
  for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

/**
 * createClient({ key, endpoint?, flushIntervalMs?, timeoutMs?, sendIp?, fetch?, onError? })
 * - key: a server key from Relevant (Integrations > Relevant script > Server keys), starting rls_.
 * - sendIp (default true): the visitor's address is sent so Relevant can check that a crawler claiming to be,
 *   say, GPTBot really comes from OpenAI's published ranges. Relevant uses it for that check only and never
 *   stores it. Set false to never send it (crawlers are then recorded as "claimed").
 */
export function createClient(options = {}) {
  const key = options.key || (typeof process !== "undefined" ? process.env.RELEVANT_TELEMETRY_KEY : undefined);
  const endpoint = options.endpoint || DEFAULT_ENDPOINT;
  const flushIntervalMs = options.flushIntervalMs ?? 2000;
  const timeoutMs = options.timeoutMs ?? 2000;
  const sendIp = options.sendIp !== false;
  const doFetch = options.fetch || globalThis.fetch;
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const queue = [];
  let timer = null;
  let inflight = Promise.resolve();
  const enabled = Boolean(key && /^rls_/.test(key) && typeof doFetch === "function");

  function schedule() {
    if (timer || !flushIntervalMs) return;
    timer = setTimeout(() => { timer = null; flush(); }, flushIntervalMs);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  async function post(events) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      await doFetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ v: 1, events }),
        keepalive: true,
        signal: ctrl ? ctrl.signal : undefined,
      });
    } catch (err) {
      onError(err);
    } finally {
      if (t) clearTimeout(t);
    }
  }

  function flush() {
    if (!enabled) return Promise.resolve();
    if (timer) { clearTimeout(timer); timer = null; }
    const sends = [];
    while (queue.length) sends.push(post(queue.splice(0, MAX_BATCH)));
    inflight = Promise.all([inflight, ...sends]).then(() => undefined, () => undefined);
    return inflight;
  }

  /** Queue one finished request. Returns true when it was queued. Never throws. */
  function report(req) {
    try {
      if (!enabled || !req) return false;
      const path = cleanPath(req.path);
      if (!worthReporting({ method: req.method, path })) return false;
      const status = Number(req.status);
      const host = cleanHost(req.host);
      if (!host || !(status >= 100 && status <= 599)) return false;
      const ev = { id: eventId(), ts: Date.now(), host, path, method: String(req.method || "GET").toUpperCase(),
        status, ua: String(req.userAgent || "").slice(0, 400) };
      const ref = refHost(req.referrer);
      if (ref) ev.ref = ref;
      if (sendIp && req.ip) ev.ip = String(req.ip);
      queue.push(ev);
      if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
      if (queue.length >= MAX_BATCH) flush();
      else schedule();
      return true;
    } catch (err) {
      onError(err);
      return false;
    }
  }

  return { report, flush, enabled, get queued() { return queue.length; } };
}
