import { getAdapter } from "../driver.js";
import { tokenWindowMs } from "@/shared/constants/keyQuota.js";

if (!global._keyInFlight) global._keyInFlight = {};
const inFlight = global._keyInFlight;

export function trackKeyInFlight(key, delta) {
  if (!key || typeof key !== "string") return;
  const next = Math.max(0, (inFlight[key] || 0) + delta);
  if (next) inFlight[key] = next;
  else delete inFlight[key];
}

export function getKeyInFlight(key) {
  return key ? inFlight[key] || 0 : 0;
}

export function getQuotaCycle(window, options = {}) {
  const now = Date.now();
  const windowMs = tokenWindowMs(window);
  const baselineMs = Date.parse(options.cycleStart || "");
  const resetEnabled = options.resetEnabled !== false;

  if (!resetEnabled) {
    const start = Number.isFinite(baselineMs) ? baselineMs : now;
    return {
      start: new Date(start).toISOString(),
      end: null,
      resetAt: null,
      neverResets: true,
    };
  }
  
  let cycleStart, cycleEnd;
  
  if (window === "1m") {
    const nowDate = new Date(now);
    cycleStart = new Date(Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      nowDate.getUTCHours(),
      nowDate.getUTCMinutes(),
      0, 0
    ));
    cycleEnd = new Date(cycleStart.getTime() + windowMs);
  } else if (window === "24h") {
    const nowDate = new Date(now);
    cycleStart = new Date(Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      0, 0, 0, 0
    ));
    cycleEnd = new Date(cycleStart.getTime() + windowMs);
  } else if (window === "7d" || window === "30d") {
    const anchor = Number.isFinite(baselineMs) ? baselineMs : now;
    const elapsed = Math.max(0, now - anchor);
    const cycles = Math.floor(elapsed / windowMs);
    cycleStart = new Date(anchor + cycles * windowMs);
    cycleEnd = new Date(cycleStart.getTime() + windowMs);
  } else {
    cycleStart = new Date(Math.floor(now / windowMs) * windowMs);
    cycleEnd = new Date(cycleStart.getTime() + windowMs);
  }
  
  return {
    start: cycleStart.toISOString(),
    end: cycleEnd.toISOString(),
    resetAt: cycleEnd.toISOString()
  };
}

function emptyStats(key) {
  return {
    requestsPerMinute: 0,
    inFlight: getKeyInFlight(key),
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    tokensUsed: 0,
    lifetimeTokensUsed: 0,
    lifetimeRequests: 0,
    cost: 0,
    lastUsedAt: null,
    windowStart: null,
    resetAt: null,
  };
}

function mapStats(row, minute, key, window, cycle, lifetime) {
  const promptTokens = Number(row?.promptTokens) || 0;
  const completionTokens = Number(row?.completionTokens) || 0;

  return {
    requestsPerMinute: Number(minute?.requests) || 0,
    inFlight: getKeyInFlight(key),
    requests: Number(row?.requests) || 0,
    promptTokens,
    completionTokens,
    tokensUsed: promptTokens + completionTokens,
    lifetimeTokensUsed: Number(lifetime?.tokensUsed) || 0,
    lifetimeRequests: Number(lifetime?.requests) || 0,
    cost: Number(row?.cost) || 0,
    lastUsedAt: row?.lastUsedAt || null,
    windowStart: cycle.start,
    resetAt: cycle.resetAt,
  };
}

export async function getKeyLiveStats(key, { window = "24h", cycleStart = null, resetEnabled = true } = {}) {
  if (!key || typeof key !== "string") return emptyStats(key);

  const db = await getAdapter();
  const cycle = getQuotaCycle(window, { cycleStart, resetEnabled });

  const row = db.get(
    `SELECT COUNT(*) AS requests,
            COALESCE(SUM(promptTokens),0) AS promptTokens,
            COALESCE(SUM(completionTokens),0) AS completionTokens,
            COALESCE(SUM(cost),0) AS cost,
            MIN(timestamp) AS windowStart,
            MAX(timestamp) AS lastUsedAt
     FROM usageHistory
     WHERE apiKey = ? AND timestamp >= ?`,
    [key, cycle.start]
  );

  const minute = db.get(
    `SELECT COUNT(*) AS requests
     FROM usageHistory
     WHERE apiKey = ? AND timestamp >= ?`,
    [key, new Date(Date.now() - 60000).toISOString()]
  );

  const lifetime = db.get(
    `SELECT COUNT(*) AS requests,
            COALESCE(SUM(promptTokens + completionTokens), 0) AS tokensUsed
     FROM usageHistory
     WHERE apiKey = ?`,
    [key]
  );

  return mapStats(row, minute, key, window, cycle, lifetime);
}

export async function getKeysLiveStats(keys, { window = "24h" } = {}) {
  const list = Array.isArray(keys) ? keys.filter((key) => key?.key) : [];
  const entries = await Promise.all(
    list.map(async (key) => [
      key.id,
      await getKeyLiveStats(key.key, {
        window: key.tokenLimitWindow || window,
        cycleStart: key.tokenCycleStart || key.createdAt,
        resetEnabled: key.tokenResetEnabled !== false,
      }),
    ])
  );
  return Object.fromEntries(entries);
}

export function sumTokens(row) {
  return (Number(row?.promptTokens) || 0) + (Number(row?.completionTokens) || 0);
}