import { getApiKeyByKey, validateApiKey } from "@/lib/localDb";
import { getPricing } from "@/lib/db/repos/pricingRepo.js";
import { getProviderNodes } from "@/lib/db/repos/nodesRepo.js";
import { getSettings } from "@/lib/db/repos/settingsRepo.js";
import { PROVIDER_ID_TO_ALIAS } from "@/shared/constants/models";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store, must-revalidate",
};

function fail(status, message, code) {
  return Response.json(
    { error: { message, type: status === 401 ? "authentication_error" : "invalid_request_error", code } },
    { status, headers: HEADERS }
  );
}

function activeKeyRecord(record) {
  if (!record || record.isActive === false) return false;
  const expiry = record.effectiveExpiresAt || record.expiresAt;
  return !expiry || Date.parse(expiry) > Date.now();
}

function rateValue(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export async function GET(request) {
  const authorization = request.headers.get("authorization") || "";
  const key = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!key || !(await validateApiKey(key))) {
    return fail(401, "Invalid API key.", "invalid_api_key");
  }
  if (!activeKeyRecord(await getApiKeyByKey(key))) {
    return fail(401, "API key is inactive or expired.", "invalid_api_key");
  }

  try {
    const url = new URL(request.url);
    const modelFilter = (url.searchParams.get("model") || "").trim().toLowerCase();
    const providerFilter = (url.searchParams.get("provider") || "").trim().toLowerCase();

    const [pricing, nodes, settings] = await Promise.all([
      getPricing(),
      getProviderNodes().catch(() => []),
      getSettings().catch(() => ({})),
    ]);

    const nodePrefixes = new Map();
    for (const node of nodes || []) {
      if (node?.id && node?.prefix) nodePrefixes.set(node.id, String(node.prefix).trim());
    }
    const customPrefixes = settings?.providerPrefixes || {};
    const prefixFor = (provider) =>
      nodePrefixes.get(provider) || customPrefixes[provider] || PROVIDER_ID_TO_ALIAS[provider] || provider;

    const seen = new Set();
    const data = [];
    for (const [provider, models] of Object.entries(pricing || {})) {
      if (!models || typeof models !== "object") continue;
      const prefix = prefixFor(provider);
      if (providerFilter && prefix.toLowerCase() !== providerFilter && String(provider).toLowerCase() !== providerFilter) {
        continue;
      }
      for (const [model, rate] of Object.entries(models)) {
        if (!rate || typeof rate !== "object") continue;
        const id = `${prefix}/${model}`;
        if (modelFilter && !id.toLowerCase().includes(modelFilter) && String(model).toLowerCase() !== modelFilter) {
          continue;
        }
        if (seen.has(id)) continue;
        seen.add(id);
        const entry = {
          id,
          object: "model_pricing",
          provider: prefix,
          model,
          currency: "USD",
          unit: "per_1m_tokens",
          input: rateValue(rate.input),
          output: rateValue(rate.output),
          cached: rateValue(rate.cached),
        };
        const reasoning = rateValue(rate.reasoning);
        const cacheCreation = rateValue(rate.cache_creation);
        if (reasoning !== null) entry.reasoning = reasoning;
        if (cacheCreation !== null) entry.cache_creation = cacheCreation;
        data.push(entry);
      }
    }

    data.sort((a, b) => a.id.localeCompare(b.id));

    return Response.json(
      {
        object: "list",
        currency: "USD",
        unit: "per_1m_tokens",
        count: data.length,
        data,
      },
      { headers: HEADERS }
    );
  } catch (error) {
    console.log("Error fetching pricing:", error);
    return Response.json(
      { error: { message: "Failed to fetch pricing.", type: "server_error" } },
      { status: 500, headers: HEADERS }
    );
  }
}
