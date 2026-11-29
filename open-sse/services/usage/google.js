
import { CLIENT_METADATA } from "../../config/appConstants.js";
import { ANTIGRAVITY_IDE_USER_AGENT, ANTIGRAVITY_IDE_VERSION, ANTIGRAVITY_OAUTH_CLIENT } from "../../providers/shared.js";
import { U, parseResetTime, normalizeCloudCodeProjectId, fetchWithTimeout } from "./shared.js";
import { fetchAntigravityWeeklyQuota } from "./antigravity-weekly.js";

const ANTIGRAVITY_CONFIG = {
  ...U("antigravity"),
  ...ANTIGRAVITY_OAUTH_CLIENT,
  userAgent: ANTIGRAVITY_IDE_USER_AGENT,
};

export async function getGeminiUsage(accessToken, providerSpecificData, proxyOptions = null) {
  if (!accessToken) {
    return { plan: "Free", message: "Gemini CLI access token not available." };
  }

  try {
    let projectId = normalizeCloudCodeProjectId(providerSpecificData?.projectId);
    let plan = "Free";

    if (!projectId) {
      const subInfo = await getGeminiSubscriptionInfo(accessToken, proxyOptions);
      projectId = normalizeCloudCodeProjectId(subInfo?.cloudaicompanionProject);
      plan = subInfo?.currentTier?.name || plan;
    }

    if (!projectId) {
      return {
        plan,
        message: "Gemini CLI project ID not available. Reconnect Gemini CLI, or configure a Google Cloud project with Gemini Code Assist access before checking quota.",
      };
    }

    const response = await fetchWithTimeout(
      U("gemini-cli").quotaUrl,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ project: projectId }),
      },
      10000,
      proxyOptions
    );

    if (!response.ok) {
      return { plan, message: `Gemini CLI quota error (${response.status}).` };
    }

    const data = await response.json();
    const quotas = {};

    if (Array.isArray(data.buckets)) {
      for (const bucket of data.buckets) {
        if (!bucket.modelId || bucket.remainingFraction == null) continue;

        const remainingFraction = Number(bucket.remainingFraction) || 0;
        const total = 1000;
        const remaining = Math.round(total * remainingFraction);
        const used = Math.max(0, total - remaining);

        quotas[bucket.modelId] = {
          used,
          total,
          resetAt: parseResetTime(bucket.resetTime),
          remainingPercentage: remainingFraction * 100,
          unlimited: false,
        };
      }
    }

    return { plan, quotas };
  } catch (error) {
    return { message: `Gemini CLI error: ${error.message}` };
  }
}

async function getGeminiSubscriptionInfo(accessToken, proxyOptions = null) {
  try {
    const response = await fetchWithTimeout(
      U("gemini-cli").loadCodeAssistUrl,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ metadata: CLIENT_METADATA }),
      },
      10000,
      proxyOptions
    );
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export async function getAntigravityUsage(accessToken, providerSpecificData, proxyOptions = null) {
  try {
    const subscriptionInfo = await getAntigravitySubscriptionInfo(accessToken, proxyOptions);
    const projectId = normalizeCloudCodeProjectId(subscriptionInfo?.cloudaicompanionProject)
      || normalizeCloudCodeProjectId(providerSpecificData?.projectId);

    const response = await fetchWithTimeout(ANTIGRAVITY_CONFIG.quotaApiUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "User-Agent": ANTIGRAVITY_CONFIG.userAgent,
        "Content-Type": "application/json",
        "X-Client-Name": "antigravity",
        "X-Client-Version": ANTIGRAVITY_IDE_VERSION,
      },
      body: JSON.stringify({
        ...(projectId ? { project: projectId } : {})
      }),
    }, 10000, proxyOptions);

    if (response.status === 403) {
      return {
        message: "Antigravity quota API access forbidden. Chat may still work.",
        quotas: {}
      };
    }

    if (response.status === 401) {
      return {
        message: "Antigravity quota API authentication expired. Chat may still work.",
        quotas: {}
      };
    }

    if (!response.ok) {
      throw new Error(`Antigravity API error: ${response.status}`);
    }

    const data = await response.json();
    const quotas = {};

    const paidTierId = subscriptionInfo?.paidTier?.id;
    const isFreeTier = !paidTierId || paidTierId === "free-tier";

    if (!isFreeTier && data.models) {
      for (const [modelKey, info] of Object.entries(data.models)) {
        if (!info.quotaInfo) {
          continue;
        }

        if (info.isInternal) {
          continue;
        }

        const rawRemainingFraction = info.quotaInfo.remainingFraction;
        if (rawRemainingFraction == null || rawRemainingFraction === "" || typeof rawRemainingFraction === "boolean") continue;
        const remainingFraction = Number(rawRemainingFraction);
        if (!Number.isFinite(remainingFraction) || remainingFraction < 0 || remainingFraction > 1) continue;
        const remainingPercentage = remainingFraction * 100;

        const total = 1000;
        const remaining = Math.round(total * remainingFraction);
        const used = total - remaining;

        quotas[modelKey] = {
          used,
          total,
          resetAt: parseResetTime(info.quotaInfo.resetTime),
          remainingPercentage,
          unlimited: false,
          displayName: info.displayName || modelKey,
        };
      }

      const flashTiered = quotas["gemini-3.8-flash-tiered"];
      if (flashTiered) {
        for (const m of [
          "gemini-3.8-flash", "gemini-3.8-flash-high", "gemini-3.8-flash-medium", "gemini-3.8-flash-low",
          "gemini-3.7-flash", "gemini-3.7-flash-high", "gemini-3.7-flash-medium", "gemini-3.7-flash-low",
          "gemini-3.6-flash", "gemini-3.6-flash-high", "gemini-3.6-flash-medium", "gemini-3.6-flash-low",
        ]) {
          if (!quotas[m]) quotas[m] = { ...flashTiered, displayName: m };
        }
      }
      const sonnetTiered = quotas["claude-sonnet-4-6"];
      if (sonnetTiered) {
        for (const m of ["claude-sonnet-5-5", "claude-sonnet-5-5-high", "claude-sonnet-5-5-medium", "claude-sonnet-5-5-low"]) {
          if (!quotas[m]) quotas[m] = { ...sonnetTiered, displayName: m };
        }
      }
      const opusTiered = quotas["claude-opus-4-6-thinking"];
      if (opusTiered) {
        for (const m of ["claude-opus-5-5", "claude-opus-5-5-high", "claude-opus-5-5-medium", "claude-opus-5-5-low"]) {
          if (!quotas[m]) quotas[m] = { ...opusTiered, displayName: m };
        }
      }
      const agentTiered = quotas["gemini-3-flash-agent"];
      if (agentTiered) {
        for (const m of ["gemini-pro-agent", "gemini-3.1-pro-high", "gemini-3.1-pro-low"]) {
          if (!quotas[m]) quotas[m] = { ...agentTiered, displayName: m };
        }
      }
    }

    try {
      const weeklyQuotas = await fetchAntigravityWeeklyQuota(
        accessToken,
        projectId,
        proxyOptions
      );

      const entries = Object.entries(quotas);
      const argonModels = entries.filter(([k]) => k.startsWith("gemini-") && k.includes("argon"));
      const geminiModels = entries.filter(([k]) => k.startsWith("gemini-") && !k.includes("image") && !k.includes("argon"));
      const claudeModels = entries.filter(([k]) => k.startsWith("claude-"));

      if (weeklyQuotas.gemini_argon_session && argonModels.length > 0) {
        const allArgonExhausted = argonModels.every(([, q]) => (q.remainingPercentage ?? 0) === 0);
        if (allArgonExhausted && weeklyQuotas.gemini_argon_session.remainingPercentage > 0) {
          const maxResetAt = argonModels.reduce((max, [, q]) =>
            !max || (q.resetAt && new Date(q.resetAt) > new Date(max)) ? q.resetAt : max, null
          );
          weeklyQuotas.gemini_argon_session.used = weeklyQuotas.gemini_argon_session.total;
          weeklyQuotas.gemini_argon_session.remainingPercentage = 0;
          if (maxResetAt) {
            weeklyQuotas.gemini_argon_session.resetAt = maxResetAt;
          }
        }
      }

      if (weeklyQuotas.gemini_session && geminiModels.length > 0) {
        const allGeminiExhausted = geminiModels.every(([, q]) => (q.remainingPercentage ?? 0) === 0);
        if (allGeminiExhausted && weeklyQuotas.gemini_session.remainingPercentage > 0) {
          const maxResetAt = geminiModels.reduce((max, [, q]) =>
            !max || (q.resetAt && new Date(q.resetAt) > new Date(max)) ? q.resetAt : max, null
          );
          weeklyQuotas.gemini_session.used = weeklyQuotas.gemini_session.total;
          weeklyQuotas.gemini_session.remainingPercentage = 0;
          if (maxResetAt) {
            weeklyQuotas.gemini_session.resetAt = maxResetAt;
          }
        }
      }

      if (weeklyQuotas.claude_gpt_session && claudeModels.length > 0) {
        const allClaudeExhausted = claudeModels.every(([, q]) => (q.remainingPercentage ?? 0) === 0);
        if (allClaudeExhausted && weeklyQuotas.claude_gpt_session.remainingPercentage > 0) {
          const maxResetAt = claudeModels.reduce((max, [, q]) =>
            !max || (q.resetAt && new Date(q.resetAt) > new Date(max)) ? q.resetAt : max, null
          );
          weeklyQuotas.claude_gpt_session.used = weeklyQuotas.claude_gpt_session.total;
          weeklyQuotas.claude_gpt_session.remainingPercentage = 0;
          if (maxResetAt) {
            weeklyQuotas.claude_gpt_session.resetAt = maxResetAt;
          }
        }
      }

      Object.assign(quotas, weeklyQuotas);
    } catch {
    }

    if (Object.keys(quotas).length === 0 && data.models) {
      for (const [modelKey, info] of Object.entries(data.models)) {
        const fraction = info?.quotaInfo?.remainingFraction;
        if (info?.isInternal || fraction == null || fraction === "" || typeof fraction === "boolean") continue;
        const remainingFraction = Number(fraction);
        if (!Number.isFinite(remainingFraction) || remainingFraction < 0 || remainingFraction > 1) continue;
        quotas[modelKey] = {
          used: 1000 - Math.round(1000 * remainingFraction), total: 1000,
          resetAt: parseResetTime(info.quotaInfo.resetTime),
          remainingPercentage: remainingFraction * 100, unlimited: false,
          displayName: info.displayName || modelKey,
        };
      }
    }

    return {
      plan: subscriptionInfo?.currentTier?.name || "Unknown",
      quotas,
      subscriptionInfo,
      ...(Object.keys(quotas).length === 0 ? {
        message: "Antigravity returned no usable quota data. Refresh quota to retry. This does not mean the account has zero quota.",
      } : {}),
    };
  } catch (error) {
    console.error("[Antigravity Usage] Error:", error.message, error.cause);
    return { message: `Antigravity error: ${error.message}` };
  }
}

async function getAntigravitySubscriptionInfo(accessToken, proxyOptions = null) {
  try {
    const response = await fetchWithTimeout(ANTIGRAVITY_CONFIG.loadProjectApiUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "User-Agent": ANTIGRAVITY_CONFIG.userAgent,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ metadata: CLIENT_METADATA, mode: 1 }),
    }, 10000, proxyOptions);

    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    console.error("[Antigravity Subscription] Error:", error.message);
    return null;
  }
}
