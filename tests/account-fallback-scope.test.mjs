import test from "node:test";
import assert from "node:assert/strict";
import { checkFallbackError, isModelScopedShedding } from "../open-sse/services/accountFallback.js";

test("provider capacity errors are treated as model-scoped shedding", () => {
  assert.equal(isModelScopedShedding('{"error":{"code":429,"message":"provider capacity is exhausted","metadata":{"error_type":"provider_overloaded"}}}'), true);
  assert.equal(isModelScopedShedding("The service is busy and the admission queue is full."), true);
  assert.equal(isModelScopedShedding("concurrency capacity exceeded"), true);
});

test("account quota errors stay account-scoped", () => {
  assert.equal(isModelScopedShedding("insufficient balance"), false);
  assert.equal(isModelScopedShedding("quota exceeded"), false);
});

test("provider capacity 429 falls back with a short backoff", () => {
  const result = checkFallbackError(429, "provider capacity is exhausted", 0, "openai-compatible-chat-x");
  assert.equal(result.shouldFallback, true);
  assert.ok(result.cooldownMs > 0 && result.cooldownMs <= 10_000, `unexpected cooldown ${result.cooldownMs}`);
});

test("generic 429 still uses the rate-limit cooldown", () => {
  const result = checkFallbackError(429, "rate limit exceeded", 0, "openai");
  assert.equal(result.shouldFallback, true);
  assert.equal(result.cooldownMs, 2 * 60 * 1000);
});
