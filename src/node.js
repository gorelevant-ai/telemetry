// Node.js / Express (and any (req, res, next) server): `app.use(relevantMiddleware({ key }))`. The report is queued
// when the response finishes, so it carries the real status, and next() is called at once: the host app is never
// delayed, and a failure here never reaches it.
import { createClient } from "./core.js";

// Which address and host to report. By default the TCP peer (`req.socket.remoteAddress`) and the Host header: a
// visitor can write any X-Forwarded-For / X-Forwarded-Host, so trusting them by default would let anyone forge a
// "verified" GPTBot visit from an OpenAI address, or pick the host a visit is filed under. Behind a load balancer or
// CDN set `trustProxy` to the number of proxies in front of this server: the address is then the entry that many
// places from the RIGHT of X-Forwarded-For (the part your own proxies wrote), and X-Forwarded-Host is used.
export function clientAddress(req, trustProxy = 0) {
  const socketIp = req.socket && req.socket.remoteAddress;
  const hops = Number(trustProxy) || 0;
  if (hops <= 0) return socketIp;
  const xff = String((req.headers || {})["x-forwarded-for"] || "").split(",").map((p) => p.trim()).filter(Boolean);
  return xff.length >= hops ? xff[xff.length - hops] : socketIp;
}

export function requestFacts(req, res, trustProxy = 0) {
  const h = req.headers || {};
  const fwdHost = Number(trustProxy) > 0 && typeof h["x-forwarded-host"] === "string"
    ? h["x-forwarded-host"].split(",").pop().trim() : undefined;
  return {
    method: req.method,
    host: fwdHost || h.host,
    path: req.originalUrl || req.url,
    status: res.statusCode,
    userAgent: h["user-agent"],
    referrer: h.referer || h.referrer,
    ip: clientAddress(req, trustProxy),
  };
}

export function relevantMiddleware(options = {}) {
  const client = options.client || createClient(options);
  const middleware = function relevantTelemetry(req, res, next) {
    try {
      if (client.enabled && res && typeof res.once === "function") {
        res.once("finish", () => { client.report(requestFacts(req, res, options.trustProxy)); });
      }
    } catch {
      /* never break the app */
    }
    if (typeof next === "function") next();
  };
  middleware.client = client;
  return middleware;
}

export { createClient };
