import { getProviderConnections, getSettings, getModelAliases, getCustomModels } from "@/lib/localDb";
import { getProviderNodes } from "@/lib/db/repos/nodesRepo.js";
import { getAdapter } from "@/lib/db/driver.js";
import { getPricing } from "@/lib/db/repos/pricingRepo.js";
import { getModelTestResults } from "@/lib/db/repos/modelTestRepo.js";
import { getCapabilitiesForModel } from "open-sse/providers/capabilities.js";
import { AI_PROVIDERS, getProviderAlias } from "@/shared/constants/providers";
import { PROVIDER_ID_TO_ALIAS } from "@/shared/constants/models";
import { getPricingForModel as resolvePricing } from "open-sse/providers/pricing.js";
import { buildModelsList } from "@/app/api/v1/models/route";

export const dynamic = "force-dynamic";

const TELEMETRY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DETAIL_SAMPLE_LIMIT = 2000;
const CATALOGUE_TTL_MS = 60_000;

// Building the catalogue fans out to provider model lists, which can take
// several seconds. The ping probe needs the same catalogue only to know which
// ids are LLMs, so a short shared cache keeps both fast.
let catalogueCache = { at: 0, payload: null };
let catalogueInFlight = null;
const KIND_CAPABILITIES = {
  image: { imageOutput: true },
  imageToText: { vision: true },
  tts: { audioOutput: true },
  stt: { audioInput: true },
  embedding: { tools: false },
};

function modelParts(modelId) {
  const value = String(modelId || "");
  const slash = value.indexOf("/");
  return slash > 0
    ? { alias: value.slice(0, slash), model: value.slice(slash + 1) }
    : { alias: "", model: value };
}

function emptyTelemetry() {
  return {
    total: 0,
    success: 0,
    durationTotal: 0,
    durationSamples: 0,
    durationOutput: 0,
    detailDuration: 0,
    detailSamples: 0,
    detailOutput: 0,
  };
}
function telemetryEntry(map, provider, model) {
  if (!provider || !model) return null;
  const key = `${provider}|${model}`;
  if (!map.has(key)) map.set(key, emptyTelemetry());
  return map.get(key);
}

async function loadTelemetry() {
  const map = new Map();
  try {
    const db = await getAdapter();
    const since = new Date(Date.now() - TELEMETRY_WINDOW_MS).toISOString();

    const usageRows = db.all(
      `SELECT provider, model,
        COUNT(*) AS total,
        SUM(CASE WHEN status NOT LIKE 'FAILED%' THEN 1 ELSE 0 END) AS success
       FROM usageHistory
       WHERE timestamp >= ? AND status <> 'PENDING'
       GROUP BY provider, model`,
      [since],
    );
    for (const row of usageRows || []) {
      const entry = telemetryEntry(map, row.provider, row.model);
      if (!entry) continue;
      entry.total += Number(row.total) || 0;
      entry.success += Number(row.success) || 0;
      const raw = modelParts(row.model).model;
      if (raw !== row.model) {
        const rawEntry = telemetryEntry(map, row.provider, raw);
        if (rawEntry) {
          rawEntry.total += Number(row.total) || 0;
          rawEntry.success += Number(row.success) || 0;
        }
      }
    }

    const lifecycleRows = db.all(
      `SELECT id, timestamp, provider, model, status, completionTokens
       FROM usageHistory
       WHERE timestamp >= ? AND (status = 'PENDING' OR completionTokens > 0)
       ORDER BY id ASC`,
      [since],
    );
    const pendingStart = new Map();
    for (const row of lifecycleRows || []) {
      const requestId = Number.isFinite(Number(row.id)) ? Number(row.id) : row.id;
      const key = `${row.provider}|${row.model}|${requestId}`;
      if (row.status === "PENDING") {
        pendingStart.set(key, row.timestamp);
        continue;
      }
      const startedAt = pendingStart.get(key);
      if (!startedAt) continue;
      pendingStart.delete(key);
      const duration = Date.parse(row.timestamp) - Date.parse(startedAt);
      if (!Number.isFinite(duration) || duration <= 0 || duration > 10 * 60 * 1000) continue;
      const output = Number(row.completionTokens) || 0;
      const entry = telemetryEntry(map, row.provider, row.model);
      if (!entry) continue;
      entry.durationTotal += duration;
      entry.durationSamples += 1;
      entry.durationOutput += output;
      const raw = modelParts(row.model).model;
      if (raw !== row.model) {
        const rawEntry = telemetryEntry(map, row.provider, raw);
        if (rawEntry) {
          rawEntry.durationTotal += duration;
          rawEntry.durationSamples += 1;
          rawEntry.durationOutput += output;
        }
      }
    }

    const detailRows = db.all(
      `SELECT provider, model, data FROM requestDetails
       WHERE timestamp >= ? AND status <> 'error'
       ORDER BY timestamp DESC LIMIT ?`,
      [since, DETAIL_SAMPLE_LIMIT],
    );
    for (const row of detailRows || []) {
      let data = {};
      try {
        data = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
      } catch {
        continue;
      }
      const total = Number(data?.latency?.total);
      const output = Number(data?.tokens?.completion_tokens ?? data?.tokens?.output_tokens) || 0;
      if (!Number.isFinite(total) || total <= 0) continue;
      const entry = telemetryEntry(map, row.provider, row.model);
      if (!entry) continue;
      entry.detailDuration += total;
      entry.detailSamples += 1;
      entry.detailOutput += output;
      const raw = modelParts(row.model).model;
      if (raw !== row.model) {
        const rawEntry = telemetryEntry(map, row.provider, raw);
        if (rawEntry) {
          rawEntry.detailDuration += total;
          rawEntry.detailSamples += 1;
          rawEntry.detailOutput += output;
        }
      }
    }
  } catch (error) {
    console.error("Could not load public model telemetry:", error);
  }
  return map;
}

function telemetryFor(map, model) {
  const alias = modelParts(model.id).alias;
  const raw = modelParts(model.id).model;
  const keys = [
    `${model.provider.id}|${model.id}`,
    `${model.provider.id}|${raw}`,
    alias ? `${alias}|${model.id}` : null,
    alias ? `${alias}|${raw}` : null,
  ].filter(Boolean);
  for (const key of keys) {
    const entry = map.get(key);
    if (entry) return entry;
  }
  return null;
}

function normalizePricing(pricing) {
  if (!pricing || typeof pricing !== "object") return null;
  const fields = ["input", "output", "cached"];
  const normalized = {};
  for (const field of fields) {
    const value = pricing[field];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      normalized[field] = value;
    }
  }
  return Object.keys(normalized).length > 0 ? normalized : null;
}

export async function GET() {
  if (catalogueCache.payload && Date.now() - catalogueCache.at < CATALOGUE_TTL_MS) {
    return Response.json(catalogueCache.payload, { headers: { "Cache-Control": "no-store, must-revalidate" } });
  }
  if (catalogueInFlight) {
    const payload = await catalogueInFlight;
    return Response.json(payload, { headers: { "Cache-Control": "no-store, must-revalidate" } });
  }
  catalogueInFlight = buildCatalogue();
  try {
    const payload = await catalogueInFlight;
    catalogueCache = { at: Date.now(), payload };
    return Response.json(payload, { headers: { "Cache-Control": "no-store, must-revalidate" } });
  } catch (error) {
    console.error("Could not load public model catalogue:", error);
    return Response.json({ error: "catalogue_unavailable" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  } finally {
    catalogueInFlight = null;
  }
}

async function buildCatalogue() {
  try {
    const [connections, settings, nodes, telemetry, pricingTable, testResults, modelAliases, customModels] = await Promise.all([
      getProviderConnections({ isActive: true }),
      getSettings(),
      getProviderNodes(),
      loadTelemetry(),
      getPricing().catch(() => ({})),
      getModelTestResults().catch(() => ({})),
      getModelAliases().catch(() => ({})),
      getCustomModels().catch(() => []),
    ]);
    // Custom models expose a public custom id (`name`) while the price is pinned
    // to the original upstream id (`id`), so renaming the custom id never loses
    // the price. Map public custom id -> original id.
    const originalIdByCustomId = new Map();
    for (const custom of customModels || []) {
      const original = String(custom?.id || "").trim();
      const name = String(custom?.name || "").trim();
      if (!original || !name) continue;
      if (!originalIdByCustomId.has(name)) originalIdByCustomId.set(name, original);
    }
    // Index every priced model name across providers, so an original id can
    // inherit its price even when it is priced under a different provider key.
    const pricingByModel = new Map();
    for (const [providerKey, models] of Object.entries(pricingTable || {})) {
      if (!models || typeof models !== "object") continue;
      for (const [modelName, entry] of Object.entries(models)) {
        if (!entry || typeof entry !== "object") continue;
        if (!pricingByModel.has(modelName)) pricingByModel.set(modelName, []);
        pricingByModel.get(modelName).push({ providerKey, entry });
      }
    }
    const providerPrefixes = settings?.providerPrefixes || {};
    const providerVisibility = settings?.providerVisibility || {};
    const isProviderPublic = (providerId) => !providerId || providerVisibility[providerId] !== false;
    const nodePrefixes = new Map(
      nodes.filter((node) => node?.id && node?.prefix)
        .map((node) => [node.id, String(node.prefix).trim()]),
    );
    const nodeNames = new Map(
      nodes.filter((node) => node?.id && node?.name)
        .map((node) => [node.id, String(node.name).trim()]),
    );
    const activeProviders = new Map();
    const activeAliases = new Set();
    const providerByAlias = new Map();

    for (const connection of connections) {
      const providerId = connection?.provider;
      if (!providerId) continue;
      if (!isProviderPublic(providerId)) continue;

      const staticAlias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
      const alias = String(connection.providerSpecificData?.customAlias
        || nodePrefixes.get(providerId)
        || connection.providerSpecificData?.prefix
        || providerPrefixes[providerId]
        || getProviderAlias(providerId)
        || staticAlias).trim();
      const provider = AI_PROVIDERS[providerId];
      if (!activeProviders.has(providerId)) {
        activeProviders.set(providerId, {
          id: providerId,
          name: nodeNames.get(providerId) || provider?.name || alias,
          alias,
        });
      }
      activeAliases.add(alias);
      providerByAlias.set(alias, providerId);
    }

    for (const [providerId, provider] of Object.entries(AI_PROVIDERS || {})) {
      if (!provider?.noAuth || provider.hidden || activeProviders.has(providerId)) continue;
      if (!isProviderPublic(providerId)) continue;
      const alias = String(providerPrefixes[providerId]
        || getProviderAlias(providerId)
        || PROVIDER_ID_TO_ALIAS[providerId]
        || providerId).trim();
      activeProviders.set(providerId, { id: providerId, name: provider.name || alias, alias });
      activeAliases.add(alias);
      providerByAlias.set(alias, providerId);
    }

    const models = await buildModelsList(
      ["llm", "image", "embedding", "tts", "stt", "video", "imageToText", "music", "webSearch", "webFetch"],
      { skipDynamicFetch: true, onlyActiveConnections: true, includeKind: true },
    );

    const testsByKey = {};
    for (const result of Object.values(testResults || {})) {
      if (!result?.model || !Number.isFinite(result.latencyMs)) continue;
      const parts = modelParts(result.model);
      const provider = parts.alias;
      if (!provider) continue;
      const existing = testsByKey[`${provider}|${parts.model}`];
      if (!existing || String(result.testedAt || "") > String(existing.testedAt || "")) {
        testsByKey[`${provider}|${parts.model}`] = result;
      }
    }

    const data = models
      .filter((model) => {
        if (!activeAliases.has(model.owned_by) || model.owned_by === "combo") return false;
        return providerByAlias.has(model.owned_by);
      })
      .map((model) => {
        const provider = activeProviders.get(providerByAlias.get(model.owned_by));
        if (!provider) return null;
        const alias = modelParts(model.id).alias;
        const raw = modelParts(model.id).model;
        // Pricing is pinned to the original model id: a custom id (model alias)
        // inherits the price of the upstream model it points to, so renaming or
        // re-aliasing never loses the price.
        const directPricing = normalizePricing(
          pricingTable?.[alias]?.[raw]
          || pricingTable?.[provider.id]?.[raw]
          || resolvePricing(alias, raw)
          || resolvePricing(provider.id, raw),
        );
        let pricing = directPricing;
        if (!pricing) {
          const target = modelAliases?.[model.id];
          if (typeof target === "string" && target.includes("/")) {
            const slashAt = target.indexOf("/");
            const targetAlias = target.slice(0, slashAt).trim();
            const targetRaw = target.slice(slashAt + 1).trim();
            if (targetAlias && targetRaw && !(targetAlias === alias && targetRaw === raw)) {
              pricing = normalizePricing(
                pricingTable?.[targetAlias]?.[targetRaw]
                || resolvePricing(targetAlias, targetRaw),
              );
            }
          }
        }
        if (!pricing) {
          // Custom model: inherit the price of the original upstream model.
          const originalId = originalIdByCustomId.get(model.id) || originalIdByCustomId.get(raw);
          if (originalId) {
            const nestedSlash = originalId.indexOf("/");
            const nestedAlias = nestedSlash > 0 ? originalId.slice(0, nestedSlash) : "";
            const originalRaw = nestedSlash > 0 ? originalId.slice(nestedSlash + 1) : originalId;
            const lookups = [];
            if (nestedAlias) lookups.push([nestedAlias, originalRaw]);
            lookups.push([alias, originalRaw], [provider.id, originalRaw], [alias, originalId], [provider.id, originalId]);
            for (const [providerKey, modelKey] of lookups) {
              pricing = normalizePricing(pricingTable?.[providerKey]?.[modelKey])
                || normalizePricing(resolvePricing(providerKey, modelKey));
              if (pricing) break;
            }
            // The original model may be priced under a different provider key
            // (e.g. renamed node prefix); prefer the closest provider match.
            if (!pricing) {
              const variants = [originalRaw];
              const bracket = originalRaw.match(/\[([^\]]+)\]/);
              if (bracket) {
                variants.push(originalRaw.replace(/\[([^\]]+)\]/g, "-$1"));
                variants.push(originalRaw.replace(/\[([^\]]+)\]/g, ""));
              }
              for (const variant of variants) {
                const hits = pricingByModel.get(variant);
                if (!hits?.length) continue;
                const rank = (providerKey) => (providerKey === nestedAlias ? 0 : providerKey === alias || providerKey === provider.id ? 1 : 2);
                hits.sort((a, b) => rank(a.providerKey) - rank(b.providerKey) || String(a.providerKey).localeCompare(String(b.providerKey)));
                pricing = normalizePricing(hits[0].entry);
                if (pricing) break;
              }
            }
          }
        }
        const entry = telemetryFor(telemetry, { ...model, provider });
        const test = testsByKey[`${provider.id}|${raw}`] || testsByKey[`${alias}|${raw}`] || null;
        const kind = model.kind || "llm";
        const resolvedCaps = { ...(KIND_CAPABILITIES[kind] || {}), ...(model.capabilities || {}) };
        // Explicit caps set on the custom model entry always win.
        const customEntryCaps = (customModels || []).find((entry) => {
          const name = String(entry?.name || "").trim();
          return name && (name === model.id || name === raw) && entry.caps && typeof entry.caps === "object";
        })?.caps;
        if (customEntryCaps) {
          for (const key of ["vision", "pdf", "audioInput", "videoInput", "imageOutput", "audioOutput", "search", "tools", "reasoning"]) {
            if (typeof customEntryCaps[key] === "boolean") resolvedCaps[key] = customEntryCaps[key];
          }
        }
        // Effective capabilities: a custom id pointing at another provider
        // alias inherits that provider's modality limits — the chain is only
        // as capable as its weakest hop (matches the routing-time check).
        const chainTarget = originalIdByCustomId.get(model.id)
          || originalIdByCustomId.get(raw)
          || modelAliases?.[model.id];
        if (typeof chainTarget === "string") {
          const chainSlash = chainTarget.indexOf("/");
          if (chainSlash > 0) {
            const upstreamCaps = getCapabilitiesForModel(chainTarget.slice(0, chainSlash), chainTarget.slice(chainSlash + 1));
            for (const modality of ["vision", "pdf", "audioInput", "videoInput"]) {
              if (upstreamCaps[modality] === false) resolvedCaps[modality] = false;
            }
          }
        }

        const total = entry?.total || 0;
        const successRate = total > 0
          ? Math.round(((entry.success / total) * 100) * 10) / 10
          : null;

        let latencyMs = null;
        let tps = null;
        let samples = 0;
        if (entry?.detailDuration > 0) {
          latencyMs = Math.round(entry.detailDuration / entry.detailSamples);
          tps = entry.detailDuration > 0
            ? Math.round((entry.detailOutput / (entry.detailDuration / 1000)) * 10) / 10
            : null;
          samples = entry.detailSamples;
        } else if (entry?.durationSamples > 0 && entry.durationTotal > 0) {
          latencyMs = Math.round(entry.durationTotal / entry.durationSamples);
          tps = Math.round((entry.durationOutput / (entry.durationTotal / 1000)) * 10) / 10;
          samples = entry.durationSamples;
        } else if (test && Number.isFinite(test.latencyMs)) {
          latencyMs = Math.round(test.latencyMs);
          samples = 1;
          if (Number.isFinite(test.tps) && test.tps > 0) tps = Math.round(test.tps * 10) / 10;
        }

        return {
          id: model.id,
          name: model.name || model.id,
          ...(typeof model.description === "string" && model.description.trim()
            ? { description: model.description.trim() }
            : {}),
          provider,
          kind,
          capabilities: Object.fromEntries([
            "vision", "reasoning", "tools", "imageOutput", "pdf",
            "audioInput", "videoInput", "audioOutput", "search",
          ].map((key) => [key, resolvedCaps?.[key] === true])),
          ...(Number.isFinite(model.context_length) ? { contextWindow: model.context_length } : {}),
          ...(Number.isFinite(model.max_completion_tokens) ? { maxOutput: model.max_completion_tokens } : {}),
          ...(pricing ? { pricing } : {}),
        ...(total > 0 || latencyMs != null
            ? {
                stats: {
                  ...(total > 0 ? { requests: total, successRate } : {}),
                  ...(total > 0 ? { successes: entry?.success || 0 } : {}),
                  ...(latencyMs != null ? { latencyMs } : {}),
                  ...(tps != null ? { tps } : {}),
                  ...(samples > 0 ? { samples } : {}),
                  ...(test?.testedAt ? { lastTestedAt: test.testedAt } : {}),
                },
              }
            : {}),
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.provider.name.localeCompare(b.provider.name) || a.name.localeCompare(b.name));

    return {
      models: data,
      providers: [...activeProviders.values()]
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  } catch (error) {
    console.error("Could not build public model catalogue:", error);
    throw error;
  }
}
