
const sessionUsage = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [sessionKey, models] of sessionUsage.entries()) {
    for (const [modelId, timestamps] of models.entries()) {
      const filtered = timestamps.filter(ts => now - ts < 3600000);
      if (filtered.length === 0) {
        models.delete(modelId);
      } else {
        models.set(modelId, filtered);
      }
    }
    if (models.size === 0) {
      sessionUsage.delete(sessionKey);
    }
  }
}, 300000);

export function checkSessionModelRateLimit(sessionId, providerId, modelId, rateLimitConfig) {
  if (!rateLimitConfig || !rateLimitConfig.maxRequests || !rateLimitConfig.windowMinutes) {
    return { allowed: true };
  }

  const sessionKey = `${providerId}:${sessionId}`;
  const now = Date.now();
  const windowMs = rateLimitConfig.windowMinutes * 60 * 1000;
  const cutoff = now - windowMs;

  if (!sessionUsage.has(sessionKey)) {
    sessionUsage.set(sessionKey, new Map());
  }
  const models = sessionUsage.get(sessionKey);

  if (!models.has(modelId)) {
    models.set(modelId, []);
  }
  const timestamps = models.get(modelId);

  const validTimestamps = timestamps.filter(ts => ts >= cutoff);
  models.set(modelId, validTimestamps);

  if (validTimestamps.length >= rateLimitConfig.maxRequests) {
    const oldestTimestamp = Math.min(...validTimestamps);
    const resetAt = new Date(oldestTimestamp + windowMs);
    return {
      allowed: false,
      reason: `Model "${modelId}" rate limit exceeded for this session: ${rateLimitConfig.maxRequests} requests per ${rateLimitConfig.windowMinutes} minute(s). Try again after ${resetAt.toLocaleTimeString()}.`,
      resetAt,
      current: validTimestamps.length,
      limit: rateLimitConfig.maxRequests,
      windowMinutes: rateLimitConfig.windowMinutes
    };
  }

  return { allowed: true };
}

export function recordSessionModelUsage(sessionId, providerId, modelId) {
  const sessionKey = `${providerId}:${sessionId}`;
  const now = Date.now();

  if (!sessionUsage.has(sessionKey)) {
    sessionUsage.set(sessionKey, new Map());
  }
  const models = sessionUsage.get(sessionKey);

  if (!models.has(modelId)) {
    models.set(modelId, []);
  }
  const timestamps = models.get(modelId);
  timestamps.push(now);
}

export function getSessionModelUsage(sessionId, providerId, modelId) {
  const sessionKey = `${providerId}:${sessionId}`;
  if (!sessionUsage.has(sessionKey)) return { count: 0, timestamps: [] };
  
  const models = sessionUsage.get(sessionKey);
  if (!models.has(modelId)) return { count: 0, timestamps: [] };
  
  const timestamps = models.get(modelId);
  return { count: timestamps.length, timestamps: [...timestamps] };
}
