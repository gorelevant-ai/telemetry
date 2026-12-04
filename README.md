# @relevant-ai/telemetry

Reports which AI crawlers (GPTBot, ClaudeBot, PerplexityBot and the rest) and which people visit your site to
[Relevant](https://gorelevant.ai), from your own server. Zero dependencies. It never delays a response and never
breaks your app: reports are queued when a response finishes and sent in the background, in batches.

## Install

```bash
npm install @relevant-ai/telemetry
```

If the package is not on npm yet, install it straight from this repository:

```bash
npm install github:gorelevant-ai/telemetry
```

Node.js 18 or later.

## What it sends

For each GET or HEAD request for a page, and for the files crawlers read (`robots.txt`, `llms.txt`,
`llms-full.txt`, sitemaps): the host, the path **without its query string or fragment**, the method, the status,
the user agent, the referrer's **host only** and (unless `sendIp: false`) the visitor's IP address. Static assets and writes are
not sent.

Relevant decides who made each request with its own maintained bot registry and AI referrer rules, so this package
holds no list that can go stale. The IP address is used for one thing: checking that a request claiming to be,
say, GPTBot really comes from OpenAI's published address ranges. We store no IP addresses in our product data. Our
hosting providers keep standard request logs for a short time. With `sendIp: false`
crawler visits are still counted, as "claimed".

Crawler visits appear in Relevant's Tech GEO (crawl explorer); people and AI-assistant referrals in AI traffic >
Telemetry.

## Get a key

In Relevant: Settings > Integrations > Relevant script > Server keys > New server key. It starts with `rls_` and is
shown once. Keep it secret (an environment variable, never in browser code).

## Express or any Node.js server

```js
import express from "express";
import { relevantMiddleware } from "@relevant-ai/telemetry/node";

const app = express();
// trustProxy: how many proxies (load balancer, CDN) sit in front of this server. Leave it out when none do.
app.use(relevantMiddleware({ key: process.env.RELEVANT_TELEMETRY_KEY, trustProxy: 1 }));
```

### Addresses behind a proxy

Anyone can send an `X-Forwarded-For` or `X-Forwarded-Host` header, so by default the middleware ignores them and
reports the address of the connection itself (on a server behind a load balancer that is the balancer's address).
Set `trustProxy` to the number of proxies in front of your server: the address is then taken from the right end of
`X-Forwarded-For` (the part your own proxies wrote) and the host from `X-Forwarded-Host`. Relevant uses reported
addresses to verify crawlers only after you tick "This server sees visitors' real addresses" on the key in
Settings > Integrations; until then every crawler it reports is shown as claimed, not verified.

## Next.js (middleware.ts)

```ts
import { withRelevant } from "@relevant-ai/telemetry/next";

export default withRelevant({ key: process.env.RELEVANT_TELEMETRY_KEY });
// or wrap your own middleware: export default withRelevant({ key }, myMiddleware);

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
```

Next.js middleware runs before the page renders, so it cannot see the final status: requests are reported with the
status your middleware returned (a redirect, a 401) and as 200 otherwise. For exact statuses use the Node
middleware on a custom server.

## Options

| Option | Default | Meaning |
|---|---|---|
| `key` | `process.env.RELEVANT_TELEMETRY_KEY` | Your server key (`rls_...`). Without one nothing is sent. |
| `endpoint` | `https://api.gorelevant.ai/api/v1/t/v1/server` | The intake address (shown in Relevant next to the key). |
| `sendIp` | `true` | Send the visitor's address for crawler verification (never stored). |
| `trustProxy` | `0` | Number of proxies in front of the server whose forwarded headers to trust (see above). |
| `flushIntervalMs` | `2000` | How long reports wait to be batched (up to 100 per call). |
| `timeoutMs` | `2000` | A send that takes longer is dropped. |
| `onError` | none | Called with a send error, for your own logging. |

At most 1,000 reports wait in memory; past that the oldest are dropped.

## Tests

`node --test test/*.test.mjs` (Node 18 or later, no install needed).

## Licence

Apache-2.0. See [LICENSE](LICENSE).

## Questions and issues

Open an issue in this repository, or write to hello@gorelevant.ai.

## Releasing

1. Change `version` in `package.json` and commit.
2. Tag the commit with the same version and push the tag: `git tag v0.1.1 && git push origin main v0.1.1`.
3. The "Publish to npm" workflow runs the tests and publishes. It stores no npm token: npm trusts this
   repository's `publish.yml` workflow (package Settings, Trusted Publisher, on npmjs.com).
