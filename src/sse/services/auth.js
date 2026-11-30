import {
  getProviderConnections,
  validateApiKey,
  updateProviderConnection,
  deleteProviderConnectionById,
  getSettings,
  getProxyPools,
  getProviderNodeById,
} from "@/lib/localDb";
import { resolveConnectionProxyConfig, pickProxyPoolId } from "@/lib/network/connectionProxy";
import { formatRetryAfter, checkFallbackError, isModelLockActive, buildModelLockUpdate, getEarliestModelLockUntil } from "open-sse/services/accountFallback.js";
import {
  MAX_RATE_LIMIT_COOLDOWN_MS,
  PERMANENT_AUTH_STATUS,
  DEACTIVATE_KEYWORDS,
  PERMANENT_COOLDOWN_MS,
  KIRO_LIMIT_REACTIVATION_MS,
  KIRO_LIMIT_REACTIVATION_FIELD,
} from "open-sse/config/errorConfig.js";
import {
  resolveProviderId,
  getProviderAlias,
  FREE_PROVIDERS,
  isOpenAICompatibleProvider,
  isAnthropicCompatibleProvider,
  isCustomEmbeddingProvider,
} from "@/shared/constants/providers.js";
import { getAntigravityQuotaCache, getAntigravityModelQuota } from "./antigravityQuota.js";
import { REFRESH_REJECTED_PREFIX } from "./tokenRefresh.js";
import * as log from "../utils/logger.js";
import { isKiroSuspension } from "open-sse/shared/kiroSuspension.js";
import { getKiroRefreshRejection } from "open-sse/shared/kiroRefreshState.js";
import { runKiroSuspensionHook } from "@/lib/kiroSuspensionHook";

let selectionMutex = Promise.resolve();

function getModelSystemPrompt(settings, provider, model, requestedModel) {
  const promptSettings = settings?.providerModelSystemPrompts || {};
  const providerId = resolveProviderId(provider);
  const providerKeys = [
    provider,
    providerId,
    getProviderAlias(providerId),
  ].filter(Boolean);

  const candidates = [requestedModel, model]
    .filter(Boolean)
    .flatMap((value) => [String(value), String(value).split("/").pop()]);
  const uniqueCandidates = [...new Set(candidates)];
  for (const pKey of providerKeys) {
    for (const mKey of uniqueCandidates) {
      const prompt = promptSettings[`${pKey}/${mKey}`];
      if (typeof prompt === "string" && prompt.trim()) return prompt.trim();
    }
  }

  const nestedMaps = providerKeys
    .map((key) => promptSettings[key])
    .filter((value) => value && typeof value === "object" && !Array.isArray(value));
  for (const providerPromptMap of nestedMaps) {
    const prompt = uniqueCandidates.map((key) => providerPromptMap?.[key]).find(Boolean);
    if (typeof prompt === "string" && prompt.trim()) return prompt.trim();
  }

  const suffixMatches = Object.entries(promptSettings)
    .filter(([key, value]) => {
      if (typeof value !== "string" || !value.trim()) return false;
      const modelPart = String(key).split("/").pop();
      return uniqueCandidates.includes(modelPart);
    })
    .map(([, value]) => value.trim());
  if (suffixMatches.length === 1) return suffixMatches[0];

  return null;
}

const GITHUB_MONTHLY_USAGE_LIMIT = "you've reached your additional usage limit for your plan";

function githubMonthlyResetMs(status, errorText, provider) {
  if (resolveProviderId(provider) !== "github" || Number(status) !== 402) return null;
  if (!String(errorText || "").toLowerCase().includes(GITHUB_MONTHLY_USAGE_LIMIT)) return null;
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
}

function kiroLimitResetMs(status, errorText, provider) {
  if (resolveProviderId(provider) !== "kiro") return null;
  if (isKiroSuspension(errorText)) return null;
  const code = Number(status);
  if (code !== 402 && code !== 429) return null;
  if (MODEL_SCOPED_SHEDDING_WORDING.test(String(errorText || ""))) return null;
  return Date.now() + KIRO_LIMIT_REACTIVATION_MS;
}

function permanentBanResetMs(status, errorText) {
  const code = Number(status);
  if (code !== 401 && code !== 403) return null;
  const lower = String(errorText || "").toLowerCase();
  if (!DEACTIVATE_KEYWORDS.some((k) => lower.includes(k))) return null;
  return Date.now() + PERMANENT_COOLDOWN_MS;
}

const MODEL_SCOPED_SHEDDING_WORDING = /concurrency capacity|switch model|model .*not (available|supported|found)/i;

const ACCOUNT_SCOPED_STATUSES = new Set([PERMANENT_AUTH_STATUS, 402, 403, 429]);

function isAccountScopedStatus(status) {
  return ACCOUNT_SCOPED_STATUSES.has(Number(status));
}

const LIMIT_WORDING = [
  "quota",
  "rate limit",
  "too many requests",
  "usage limit",
  "allowance",
  "insufficient balance",
  "out of credits",
  "credit balance",
  "exceeded your",
];

const ACCOUNT_WIDE_LIMIT_WORDING = new RegExp(
  [
    "insufficient balance",
    "insufficient_quota",
    "out of credits",
    "credit balance",
    "usage limit",
    "free allowance",
    "quota exceeded",
    "exceeded your current quota",
    "billing",
  ].join("|"),
  "i",
);

export async function getProviderCredentials(provider, excludeConnectionIds = null, model = null, options = {}) {
  const excludeSet = excludeConnectionIds instanceof Set
    ? excludeConnectionIds
    : (excludeConnectionIds ? new Set([excludeConnectionIds]) : new Set());
  const preferredConnectionId = options?.preferredConnectionId || null;
  const requestedModel = options?.requestedModel || model;
  const currentMutex = selectionMutex;
  let resolveMutex;
  selectionMutex = new Promise(resolve => { resolveMutex = resolve; });

  try {
    await currentMutex;

    const providerId = resolveProviderId(provider);

    if (FREE_PROVIDERS[providerId]?.noAuth) {
      const settings = await getSettings();
      const override = (settings.providerStrategies || {})[providerId] || {};
      const strategy = override.rotateStrategy || "none";
      let pickedId = override.proxyPoolId || null;
      if (strategy !== "none") {
        const allPools = await getProxyPools({ isActive: true });
        const usablePools = allPools.filter((p) => p.proxyUrl && p.isActive !== false);
        const selected = usablePools.find((p) => p.id === pickedId);
        const candidates = selected?.exitIp
          ? usablePools.filter((p) => p.id === pickedId || p.exitIp === selected.exitIp)
          : selected ? [selected] : usablePools;
        pickedId = pickProxyPoolId(candidates, strategy, providerId);
      }
      const resolvedProxy = await resolveConnectionProxyConfig({ proxyPoolId: pickedId || "" });
      return {
        id: "noauth",
        connectionName: "Public",
        isActive: true,
        accessToken: "public",
        providerSpecificData: {
          connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
          connectionProxyUrl: resolvedProxy.connectionProxyUrl,
          connectionNoProxy: resolvedProxy.connectionNoProxy,
          connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
          vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
          strictProxy: resolvedProxy.strictProxy === true,
        },
      };
    }

    const connections = await getProviderConnections({ provider: providerId, isActive: true });
    log.debug("AUTH", `${provider} | total connections: ${connections.length}, excludeIds: ${excludeSet.size > 0 ? [...excludeSet].join(",") : "none"}, model: ${model || "any"}`);

    if (connections.length === 0) {
      log.warn("AUTH", `No credentials for ${provider}`);
      return null;
    }

    const isAntigravity = providerId === "antigravity";
    const antigravityQuotaCache = isAntigravity && model ? getAntigravityQuotaCache() : null;

    const availableConnections = connections.filter(c => {
      if (excludeSet.has(c.id)) return false;
      if (isModelLockActive(c, model)) return false;
      const enabled = c.providerSpecificData?.enabledModels;
      if (providerId === "codex" && Array.isArray(enabled) && enabled.length && requestedModel && !enabled.includes(requestedModel)) return false;
      if (isAntigravity && model && antigravityQuotaCache) {
        const connQuotas = antigravityQuotaCache.get(c.id);
        const quota = getAntigravityModelQuota(connQuotas, model) || connQuotas?.[model];
        if (quota && quota.remainingPercentage <= 0 && quota.resetAt && new Date(quota.resetAt).getTime() > Date.now()) {
          const account = c.id?.slice(0, 8) || "unknown";
          log.info("AG_QUOTA", `${account} | CACHE_BLOCK ${model} — skip upstream until ${quota.resetAt}`);
          return false;
        }
      }
      return true;
    });

    const requestedBaseUrl = typeof options?.preferredBaseUrl === "string"
      ? options.preferredBaseUrl.trim()
      : "";
    let preferredBaseUrl = requestedBaseUrl;
    if (!preferredBaseUrl && (
      isOpenAICompatibleProvider(providerId)
      || isAnthropicCompatibleProvider(providerId)
      || isCustomEmbeddingProvider(providerId)
    )) {
      const scopedNode = await getProviderNodeById(providerId).catch(() => null);
      preferredBaseUrl = String(scopedNode?.baseUrl || (Array.isArray(scopedNode?.baseUrls) ? scopedNode.baseUrls[0] : "") || "").trim();
    }
    let endpointScoped = availableConnections;
    if (preferredBaseUrl) {
      const endpointKey = (value) => {
        let key = String(value ?? "").trim().toLowerCase().replace(/\/+$/, "");
        key = key.replace(/\/(chat\/completions|completions|messages|responses|embeddings)$/, "");
        return key.replace(/\/v1$/, "");
      };
      const wanted = endpointKey(preferredBaseUrl);
      const matching = availableConnections.filter((c) => {
        const current = typeof c.providerSpecificData?.baseUrl === "string"
          ? c.providerSpecificData.baseUrl
          : "";
        return endpointKey(current) === wanted;
      });
      endpointScoped = matching;
      if (matching.length > 0) {
        log.debug("AUTH", `${provider} | endpoint-scoped to ${preferredBaseUrl} (${matching.length} connection(s))`);
      } else {
        const endpointConnections = connections.filter((c) => {
          const current = typeof c.providerSpecificData?.baseUrl === "string"
            ? c.providerSpecificData.baseUrl
            : "";
          return endpointKey(current) === wanted;
        });
        const lockedForEndpoint = endpointConnections.filter((c) => isModelLockActive(c, model));
        if (lockedForEndpoint.length > 0) {
          const expiries = lockedForEndpoint.map((c) => getEarliestModelLockUntil(c)).filter(Boolean);
          const earliest = expiries.sort()[0] || null;
          log.warn("AUTH", `${provider} | endpoint ${preferredBaseUrl} has ${lockedForEndpoint.length} locked key(s) (${formatRetryAfter(earliest)})`);
          return {
            allRateLimited: true,
            retryAfter: earliest,
            retryAfterHuman: formatRetryAfter(earliest),
            lastError: lockedForEndpoint[0]?.lastError || "All keys for this endpoint are temporarily unavailable",
            lastErrorCode: lockedForEndpoint[0]?.errorCode || null,
          };
        }
        log.warn("AUTH", `${provider} | no available connection owns endpoint ${preferredBaseUrl}`);
      }
    }

    if (preferredBaseUrl && endpointScoped.length === 0) {
      return {
        allRateLimited: false,
        endpointUnavailable: true,
        endpointBaseUrl: preferredBaseUrl,
        lastError: `No API key is configured for endpoint ${preferredBaseUrl}. Add a key for this endpoint in the provider settings.`,
      };
    }

    log.debug("AUTH", `${provider} | available: ${availableConnections.length}/${connections.length}`);
    connections.forEach(c => {
      const excluded = excludeSet.has(c.id);
      const locked = isModelLockActive(c, model);
      if (excluded || locked) {
        const lockUntil = getEarliestModelLockUntil(c);
        log.debug("AUTH", `  → ${c.id?.slice(0, 8)} | ${excluded ? "excluded" : ""} ${locked ? `modelLocked(${model}) until ${lockUntil}` : ""}`);
      }
    });

    if (availableConnections.length === 0) {
      if (preferredBaseUrl && endpointScoped.length === 0) {
        log.warn("AUTH", `${provider} | no connection configured for endpoint ${preferredBaseUrl}`);
        return {
          allRateLimited: false,
          endpointUnavailable: true,
          endpointBaseUrl: preferredBaseUrl,
          lastError: `No API key is configured for endpoint ${preferredBaseUrl}. Add a key for this endpoint in the provider settings.`,
        };
      }
      const lockedConns = connections.filter(c => isModelLockActive(c, model));
      const expiries = lockedConns.map(c => getEarliestModelLockUntil(c)).filter(Boolean);
      if (isAntigravity && model && antigravityQuotaCache) {
        connections.forEach((c) => {
          const connQuotas = antigravityQuotaCache.get(c.id);
          const quota = getAntigravityModelQuota(connQuotas, model) || connQuotas?.[model];
          const resetAt = quota?.resetAt;
          if (resetAt && new Date(resetAt).getTime() > Date.now()) expiries.push(resetAt);
        });
      }
      const earliest = expiries.sort()[0] || null;
      if (earliest) {
        const earliestConn = lockedConns[0];
        log.warn("AUTH", `${provider} | all ${connections.length} accounts locked for ${model || "all"} (${formatRetryAfter(earliest)}) | lastError=${earliestConn?.lastError?.slice(0, 50)}`);
        return {
          allRateLimited: true,
          retryAfter: earliest,
          retryAfterHuman: formatRetryAfter(earliest),
          lastError: earliestConn?.lastError || null,
          lastErrorCode: earliestConn?.errorCode || null
        };
      }
      log.warn("AUTH", `${provider} | all ${connections.length} accounts unavailable`);
      return null;
    }

    const settings = await getSettings();
    const providerOverride = (settings.providerStrategies || {})[providerId] || {};
    const strategy = providerOverride.fallbackStrategy || settings.fallbackStrategy || "fill-first";

    let selectionPool = endpointScoped;
    if (providerId === "kiro") {
      const usable = endpointScoped.filter((c) => !getKiroRefreshRejection(c));
      if (usable.length) selectionPool = usable;
    }

    let connection;
    if (preferredConnectionId) {
      connection = selectionPool.find((c) => c.id === preferredConnectionId);
      if (connection) {
        log.info("AUTH", `${provider} | pinned to ${connection.id?.slice(0, 8)} (${connection.name || connection.email || "unnamed"})`);
      }
    }
    if (connection) {
    } else if (strategy === "round-robin") {
      const stickyLimit = providerOverride.stickyRoundRobinLimit || settings.stickyRoundRobinLimit || 3;

      const byRecency = [...selectionPool].sort((a, b) => {
        if (!a.lastUsedAt && !b.lastUsedAt) return (a.priority || 999) - (b.priority || 999);
        if (!a.lastUsedAt) return 1;
        if (!b.lastUsedAt) return -1;
        return new Date(b.lastUsedAt) - new Date(a.lastUsedAt);
      });

      const current = byRecency[0];
      const currentCount = current?.consecutiveUseCount || 0;

      if (current && current.lastUsedAt && currentCount < stickyLimit) {
        connection = current;
        await updateProviderConnection(connection.id, {
          lastUsedAt: new Date().toISOString(),
          consecutiveUseCount: (connection.consecutiveUseCount || 0) + 1
        });
      } else {
        const sortedByOldest = [...selectionPool].sort((a, b) => {
          if (!a.lastUsedAt && !b.lastUsedAt) return (a.priority || 999) - (b.priority || 999);
          if (!a.lastUsedAt) return -1;
          if (!b.lastUsedAt) return 1;
          return new Date(a.lastUsedAt) - new Date(b.lastUsedAt);
        });

        connection = sortedByOldest[0];

        await updateProviderConnection(connection.id, {
          lastUsedAt: new Date().toISOString(),
          consecutiveUseCount: 1
        });
      }
    } else {
      connection = selectionPool[0];
    }

    const resolvedProxy = await resolveConnectionProxyConfig(connection.providerSpecificData || {}, providerId);

    const node = isOpenAICompatibleProvider(provider) || isAnthropicCompatibleProvider(provider) || isCustomEmbeddingProvider(provider)
      ? await getProviderNodeById(provider).catch(() => null)
      : null;
    const nodeSystemPrompt = node?.systemPrompt || null;
    return {
      authType: connection.authType,
      apiKey: connection.apiKey,
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      idToken: connection.idToken,
      expiresAt: connection.expiresAt,
      expiresIn: connection.expiresIn,
      lastRefreshAt: connection.lastRefreshAt,
      projectId: connection.projectId,
      connectionName: connection.displayName || connection.name || connection.email || connection.id,
      copilotToken: connection.providerSpecificData?.copilotToken,
      providerSpecificData: {
        ...(connection.providerSpecificData || {}),
        systemPrompt: connection.providerSpecificData?.systemPrompt || nodeSystemPrompt,
        modelRateLimits: node?.modelRateLimits || connection.providerSpecificData?.modelRateLimits || null,
        connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
        connectionProxyUrl: resolvedProxy.connectionProxyUrl,
        connectionNoProxy: resolvedProxy.connectionNoProxy,
        connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
        vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
        strictProxy: resolvedProxy.strictProxy === true,
      },
      connectionId: connection.id,
      testStatus: connection.testStatus,
      lastError: connection.lastError,
      _connection: connection
    };
  } finally {
    if (resolveMutex) resolveMutex();
  }
}

export async function markAccountUnavailable(connectionId, status, errorText, provider = null, model = null, resetsAtMs = null) {
  if (!connectionId || connectionId === "noauth") return { shouldFallback: false, cooldownMs: 0 };
  if (resolveProviderId(provider) === "kiro" && isKiroSuspension(errorText)) {
    const deleted = await deleteProviderConnectionById(connectionId);
    const account = deleted?.displayName || deleted?.name || deleted?.email || connectionId.slice(0, 8);
    log.warn("AUTH", `${account} permanently deleted (Kiro user suspended) [${status}]`);
    runKiroSuspensionHook(connectionId);
    return { shouldFallback: true, cooldownMs: 0 };
  }
  const connections = await getProviderConnections({ provider });
  const conn = connections.find(c => c.id === connectionId);
  const backoffLevel = conn?.backoffLevel || 0;

  const githubResetAtMs = githubMonthlyResetMs(status, errorText, provider);
  const kiroResetAtMs = kiroLimitResetMs(status, errorText, provider);

  let shouldFallback, cooldownMs, newBackoffLevel;
  if (kiroResetAtMs) {
    shouldFallback = true;
    cooldownMs = kiroResetAtMs - Date.now();
    newBackoffLevel = 0;
    const account = conn?.displayName || conn?.name || conn?.email || connectionId.slice(0, 8);
    log.warn("AUTH", `${account} Kiro quota exhausted (${status}) — off until ${new Date(kiroResetAtMs).toISOString()}`);
    runKiroSuspensionHook(connectionId);
  } else if (githubResetAtMs) {
    shouldFallback = true;
    cooldownMs = githubResetAtMs - Date.now();
    newBackoffLevel = 0;
  } else if (resetsAtMs && resetsAtMs > Date.now()) {
    shouldFallback = true;
    cooldownMs = Math.min(resetsAtMs - Date.now(), MAX_RATE_LIMIT_COOLDOWN_MS);
    newBackoffLevel = 0;
  } else {
    ({ shouldFallback, cooldownMs, newBackoffLevel } = checkFallbackError(status, errorText, backoffLevel, resolveProviderId(provider)));
  }
  if (!shouldFallback) return { shouldFallback: false, cooldownMs: 0 };

  const reason = typeof errorText === "string" ? errorText.slice(0, 200) : "Provider error";
  const accountScoped = permanentBanResetMs(status, errorText) ? true
    : isAccountScopedStatus(status) || ACCOUNT_WIDE_LIMIT_WORDING.test(String(errorText || ""));
  const modelScopedShedding = MODEL_SCOPED_SHEDDING_WORDING.test(String(errorText || ""));
  const lockUpdate = buildModelLockUpdate(githubResetAtMs || kiroResetAtMs || (accountScoped && !modelScopedShedding) ? null : model, cooldownMs);

  const deactivateAtMs = permanentBanResetMs(status, errorText);
  const shouldDelete = deactivateAtMs && resolveProviderId(provider) === "kiro";

  if (shouldDelete) {
    const deleted = await deleteProviderConnectionById(connectionId);
    const connName = deleted?.displayName || deleted?.name || deleted?.email || connectionId.slice(0, 8);
    log.warn("AUTH", `${connName} PERMANENTLY DELETED (Kiro suspended) [${status}]: ${reason}`);
    console.error(`🗑️  DELETED: ${provider} [${status}]: ${reason}`);
    runKiroSuspensionHook(connectionId);
    return { shouldFallback: true, cooldownMs: 0 };
  }

  const patch = {
    ...lockUpdate,
    testStatus: "unavailable",
    lastError: reason,
    errorCode: status,
    lastErrorAt: new Date().toISOString(),
    backoffLevel: newBackoffLevel ?? backoffLevel,
  };
  if (deactivateAtMs) {
    patch.isActive = false;
    patch.rateLimitedUntil = new Date(deactivateAtMs).toISOString();
    patch.deactivatedReason = reason;
  }
  if (kiroResetAtMs) {
    patch.isActive = false;
    patch.rateLimitedUntil = new Date(kiroResetAtMs).toISOString();
    patch[KIRO_LIMIT_REACTIVATION_FIELD] = new Date(kiroResetAtMs).toISOString();
    patch.deactivatedReason = reason;
  }

  const keepRefreshReason =
    (Number(status) === 401 || Number(status) === 403) &&
    typeof conn?.lastError === "string" &&
    conn.lastError.startsWith(REFRESH_REJECTED_PREFIX);
  if (keepRefreshReason) patch.lastError = conn.lastError;

  await updateProviderConnection(connectionId, patch);

  const lockKey = Object.keys(lockUpdate)[0];
  const connName = conn?.displayName || conn?.name || conn?.email || connectionId.slice(0, 8);
  log.warn("AUTH", `${connName} locked ${lockKey} for ${Math.round(cooldownMs / 1000)}s [${status}]${deactivateAtMs ? " | DEACTIVATED (banned)" : ""}${kiroResetAtMs ? " | OFF (Kiro limit, auto-on in 24h)" : ""}`);

  if (provider && status && reason) {
    console.error(`❌ ${provider} [${status}]: ${reason}`);
  }

  return { shouldFallback: true, cooldownMs };
}

export async function clearAccountError(connectionId, currentConnection, model = null) {
  if (!connectionId || connectionId === "noauth") return;
  const conn = currentConnection._connection || currentConnection;
  if (conn?.isActive === false) return;
  const now = Date.now();
  const allLockKeys = Object.keys(conn).filter(k => k.startsWith("modelLock_"));

  const previousTestStatus = conn.testStatus;

  if (!conn.testStatus && !conn.lastError && allLockKeys.length === 0) return;

  const keysToClear = allLockKeys.filter(k => {
    if (model && k === `modelLock_${model}`) return true;
    if (model && k === "modelLock___all") return true;
    const expiry = conn[k];
    return expiry && new Date(expiry).getTime() <= now;
  });

  const remainingActiveLocks = allLockKeys.filter(k => {
    if (keysToClear.includes(k)) return false;
    const expiry = conn[k];
    return expiry && new Date(expiry).getTime() > now;
  });

  const clearObj = Object.fromEntries(keysToClear.map(k => [k, null]));

  if (remainingActiveLocks.length === 0 && previousTestStatus && previousTestStatus !== "active") {
    Object.assign(clearObj, {
      testStatus: "active",
      lastError: null,
      errorCode: null,
      lastErrorAt: null,
      backoffLevel: 0
    });
  }

  if (Object.keys(clearObj).length === 0) return;

  await updateProviderConnection(connectionId, clearObj);
}

export function extractApiKey(request) {
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }

  const xApiKey = request.headers.get("x-api-key");
  if (xApiKey) {
    return xApiKey;
  }

  return null;
}

export async function isValidApiKey(apiKey) {
  if (!apiKey) return false;
  return await validateApiKey(apiKey);
}
