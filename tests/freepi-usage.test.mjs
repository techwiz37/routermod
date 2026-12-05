import { register } from "node:module";
register("./alias-resolver.mjs", import.meta.url);

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.NO_PROXY = "*";
process.env.no_proxy = "*";

const FIXTURES = {
  "/me/stats": {
    user_id: "usr_1",
    handle: "octocat",
    tier: "established",
    cap_usd_today: 1.5,
    spent_usd_today: 0.3,
    remaining_usd_today: 1.2,
    credit_usd: 0.75,
    credit_credits: 50000,
    allowance_credits: 2000,
    remaining_credits_today: 500,
    refill_at: "2030-01-01T00:00:00.000Z",
    lane: "standard",
    bonus_credits: 100,
    bonus_wallet_credits: 100,
    premium_credits: 7000,
    request_count_today: 12,
    prompt_tokens_today: 100,
    completion_tokens_today: 200,
    lifetime: { spent_usd: 2, prompt_tokens: 10, completion_tokens: 20, request_count: 30 },
  },
  "/me/stats/legacy": {
    user_id: "usr_1",
    handle: "octocat",
    tier: "new",
    cap_usd_today: 1.5,
    spent_usd_today: 0.75,
    remaining_usd_today: 0.75,
    credit_usd: 0,
    request_count_today: 1,
    prompt_tokens_today: 1,
    completion_tokens_today: 1,
    lifetime: { spent_usd: 1, prompt_tokens: 1, completion_tokens: 1, request_count: 1 },
  },
  "/me/stats/guest": {
    user_id: "guest",
    handle: "guest",
    tier: "new",
    allowance_credits: 300,
    remaining_credits_today: 300,
    refill_at: "2030-01-01T00:00:00.000Z",
    lane: "standard",
    guest: true,
    request_count_today: 0,
    prompt_tokens_today: 0,
    completion_tokens_today: 0,
    lifetime: { spent_usd: 0, prompt_tokens: 0, completion_tokens: 0, request_count: 0 },
  },
  "/me/stats/slow": {
    user_id: "usr_1",
    handle: "octocat",
    tier: "established",
    allowance_credits: 2000,
    remaining_credits_today: 0,
    refill_at: "2030-01-01T00:00:00.000Z",
    lane: "fallback",
    request_count_today: 99,
    prompt_tokens_today: 1,
    completion_tokens_today: 1,
    lifetime: { spent_usd: 1, prompt_tokens: 1, completion_tokens: 1, request_count: 1 },
  },
};

const server = http.createServer((req, res) => {
  const path = req.url?.split("?")[0];
  if (path === "/me/stats" && req.headers.authorization !== "Bearer good-token") {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  const body = FIXTURES[path];
  if (!body) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
process.env.FREEPI_API_BASE_URL = `http://127.0.0.1:${port}`;

const { getFreepiUsage } = await import("../open-sse/services/usage/freepi.js");

test.after(() => server.close());

test("free daily allowance is the main quota, purchased balances are extras", async () => {
  const usage = await getFreepiUsage("good-token", null);
  assert.equal(usage.plan, "FreePi (established)");
  const quotas = usage.quotas;
  const main = quotas["Free daily allowance"];
  assert.ok(main, "main allowance quota exists");
  assert.equal(main.used, 1500);
  assert.equal(main.limit, 2000);
  assert.equal(main.resetAt, "2030-01-01T00:00:00.000Z");
  assert.equal(main.remainingPercentage, 75);
  assert.equal(quotas["Credits"].limit, 50000);
  assert.equal(quotas["Bonus credits"].limit, 100);
  assert.equal(quotas["Premium credits"].limit, 7000);
});

test("legacy servers without credit fields fall back to the USD cap", async () => {
  const saved = FIXTURES["/me/stats"];
  FIXTURES["/me/stats"] = FIXTURES["/me/stats/legacy"];
  try {
    const legacy = await getFreepiUsage("good-token", null);
    const main = legacy.quotas["Free daily allowance"];
    assert.ok(main, "fallback quota exists");
    assert.equal(main.used, 0.75);
    assert.equal(main.limit, 1.5);
    assert.equal(main.remainingPercentage, 50);
    assert.equal(legacy.quotas["Credits"], undefined);
  } finally {
    FIXTURES["/me/stats"] = saved;
  }
});

test("guest accounts are labelled and slow lane shows in the plan", async () => {
  FIXTURES["/me/stats"] = FIXTURES["/me/stats/guest"];
  const guest = await getFreepiUsage("good-token", null);
  assert.equal(guest.plan, "FreePi (guest)");
  assert.equal(guest.quotas["Free daily allowance"].used, 0);

  FIXTURES["/me/stats"] = FIXTURES["/me/stats/slow"];
  const slow = await getFreepiUsage("good-token", null);
  assert.match(slow.plan, /slow lane/);
  assert.equal(slow.quotas["Free daily allowance"].used, 2000);
});

test("missing token and auth failures return readable messages", async () => {
  const noToken = await getFreepiUsage(null, null);
  assert.match(noToken.message, /token not available/i);

  const bad = await getFreepiUsage("wrong-token", null);
  assert.match(bad.message, /authentication failed/i);
});
