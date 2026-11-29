
function envNumber(name, def) {
  const raw = process.env[name];
  if (raw == null || raw === "") return def;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : def;
}

export const CONTEXT_GUARD = {
  enabled: String(process.env.CONTEXT_GUARD || "").toLowerCase() !== "off",
  inputRatio: Math.min(Math.max(envNumber("CONTEXT_GUARD_RATIO", 0.9), 0.3), 1),
  reserveTokens: Math.floor(envNumber("CONTEXT_GUARD_RESERVE", 512)),
  minKeepMessages: Math.floor(envNumber("CONTEXT_GUARD_MIN_KEEP", 2)),
  retryRatio: Math.min(Math.max(envNumber("CONTEXT_GUARD_RETRY_RATIO", 0.7), 0.2), 1),
  maxRetry: Math.floor(envNumber("CONTEXT_GUARD_MAX_RETRY", 2)),
  anchorChars: Math.floor(envNumber("CONTEXT_GUARD_ANCHOR_CHARS", 4000)),
};

export const CHARS_PER_TOKEN = 3.6;

export const OPENCODE_MAX_HISTORY_TURNS = (() => {
  const raw = process.env.ROUTERMOD_OPENCODE_MAX_HISTORY_TURNS;
  if (raw == null || raw === "") return 6;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 6;
})();

export const CONTEXT_SHRINK_MAX_DEPTH = 64;

export const MEDIA_TOKEN_COST = {
  "data:image/": 1600,
  "data:audio/": 2400,
  "data:video/": 8000,
  "data:application/pdf": 6000,
};

export const SESSION_TURN_LIMIT = Object.freeze({
  codes: Object.freeze(["session_turn_limit_exceeded", "conversation_turn_limit_exceeded"]),
  patterns: Object.freeze([
    "session turn limit",
    "reached 20 turns",
    "会话已满",
    "please start a new session",
  ]),
  initialKeepTurns: 16,
  minKeepTurns: 4,
  stepTurns: 4,
});

export function isSessionTurnLimitError(statusCode, code, message) {
  const status = Number(statusCode);
  if (Number.isFinite(status) && status > 0 && status !== 400 && status !== 422) return false;
  const normalizedCode = String(code || "").toLowerCase();
  if (SESSION_TURN_LIMIT.codes.includes(normalizedCode)) return true;
  const text = String(message || "").toLowerCase();
  return SESSION_TURN_LIMIT.patterns.some((pattern) => text.includes(pattern));
}

export const TRIM_NOTICE =
  "[Earlier messages were trimmed so the conversation fits this model's context window.]";

export const COMPACT_NOTICE =
  "[Earlier messages were compacted so the conversation fits this model's context window. Condensed transcript of the replaced turns:]";

export const CONTEXT_FIT_REASON = {
  "messages-compacted": "oldest turns replaced by a condensed transcript",
  "messages-trimmed": "oldest turns dropped",
  "in-place-shrink": "oversized message/tool payload shortened",
  "system-overflow": "system prompt or tool schemas shortened",
};
