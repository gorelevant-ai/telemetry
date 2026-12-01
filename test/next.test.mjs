import { test } from "node:test";
import assert from "node:assert/strict";

import { withRelevant } from "../src/next.js";

const KEY = "rls_" + "c".repeat(43);

function req(path, headers) {
  const url = new URL(`https://example.com${path}`);
  return { method: "GET", url: url.href, nextUrl: url, headers: new Headers(headers) };
}

test("Next.js middleware reports through waitUntil and passes the wrapped response through", async () => {
  const calls = [];
  const fetch = async (u, init) => { calls.push(JSON.parse(init.body)); return {}; };
  const waits = [];
  const inner = async () => ({ status: 307 });
  const mw = withRelevant({ key: KEY, fetch }, inner);
  const res = await mw(req("/old?x=1", { "user-agent": "ClaudeBot/1.0", host: "example.com" }), { waitUntil: (p) => waits.push(p) });
  assert.equal(res.status, 307);
  await Promise.all(waits);
  assert.equal(calls[0].events[0].status, 307);
  assert.equal(calls[0].events[0].path, "/old");
  const plain = withRelevant({ key: KEY, fetch });
  assert.equal(await plain(req("/a", { "user-agent": "Mozilla/5.0", host: "example.com" }), { waitUntil: (p) => waits.push(p) }), undefined);
  await Promise.all(waits);
  assert.equal(calls[1].events[0].status, 200);
});

test("assets are not reported and nothing throws without an event", async () => {
  const calls = [];
  const mw = withRelevant({ key: KEY, fetch: async (u, init) => { calls.push(init); return {}; } });
  await mw(req("/_next/static/chunk.js", { host: "example.com" }));
  assert.equal(calls.length, 0);
});

import { nextFacts } from "../src/next.js";

test("Next.js: X-Forwarded-For and X-Forwarded-Host only with trustProxy", () => {
  const r = req("/", { host: "example.com", "x-forwarded-for": "20.171.207.1, 203.0.113.5", "x-forwarded-host": "evil.test" });
  assert.equal(nextFacts(r, 200).ip, undefined);
  assert.equal(nextFacts(r, 200).host, "example.com");
  assert.equal(nextFacts(r, 200, 1).ip, "203.0.113.5");
  assert.equal(nextFacts({ ...r, ip: "198.51.100.2" }, 200).ip, "198.51.100.2");
});
