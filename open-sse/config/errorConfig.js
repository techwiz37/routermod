export const ERROR_TYPES = {
  400: { type: "invalid_request_error", code: "bad_request" },
  401: { type: "authentication_error", code: "invalid_api_key" },
  402: { type: "billing_error", code: "payment_required" },
  403: { type: "permission_error", code: "insufficient_quota" },
  404: { type: "invalid_request_error", code: "model_not_found" },
  406: { type: "invalid_request_error", code: "model_not_supported" },
  429: { type: "rate_limit_error", code: "rate_limit_exceeded" },
  500: { type: "server_error", code: "internal_server_error" },
  502: { type: "server_error", code: "bad_gateway" },
  503: { type: "server_error", code: "service_unavailable" },
  504: { type: "server_error", code: "gateway_timeout" }
};

export const DEFAULT_ERROR_MESSAGES = {
  400: "Bad request",
  401: "Invalid API key provided",
  402: "Payment required",
  403: "You exceeded your current quota",
  404: "Model not found",
  406: "Model not supported",
  429: "Rate limit exceeded",
  500: "Internal server error",
  502: "Bad gateway - upstream provider error",
  503: "Service temporarily unavailable",
  504: "Gateway timeout"
};

export const BACKOFF_CONFIG = {
  base: 5000,
  max: 15 * 60 * 1000,
  maxLevel: 15
};

export const TRANSIENT_COOLDOWN_MS = 30 * 1000;

export const MAX_RATE_LIMIT_COOLDOWN_MS = 2 * 60 * 60 * 1000;

export const PERMANENT_AUTH_STATUS = 401;

export const DEACTIVATE_KEYWORDS = [
  "account was rejected",
  "account is banned",
  "account banned",
  "account suspended",
  "account deactivated",
  "account disabled",
  "account deleted",
  "account terminated",
  "account has been blocked",
  "toS violation",
];

export const PERMANENT_COOLDOWN_MS = 100 * 365 * 24 * 60 * 60 * 1000;

export const KIRO_LIMIT_REACTIVATION_MS = 24 * 60 * 60 * 1000;
export const KIRO_LIMIT_REACTIVATION_FIELD = "reactivateAt";

const COOLDOWN = {
  long: 2 * 60 * 1000,
  short: 5 * 1000,
  antigravityLong: 24 * 60 * 60 * 1000,
};


export const ERROR_RULES = [
  { provider: "antigravity", text: "toS violation", cooldownMs: COOLDOWN.antigravityLong },
  { provider: "antigravity", text: "validation error", cooldownMs: COOLDOWN.antigravityLong },
  { provider: "antigravity", text: "requires re-validation", cooldownMs: COOLDOWN.antigravityLong },
  { provider: "antigravity", text: "account suspended", cooldownMs: COOLDOWN.antigravityLong },
  
  { provider: "codex", text: "model is not supported when using codex with a chatgpt account", cooldownMs: MAX_RATE_LIMIT_COOLDOWN_MS },
  { text: "you've used this period's free allowance", cooldownMs: MAX_RATE_LIMIT_COOLDOWN_MS },
  { text: "free models are turned off", cooldownMs: MAX_RATE_LIMIT_COOLDOWN_MS },
  { provider: "nvidia", text: "degraded", cooldownMs: 15 * 60 * 1000, modelScoped: true },
  { text: "no credentials",           cooldownMs: COOLDOWN.long },
  { text: "request not allowed",      cooldownMs: COOLDOWN.short },
  { text: "improperly formed request", cooldownMs: 0 },
  { text: "request_body_invalid",     cooldownMs: 0 },
  { text: "rate limit",               cooldownMs: 2 * 60 * 1000 },
  { text: "too many requests",        cooldownMs: 2 * 60 * 1000 },
  { text: "quota exceeded",           cooldownMs: 5 * 60 * 1000 },
  { text: "concurrency capacity",     cooldownMs: COOLDOWN.short },
  { text: "capacity",                 backoff: true },
  { text: "overloaded",               backoff: true },

  { status: 401, cooldownMs: COOLDOWN.long },
  { status: 402, cooldownMs: COOLDOWN.long },
  { status: 403, cooldownMs: COOLDOWN.long },
  { status: 404, cooldownMs: COOLDOWN.long },
  { status: 429, cooldownMs: 2 * 60 * 1000 },
];

export const COOLDOWN_MS = {
  unauthorized: COOLDOWN.long,
  paymentRequired: COOLDOWN.long,
  notFound: COOLDOWN.long,
  transient: TRANSIENT_COOLDOWN_MS,
  requestNotAllowed: COOLDOWN.short,
};
