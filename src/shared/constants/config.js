import pkg from "../../../package.json" with { type: "json" };

export const APP_CONFIG = {
  name: "RouterMod",
  description: "AI Infrastructure Management",
  version: pkg.version,
};

export const GITHUB_CONFIG = {
  changelogUrl: "https://raw.githubusercontent.com/decolua/9router/refs/heads/master/CHANGELOG.md",
  donateUrl: "https://9router.com/api/donate",
};

export const UPDATER_CONFIG = {
  npmPackageName: "routermod",
  installCmd: "npm i -g routermod",
  installCmdLatest: "npm i -g routermod@latest --prefer-online",
  shutdownCountdownSec: 3,
  exitDelayMs: 500,
  statusPort: 20129,
  statusPollIntervalMs: 1000,
  statusLogTailLines: 8,
  installRetries: 3,
  installRetryDelayMs: 5000,
  lingerAfterDoneMs: 30000,
  waitForExitMinMs: 5000,
  waitForExitMaxMs: 20000,
  waitForExitCheckMs: 500,
  appPort: 1337,
};

export const THEME_CONFIG = {
  storageKey: "theme",
  defaultTheme: "light",
};

export const SUBSCRIPTION_CONFIG = {
  price: 1.0,
  currency: "USD",
  interval: "month",
  planName: "Pro Plan",
};

export const API_ENDPOINTS = {
  users: "/api/users",
  providers: "/api/providers",
  payments: "/api/payments",
  auth: "/api/auth",
};

export const CONSOLE_LOG_CONFIG = {
  maxLines: 200,
  pollIntervalMs: 1000,
};

export const CLIENT_STORE_TTL_MS = 60000;

export const QUOTA_AUTOPING_CONFIG = {
  tickIntervalMs: 60000,
  pingLeadMs: 5000,
  refreshAheadMs: 300000,
  failureCooldownMs: 900000,
  providers: {
    claude: {
      settingsKey: "claudeAutoPing",
      quotaKey: "session (5h)",
      pingModel: "claude-haiku-4-5-20251001",
      pingText: "hi",
      pingMaxTokens: 1,
    },
    codex: {
      settingsKey: "codexAutoPing",
      quotaKey: "session",
      pingWhenResetAtSlides: true,
      resetAtDriftMs: 30000,
      minPingIntervalMs: 600000,
      skipWhenBlockingQuotaExhausted: true,
      pingModel: "gpt-5.6-terra",
      pingText: "hi",
      pingInstructions: "Reply with OK.",
      pingReasoningEffort: "none",
    },
    antigravity: {
      settingsKey: "antigravityAutoPing",
      // Antigravity quotas are per model family; "auto" pings when the
      // exhausted quota with the earliest reset comes due.
      quotaKey: "auto",
      minPingIntervalMs: 600000,
      pingModel: "gemini-3.8-flash-low",
      pingText: "hi",
    },
  },
};

export const SOLANA_MODEL_SYNC_CONFIG = {
  provider: "solana",
  providerAlias: "sol",
  intervalMs: 10 * 60 * 1000,
  initialDelayMs: 30 * 1000,
  fetchTimeoutMs: 8000,
};

export const TOKENHARBOR_HEALTH_CONFIG = {
  provider: "tokenharbor",
  settingsKey: "tokenharborHealthEnabled",
  tickIntervalMs: 40000,
  initialDelayMs: 20000,
  maxConcurrent: 3,
  requestTimeoutMs: 20000,
  pingModel: "deepseek-v4.1-flash:free",
  pingText: "ping",
  pingMaxTokens: 1,
  limitCooldownMs: 5 * 60 * 1000,
  deadCooldownMs: 15 * 60 * 1000,
  lockedRecheckMs: 2 * 60 * 1000,
  healthyRecheckMs: 40000,
  limitKeywords: [
    "quota", "balance", "insufficient", "limit", "allowance",
    "exhausted", "too many requests", "rate", "credit", "top up", "topup",
  ],
};

export {
  FREE_PROVIDERS,
  OAUTH_PROVIDERS,
  APIKEY_PROVIDERS,
  WEB_COOKIE_PROVIDERS,
  AI_PROVIDERS,
  AUTH_METHODS,
} from "./providers.js";

export {
  PROVIDER_MODELS,
  AI_MODELS,
} from "./models.js";
