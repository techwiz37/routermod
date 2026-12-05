
import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { parseResetTime, toFiniteNumber } from "./shared.js";

// FreePi exposes the same stats the CLI's /usage command and the
// freepi.ai/dashboard/usage page show: GET /me/stats with the account's own
// JWT (the token stored on the connection). Read-only, no dollar amounts —
// the free allowance is surfaced as whole display credits, matching FreePi's
// own dashboards.
const FREEPI_API = process.env.FREEPI_API_BASE_URL || "https://api.freepi.ai";

const LANES = {
  standard: "",
  fallback: " · slow lane",
  wait: " · waiting",
};

function planName(data) {
  const tier = typeof data.tier === "string" && data.tier ? data.tier : null;
  const lane = LANES[data.lane] || "";
  if (data.guest === true) return `FreePi (guest${lane})`;
  return `FreePi${tier ? ` (${tier}${lane})` : lane ? ` (${lane.trim().replace(/^· /, "")})` : ""}`;
}

export async function getFreepiUsage(accessToken = null, proxyOptions = null) {
  if (!accessToken || typeof accessToken !== "string" || !accessToken.trim()) {
    return { message: "FreePi token not available. Sign in to FreePi to view usage." };
  }

  try {
    const response = await proxyAwareFetch(
      `${FREEPI_API}/me/stats`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken.trim()}`,
          Accept: "application/json",
        },
      },
      proxyOptions,
    );

    if (response.status === 401 || response.status === 403) {
      return {
        plan: "FreePi",
        message: "FreePi authentication failed. Re-authorize the connection.",
      };
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        plan: "FreePi",
        message: `FreePi usage API error (${response.status})${errText ? `: ${errText.slice(0, 120)}` : ""}`,
      };
    }

    const data = await response.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return { message: "FreePi usage response was not JSON." };
    }

    const quotas = {};

    // Main quota: today's free allowance in whole display credits. Older
    // servers without the credit fields fall back to the USD cap/spent pair.
    const allowance = toFiniteNumber(data.allowance_credits, 0);
    const remaining = toFiniteNumber(data.remaining_credits_today, allowance);
    if (allowance > 0) {
      const used = Math.max(0, allowance - remaining);
      quotas["Free daily allowance"] = {
        used,
        limit: allowance,
        total: allowance,
        remainingPercentage: Math.max(0, Math.min(100, (used / allowance) * 100)),
        resetAt: parseResetTime(data.refill_at),
        unlimited: false,
      };
    } else {
      const cap = toFiniteNumber(data.cap_usd_today, 0);
      const spent = toFiniteNumber(data.spent_usd_today, 0);
      if (cap > 0) {
        quotas["Free daily allowance"] = {
          used: spent,
          limit: cap,
          total: cap,
          remainingPercentage: Math.max(0, Math.min(100, (spent / cap) * 100)),
          resetAt: null,
          unlimited: false,
        };
      }
    }

    // Purchased and granted balances never reset; shown only when non-zero.
    const purchased = toFiniteNumber(data.credit_credits, 0);
    if (purchased > 0) {
      quotas["Credits"] = {
        used: 0,
        limit: purchased,
        total: purchased,
        remainingPercentage: 100,
        resetAt: null,
        unlimited: false,
        isCreditBalance: true,
      };
    }

    const bonus = toFiniteNumber(data.bonus_wallet_credits ?? data.bonus_credits, 0);
    if (bonus > 0) {
      quotas["Bonus credits"] = {
        used: 0,
        limit: bonus,
        total: bonus,
        remainingPercentage: 100,
        resetAt: null,
        unlimited: false,
        isCreditBalance: true,
      };
    }

    const premium = toFiniteNumber(data.premium_credits, 0);
    if (premium > 0) {
      quotas["Premium credits"] = {
        used: 0,
        limit: premium,
        total: premium,
        remainingPercentage: 100,
        resetAt: parseResetTime(data.premium_expires_at),
        unlimited: false,
        isCreditBalance: true,
      };
    }

    if (Object.keys(quotas).length === 0) {
      return {
        plan: planName(data),
        message: "FreePi connected. No allowance data returned.",
      };
    }

    // FreePi meters flash-model traffic in counters, not credits —
    // remaining_credits_today stays full while these move in real time.
    const requests = toFiniteNumber(data.request_count_today, 0);
    const promptTokens = toFiniteNumber(data.prompt_tokens_today, 0);
    const completionTokens = toFiniteNumber(data.completion_tokens_today, 0);
    const activity = (requests > 0 || promptTokens > 0 || completionTokens > 0) ? {
      requests,
      promptTokens,
      completionTokens,
    } : null;

    return {
      plan: planName(data),
      quotas,
      activity,
    };
  } catch (error) {
    return { message: `FreePi error: ${error.message}` };
  }
}
