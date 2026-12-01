import { test } from "node:test";
import assert from "node:assert/strict";

import { cleanPath, createClient, isCrawlerFile, worthReporting } from "../src/index.js";

const KEY = "rls_" + "a".repeat(43);

function fakeFetch() {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { status: 202 }; };
  fn.calls = calls;
  return fn;
}

test("paths lose their query string and fragment", () => {
  assert.equal(cleanPath("/flats?email=a@b.com#x"), "/flats");
  assert.equal(cleanPath("https://example.com/a/b?c=1"), "/a/b");
  assert.equal(cleanPath(""), "/");
});

test("pages and crawler files are worth reporting, assets and writes are not", () => {
  assert.ok(worthReporting({ method: "GET", path: "/flats" }));
  assert.ok(worthReporting({ method: "HEAD", path: "/robots.txt" }));
  for (const p of ["/llms.txt", "/llms-full.txt", "/sitemap.xml", "/sitemaps/sitemap-1.xml.gz"]) assert.ok(isCrawlerFile(p), p);
  assert.ok(!worthReporting({ method: "GET", path: "/app.js" }));
  assert.ok(!worthReporting({ method: "GET", path: "/_next/static/x" }));
  assert.ok(!worthReporting({ method: "POST", path: "/flats" }));
});

test("reports are batched, carry no query string, and the key goes in the Authorization header", async () => {
  const fetch = fakeFetch();
  const c = createClient({ key: KEY, endpoint: "https://ingest.test/x", fetch, flushIntervalMs: 0 });
  assert.equal(c.report({ method: "GET", host: "Example.com:443", path: "/a?b=c", status: 200, userAgent: "UA",
    referrer: "https://chatgpt.com/c/123?q=secret", ip: "203.0.113.4" }), true);
  assert.equal(c.report({ method: "GET", host: "example.com", path: "/x.css", status: 200 }), false);
  await c.flush();
  assert.equal(fetch.calls.length, 1);
  const { init, body } = fetch.calls[0];
  assert.equal(init.headers.authorization, `Bearer ${KEY}`);
  assert.equal(init.keepalive, true);
  assert.equal(body.v, 1);
  assert.deepEqual(Object.keys(body.events[0]).sort(), ["host", "id", "ip", "method", "path", "ref", "status", "ts", "ua"]);
  assert.equal(body.events[0].host, "example.com");
  assert.equal(body.events[0].path, "/a");
  assert.equal(body.events[0].ref, "chatgpt.com");
});

test("sendIp: false never sends the address", async () => {
  const fetch = fakeFetch();
  const c = createClient({ key: KEY, fetch, flushIntervalMs: 0, sendIp: false });
  c.report({ method: "GET", host: "example.com", path: "/", status: 200, ip: "203.0.113.4" });
  await c.flush();
  assert.equal(fetch.calls[0].body.events[0].ip, undefined);
});

test("a failing or hanging intake never throws into the app, and the queue is bounded", async () => {
  const errors = [];
  const c = createClient({ key: KEY, fetch: async () => { throw new Error("down"); }, flushIntervalMs: 0,
    onError: (e) => errors.push(e.message) });
  for (let i = 0; i < 1500; i++) c.report({ method: "GET", host: "example.com", path: `/p${i}`, status: 200 });
  await c.flush();
  assert.ok(errors.length >= 1);
  const hang = createClient({ key: KEY, timeoutMs: 20, flushIntervalMs: 0,
    fetch: (u, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))) });
  hang.report({ method: "GET", host: "example.com", path: "/", status: 200 });
  await hang.flush();       // resolves after the timeout aborts
  const capped = createClient({ key: KEY, fetch: async () => ({}), flushIntervalMs: 60_000 });
  for (let i = 0; i < 99; i++) capped.report({ method: "GET", host: "example.com", path: `/p${i}`, status: 200 });
  assert.ok(capped.queued <= 1000);
});

test("without a server key nothing is sent", async () => {
  const fetch = fakeFetch();
  const c = createClient({ key: "rlb_public", fetch, flushIntervalMs: 0 });
  assert.equal(c.enabled, false);
  assert.equal(c.report({ method: "GET", host: "example.com", path: "/", status: 200 }), false);
  await c.flush();
  assert.equal(fetch.calls.length, 0);
});
