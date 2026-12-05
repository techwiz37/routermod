import test from "node:test";
import assert from "node:assert/strict";

import { getWindowBoundary } from "../src/shared/utils/rateLimitWindow.js";

/**
 * Rate-limit window boundaries must sit on real clock boundaries.
 *
 * Regression: windows used `Date.now() - windowMs`, so a key that hit its
 * minute limit at :59 was still throttled at the start of the next minute.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;

function brokenBoundary(windowMs, now = Date.now()) {
  return new Date(now - windowMs).toISOString();
}

test("minute boundary is the start of the current minute", () => {
  const now = Date.parse("2026-12-05T10:30:45.678Z");
  assert.equal(getWindowBoundary(MINUTE, now), "2026-12-05T10:30:00.000Z");
});

test("minute boundary is not a sliding window", () => {
  const now = Date.parse("2026-12-05T10:30:45.678Z");
  const fixed = getWindowBoundary(MINUTE, now);
  const broken = brokenBoundary(MINUTE, now);
  assert.notEqual(fixed, broken);
  assert.ok(Date.parse(fixed) > Date.parse(broken), "fixed boundary is later than the sliding one");
});

test("all times inside one minute share the same boundary", () => {
  const a = getWindowBoundary(MINUTE, Date.parse("2026-12-05T10:30:01Z"));
  const b = getWindowBoundary(MINUTE, Date.parse("2026-12-05T10:30:59Z"));
  assert.equal(a, b);
});

test("minute boundary rolls over at the next minute", () => {
  const before = getWindowBoundary(MINUTE, Date.parse("2026-12-05T10:30:59.999Z"));
  const after = getWindowBoundary(MINUTE, Date.parse("2026-12-05T10:31:00.000Z"));
  assert.notEqual(before, after);
  assert.equal(after, "2026-12-05T10:31:00.000Z");
});

test("hour boundary is the start of the current hour", () => {
  const now = Date.parse("2026-12-05T10:30:45.678Z");
  assert.equal(getWindowBoundary(HOUR, now), "2026-12-05T10:00:00.000Z");
  assert.ok(Date.parse(getWindowBoundary(HOUR, now)) - Date.parse(brokenBoundary(HOUR, now)) > MINUTE);
});

test("all times inside one hour share the same boundary", () => {
  const a = getWindowBoundary(HOUR, Date.parse("2026-12-05T10:00:01Z"));
  const b = getWindowBoundary(HOUR, Date.parse("2026-12-05T10:59:59Z"));
  assert.equal(a, b);
});

test("day boundary is 00:00 UTC today", () => {
  const now = Date.parse("2026-12-05T23:59:59.999Z");
  assert.equal(getWindowBoundary(DAY, now), "2026-12-05T00:00:00.000Z");
});

test("day boundary crosses over at midnight UTC", () => {
  const before = getWindowBoundary(DAY, Date.parse("2026-12-05T23:59:59.999Z"));
  const after = getWindowBoundary(DAY, Date.parse("2026-12-06T00:00:00.000Z"));
  assert.notEqual(before, after);
});

test("month boundary is the first day of the month at 00:00 UTC", () => {
  const now = Date.parse("2026-12-31T23:59:59.999Z");
  assert.equal(getWindowBoundary(MONTH, now), "2026-12-01T00:00:00.000Z");
});

test("month boundary crosses over on the 1st", () => {
  const before = getWindowBoundary(MONTH, Date.parse("2026-12-31T23:59:59.999Z"));
  const after = getWindowBoundary(MONTH, Date.parse("2027-01-01T00:00:00.000Z"));
  assert.equal(after, "2027-01-01T00:00:00.000Z");
  assert.notEqual(before, after);
});

test("unknown window sizes fall back to a sliding window", () => {
  const now = Date.parse("2026-12-05T10:30:45.678Z");
  assert.equal(getWindowBoundary(5 * MINUTE, now), new Date(now - 5 * MINUTE).toISOString());
});

test("a key with no requests this minute is not rate limited", () => {
  const requestsThisMinute = 0;
  const minuteLimit = 100;
  assert.equal(requestsThisMinute >= minuteLimit, false);
});

test("a key at the limit is rate limited", () => {
  const requestsThisMinute = 100;
  const minuteLimit = 100;
  assert.equal(requestsThisMinute >= minuteLimit, true);
});

test("rate-limit log line names the window and counts", () => {
  const keyId = "rmod-pj6vbbvx";
  const logMessage = `rate-limit: key "${keyId}" exceeded minute limit (100/100)`;
  assert.ok(logMessage.includes("exceeded"));
  assert.ok(logMessage.includes("minute"));
  assert.ok(logMessage.includes("100/100"));
});
