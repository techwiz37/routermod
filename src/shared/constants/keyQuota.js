export const TOKEN_WINDOWS = {
  "1m": { ms: 60 * 1000, label: "1 minute" },
  "1h": { ms: 60 * 60 * 1000, label: "1 hour" },
  "24h": { ms: 24 * 60 * 60 * 1000, label: "24 hours" },
  "7d": { ms: 7 * 24 * 60 * 60 * 1000, label: "7 days" },
  "30d": { ms: 30 * 24 * 60 * 60 * 1000, label: "30 days" },
};

export const DEFAULT_TOKEN_WINDOW = "24h";

export function tokenWindowMs(window) {
  return (TOKEN_WINDOWS[window] || TOKEN_WINDOWS[DEFAULT_TOKEN_WINDOW]).ms;
}

export function keyExpiryAt(record) {
  if (!record) return null;
  if (record.expiresAt) return record.expiresAt;
  const resetEnabled = !(record.tokenResetEnabled === false || record.tokenResetEnabled === 0);
  if (resetEnabled) return null;
  const hasQuota = Number(record.tokenLimit) > 0 || Number(record.spendLimit) > 0;
  if (!hasQuota) return null;
  const anchor = Date.parse(record.tokenCycleStart || record.createdAt || "");
  if (!Number.isFinite(anchor)) return null;
  return new Date(anchor + tokenWindowMs(record.tokenLimitWindow)).toISOString();
}
