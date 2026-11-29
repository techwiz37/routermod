export const HTTP_STATUS = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  NOT_ACCEPTABLE: 406,
  REQUEST_TIMEOUT: 408,
  RATE_LIMITED: 429,
  SERVER_ERROR: 500,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504
};

export { ERROR_TYPES, DEFAULT_ERROR_MESSAGES, BACKOFF_CONFIG, COOLDOWN_MS } from "./errorConfig.js";

export const CACHE_TTL = {
  userInfo: 300,
  modelAlias: 3600
};

export const MEMORY_CONFIG = {
  sessionTtlMs: 2 * 60 * 60 * 1000,
  sessionCleanupIntervalMs: 30 * 60 * 1000,
  dnsCacheTtlMs: 5 * 60 * 1000,
  proxyDispatchersMaxSize: 20,
};

function envMs(name, def) {
  const raw = process.env[name];
  if (raw == null || raw === "") return def;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : def;
}

export const OPENCODE_FREE_IP_TARGET = 100;
export const OPENCODE_MAX_HOPS = OPENCODE_FREE_IP_TARGET;

export const OPENCODE_HOP_BUDGET_MS = 60 * 60 * 1000;

export const WARP_HOP_COOLDOWN_MS = 5_000;

export const WARP_HOP_ESTIMATE_MS = 15_000;

export function resolveOpencodeRotationSettings(saved = {}) {
  const parse = (value) => {
    if (value == null || value === "") return NaN;
    return Number(value);
  };
  const number = (value, fallback) => {
    const n = parse(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const nonNegative = (value, fallback) => {
    const n = parse(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  let maxHops = nonNegative(saved.opencodeMaxHops, OPENCODE_MAX_HOPS);
  if (maxHops !== 0) maxHops = Math.max(OPENCODE_FREE_IP_TARGET, maxHops);

  const cooldownMs = Math.min(
    nonNegative(saved.warpHopCooldownSec, WARP_HOP_COOLDOWN_MS / 1000) * 1000,
    WARP_HOP_COOLDOWN_MS,
  );

  const requiredMs = maxHops === 0
    ? OPENCODE_HOP_BUDGET_MS
    : Math.max(OPENCODE_HOP_BUDGET_MS, maxHops * (cooldownMs + WARP_HOP_ESTIMATE_MS));
  const budgetMs = Math.max(
    number(saved.opencodeHopBudgetSec, OPENCODE_HOP_BUDGET_MS / 1000) * 1000,
    requiredMs,
  );

  return { maxHops, cooldownMs, budgetMs };
}

function envUrl(name, def) {
  const raw = process.env[name]?.trim();
  return raw || def;
}

export const SEARXNG_URL = envUrl("SEARXNG_URL", "http://localhost:8888/search");

export const STREAM_STALL_TIMEOUT_MS = envMs("STREAM_STALL_TIMEOUT_MS", 360 * 1000);

export const STREAM_FIRST_CHUNK_TIMEOUT_MS = envMs("STREAM_FIRST_CHUNK_TIMEOUT_MS", 200 * 1000);

export const EMPTY_PEEK_DEADLINE_MS = envMs("EMPTY_PEEK_DEADLINE_MS", 45 * 1000);

export const FETCH_CONNECT_TIMEOUT_MS = envMs("FETCH_CONNECT_TIMEOUT_MS", 60 * 1000);

export const DEFAULT_KEEPALIVE_TIMEOUT_MS = 4 * 1000;
export const FRESH_RETRY_KEEPALIVE_TIMEOUT_MS = 1;
export const FETCH_KEEPALIVE_TIMEOUT_MS = envMs("FETCH_KEEPALIVE_TIMEOUT_MS", DEFAULT_KEEPALIVE_TIMEOUT_MS);

export function resolveKeepAliveTimeouts() {
  const timeout = envMs("FETCH_KEEPALIVE_TIMEOUT_MS", DEFAULT_KEEPALIVE_TIMEOUT_MS);
  return { keepAliveTimeout: timeout, keepAliveMaxTimeout: timeout };
}

export function isFreshSocketReplayEnabled() {
  const raw = String(process.env.FETCH_FRESH_RETRY ?? "").trim().toLowerCase();
  return !(raw === "off" || raw === "0" || raw === "false" || raw === "no");
}

export const STALE_SOCKET_ERROR_CODES = new Set([
  "UND_ERR_SOCKET",
  "ECONNRESET",
  "EPIPE",
  "UND_ERR_HEADERS_TIMEOUT",
]);

export const NON_STALE_SOCKET_ERROR_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_INVALID_ARG",
]);

export const STALE_SOCKET_ERROR_SUBSTRINGS = [
  "other side closed",
  "socket hang up",
];

export const GEMINI_NATIVE_TTS_FETCH_TIMEOUT_MS = envMs("GEMINI_NATIVE_TTS_FETCH_TIMEOUT_MS", 45 * 1000);

export const DEFAULT_MAX_TOKENS = 15000000;
export const DEFAULT_MIN_TOKENS = 1000000;

export const TOKEN_SAVER_HEADER = "x-9router-token-saver";

export const RETRY_CONFIG = {
  maxAttempts: 2,
  delayMs: 2000
};

export const DEFAULT_RETRY_CONFIG = {
  429: { attempts: 3, delayMs: 2000 },
  502: { attempts: 3, delayMs: 3000 },
  503: { attempts: 3, delayMs: 2000 },
  504: { attempts: 2, delayMs: 3000 }
};

export const RETRY_AFTER_CAP_MS = Number(process.env.RETRY_AFTER_CAP_MS) || 30_000;

export function resolveRetryEntry(entry) {
  if (entry == null) return { attempts: 0, delayMs: RETRY_CONFIG.delayMs };
  if (typeof entry === "number") return { attempts: entry, delayMs: RETRY_CONFIG.delayMs };
  return {
    attempts: entry.attempts || 0,
    delayMs: entry.delayMs != null ? entry.delayMs : RETRY_CONFIG.delayMs
  };
}

export const SKIP_PATTERNS = [
  "Please write a 5-10 word title for the following conversation:"
];
