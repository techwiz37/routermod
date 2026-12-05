/**
 * Rate-limit window boundaries.
 *
 * Limits reset on real clock boundaries (minute, hour, day, month) instead of a
 * sliding `now - windowMs` cutoff, so a key that hit its limit last minute is
 * not still throttled during the new one.
 */
export function getWindowBoundary(windowMs, now = Date.now()) {
  const nowDate = new Date(now);

  // Minute window: start of the current UTC minute.
  if (windowMs === 60 * 1000) {
    return new Date(Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      nowDate.getUTCHours(),
      nowDate.getUTCMinutes(),
      0, 0
    )).toISOString();
  }

  // Hour window: start of the current UTC hour.
  if (windowMs === 60 * 60 * 1000) {
    return new Date(Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      nowDate.getUTCHours(),
      0, 0, 0
    )).toISOString();
  }

  // Day window: 00:00 UTC today.
  if (windowMs === 24 * 60 * 60 * 1000) {
    return new Date(Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      0, 0, 0, 0
    )).toISOString();
  }

  // "Month" window (30 days): first day of the current month, 00:00 UTC.
  if (windowMs === 30 * 24 * 60 * 60 * 1000) {
    return new Date(Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      1,
      0, 0, 0, 0
    )).toISOString();
  }

  // Unknown window: fall back to a plain sliding window.
  return new Date(now - windowMs).toISOString();
}
