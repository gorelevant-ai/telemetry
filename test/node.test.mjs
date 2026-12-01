// A sample app: a plain node:http server with the Express-style middleware, a fake Relevant intake, one GPTBot
// request and one human page view (the J3 done-when).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { relevantMiddleware } from "../src/node.js";

const KEY = "rls_" + "b".repeat(43);
const GPTBOT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)";

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test("a sample app reports a GPTBot request and a human page view, without slowing either", async () => {
  const received = [];
  const intake = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { received.push({ auth: req.headers.authorization, body: JSON.parse(body) }); res.writeHead(202).end(); });
  });
  const endpoint = `http://127.0.0.1:${intake.address().port}/api/v1/t/v1/server`;
  const mw = relevantMiddleware({ key: KEY, endpoint, flushIntervalMs: 0 });
  const app = await listen((req, res) => {
    mw(req, res, () => {
      if (req.url.startsWith("/robots.txt")) { res.writeHead(200, { "content-type": "text/plain" }).end("User-agent: *"); return; }
      res.writeHead(200, { "content-type": "text/html" }).end("<h1>Flats</h1>");
    });
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const bot = await fetch(`${base}/robots.txt`, { headers: { "user-agent": GPTBOT } });
  assert.equal(bot.status, 200);
  const human = await fetch(`${base}/flats?utm_source=chatgpt.com&email=a@b.com`, {
    headers: { "user-agent": "Mozilla/5.0 Chrome/131", referer: "https://chatgpt.com/" } });
  assert.equal(await human.text(), "<h1>Flats</h1>");
  await new Promise((r) => setTimeout(r, 20));
  await mw.client.flush();
  const events = received.flatMap((r) => r.body.events);
  assert.ok(received.every((r) => r.auth === `Bearer ${KEY}`));
  const botEv = events.find((e) => e.ua.includes("GPTBot"));
  const humanEv = events.find((e) => e.path === "/flats");
  assert.equal(botEv.path, "/robots.txt");
  assert.equal(botEv.status, 200);
  assert.equal(humanEv.ref, "chatgpt.com");
  assert.ok(!JSON.stringify(events).includes("a@b.com") && !JSON.stringify(events).includes("utm_source"));
  await new Promise((r) => app.close(r));
  await new Promise((r) => intake.close(r));
});

test("the middleware calls next at once and survives a broken response object", () => {
  const mw = relevantMiddleware({ key: KEY, fetch: async () => ({}) });
  let called = 0;
  mw({ headers: {} }, null, () => { called += 1; });
  mw({ headers: {} }, { once() { throw new Error("boom"); } }, () => { called += 1; });
  assert.equal(called, 2);
});

import { clientAddress, requestFacts } from "../src/node.js";

test("forwarded headers are ignored unless trustProxy says how many proxies wrote them", () => {
  const req = { method: "GET", url: "/", socket: { remoteAddress: "10.0.0.7" },
    headers: { host: "example.com", "x-forwarded-for": "20.171.207.1, 198.51.100.9", "x-forwarded-host": "evil.test" } };
  assert.equal(clientAddress(req), "10.0.0.7");                  // a forged leftmost OpenAI address is not used
  assert.equal(requestFacts(req, { statusCode: 200 }).host, "example.com");
  assert.equal(clientAddress(req, 1), "198.51.100.9");           // the entry our one proxy appended
  assert.equal(clientAddress(req, 2), "20.171.207.1");
  assert.equal(requestFacts(req, { statusCode: 200 }, 1).host, "evil.test");
  assert.equal(clientAddress({ ...req, headers: { "x-forwarded-for": "1.2.3.4" } }, 2), "10.0.0.7");
});
