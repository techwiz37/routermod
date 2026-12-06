import { getModelAliases, getCustomModels, getModelNames, getComboByName, getProviderNodes, getProviderConnections, getSettings } from "@/lib/localDb";
import { parseModel as parseModelCore, resolveModelAliasFromMap, getModelInfoCore } from "open-sse/services/model.js";
import REGISTRY from "open-sse/providers/registry/index.js";
import { publicModelId } from "@/shared/utils/publicModelId.js";
import { upstreamModelId } from "@/shared/utils/upstreamModelId.js";

const LOCAL_PROVIDER_ALIASES = {
  xmtp: "xiaomi-tokenplan",
  "xiaomi-tokenplan": "xiaomi-tokenplan",
};

const RESERVED_PROVIDER_PREFIXES = new Set(Object.keys(LOCAL_PROVIDER_ALIASES));
const PROVIDER_ID_BY_ALIAS = new Map();
for (const entry of REGISTRY) {
  RESERVED_PROVIDER_PREFIXES.add(entry.id);
  PROVIDER_ID_BY_ALIAS.set(entry.id, entry.id);
  if (entry.alias) RESERVED_PROVIDER_PREFIXES.add(entry.alias);
  if (entry.alias) PROVIDER_ID_BY_ALIAS.set(entry.alias, entry.id);
  if (entry.uiAlias) {
    RESERVED_PROVIDER_PREFIXES.add(entry.uiAlias);
    PROVIDER_ID_BY_ALIAS.set(entry.uiAlias, entry.id);
  }
  for (const alias of entry.aliases || []) RESERVED_PROVIDER_PREFIXES.add(alias);
  for (const alias of entry.aliases || []) PROVIDER_ID_BY_ALIAS.set(alias, entry.id);
}

function canonicalProviderId(provider) {
  return LOCAL_PROVIDER_ALIASES[provider] || PROVIDER_ID_BY_ALIAS.get(provider) || provider;
}

export function parseModel(modelStr) {
  const parsed = parseModelCore(modelStr);
  if (parsed?.providerAlias && LOCAL_PROVIDER_ALIASES[parsed.providerAlias]) {
    return { ...parsed, provider: LOCAL_PROVIDER_ALIASES[parsed.providerAlias] };
  }
  return parsed;
}

export async function resolveModelAlias(alias) {
  const aliases = await getModelAliases();
  return resolveModelAliasFromMap(alias, aliases);
}

export async function getModelInfo(modelStr) {
  const info = await resolveModelInfo(modelStr);
  if (!info?.provider) return info;
  const [nodes, settings, connections] = await Promise.all([
    getProviderNodes(), getSettings(), getProviderConnections(),
  ]);
  const prefixes = settings?.providerPrefixes || {};
  const node = nodes.find((entry) => entry.id === info.provider || entry.prefix === info.provider);
  const provider = canonicalProviderId(node?.id || Object.keys(prefixes).find((key) => prefixes[key] === info.provider) || info.provider);
  const ownedPrefixes = [node?.prefix, prefixes[provider], ...connections
    .filter((entry) => entry.provider === provider)
    .flatMap((entry) => [entry.providerSpecificData?.customAlias, entry.providerSpecificData?.prefix])];
  return { ...info, provider, model: upstreamModelId(info.model, ownedPrefixes) };
}

async function resolveModelInfo(modelStr) {
  const parsed = parseModel(modelStr);

  try {
    const aliases = await getModelAliases();
    if (aliases[modelStr]) {
      const target = parseModelCore(aliases[modelStr]);
      return { provider: target.provider, model: target.model };
    }
    const customModels = await getCustomModels();
    const modelNames = await getModelNames();
    const requestedProvider = parsed.providerAlias || "";
    const requestedModel = String(parsed.model || "");
    const aliasedTarget = aliases[requestedModel];
    if (parsed.isAlias && aliasedTarget) {
      return getModelInfoCore(requestedModel, aliases);
    }
    const fullAliasTarget = Object.values(aliases).find((value) =>
      value === `${requestedProvider}/${requestedModel}`
    );
    if (fullAliasTarget) {
      const target = parseModelCore(fullAliasTarget);
      if (target?.provider && target?.model) {
        return { provider: target.provider, model: target.model };
      }
    }
    const providerNodes = await getProviderNodes();
    const settings = await getSettings();
    const prefixes = settings?.providerPrefixes || {};
    const publicPrefixToProvider = new Map();
    for (const [providerId, prefix] of Object.entries(prefixes)) {
      if (prefix) publicPrefixToProvider.set(String(prefix), providerId);
    }
    for (const node of providerNodes) {
      if (node?.id && node?.prefix) publicPrefixToProvider.set(String(node.prefix), node.id);
    }
    const customMatchesProvider = (entry) => {
      const node = providerNodes.find((candidate) => candidate.id === entry.providerAlias);
      const publicProvider = node?.prefix || prefixes[entry.providerAlias] || entry.providerAlias;
      return entry.providerAlias === requestedProvider
        || publicProvider === requestedProvider
        || entry.providerAlias === parsed.provider;
    };
    // A model id is an exact address; a display name is only a label. When a
    // mirror reuses another model's public name (e.g. a "free" endpoint), the
    // literal id must win so requests do not silently change upstream.
    const customExact = customModels.find((entry) =>
      entry?.providerAlias && entry?.id
      && entry.id === requestedModel
      && customMatchesProvider(entry)
    );
    if (customExact) return {
      provider: canonicalProviderId(customExact.providerAlias),
      model: customExact.id,
      ...(customExact.baseUrl ? { baseUrl: customExact.baseUrl } : {}),
    };
    const publicCustomMatches = customModels.filter((entry) => {
      if (!entry?.providerAlias || !entry?.id) return false;
      const node = providerNodes.find((candidate) => candidate.id === entry.providerAlias);
      const prefix = node?.prefix || prefixes[entry.providerAlias] || entry.providerAlias;
      const name = modelNames[`${prefix}/${entry.id}`]
        || modelNames[`${entry.providerAlias}/${entry.id}`] || entry.name;
      return publicModelId(prefix, entry.id, name) === modelStr;
    });
    // Several endpoints can expose the same public model name (for example a
    // "free" mirror of an upstream model). Prefer the entry whose id matches
    // the requested model so the request does not silently land on a mirror
    // that needs different credentials.
    const publicCustom = publicCustomMatches.find((entry) => {
      if (entry.id !== requestedModel) return false;
      const node = providerNodes.find((candidate) => candidate.id === entry.providerAlias);
      const prefix = node?.prefix || prefixes[entry.providerAlias] || entry.providerAlias;
      return prefix === requestedProvider || entry.providerAlias === requestedProvider;
    }) || publicCustomMatches[0];
    if (publicCustom) return {
      provider: canonicalProviderId(publicCustom.providerAlias),
      model: publicCustom.id,
      ...(publicCustom.baseUrl ? { baseUrl: publicCustom.baseUrl } : {}),
    };
    const custom = customModels.find((entry) => {
      if (!entry?.providerAlias || !entry?.id) return false;
      const node = providerNodes.find((candidate) => candidate.id === entry.providerAlias);
      const publicProvider = node?.prefix || entry.providerAlias;
      if (
        entry.providerAlias !== requestedProvider
        && entry.providerAlias !== parsed.provider
        && publicProvider !== requestedProvider
      ) return false;
      return entry.id === requestedModel || entry.name === requestedModel;
    });
    if (custom) return {
      provider: canonicalProviderId(custom.providerAlias),
      model: custom.id,
      ...(custom.baseUrl ? { baseUrl: custom.baseUrl } : {}),
    };
    const requestedCanonicalProvider = publicPrefixToProvider.get(requestedProvider) || requestedProvider;
    const namedModel = Object.entries(modelNames).find(([key, name]) => {
      const slash = key.indexOf("/");
      if (slash <= 0 || name !== requestedModel) return false;
      const keyProvider = key.slice(0, slash);
      if (keyProvider === requestedProvider) return true;
      return (publicPrefixToProvider.get(keyProvider) || keyProvider) === requestedCanonicalProvider;
    });
    if (namedModel) {
      const slash = namedModel[0].indexOf("/");
      const keyProvider = namedModel[0].slice(0, slash);
      return {
        provider: canonicalProviderId(publicPrefixToProvider.get(keyProvider) || keyProvider),
        model: namedModel[0].slice(slash + 1),
      };
    }
  } catch (e) {
    console.log("getModelInfo: failed to resolve custom model name:", e);
  }

  if (!parsed.isAlias) {
    try {
      const settings = await getSettings();
      const prefixes = settings.providerPrefixes || {};
      const overriddenProvider = Object.keys(prefixes).find(
        (k) => prefixes[k] === parsed.providerAlias,
      );
      if (overriddenProvider) {
        return { provider: overriddenProvider, model: parsed.model };
      }
    } catch (e) {
      console.log("getModelInfo: failed to read provider prefixes:", e);
    }
    if (!RESERVED_PROVIDER_PREFIXES.has(parsed.providerAlias)) {
      const openaiNodes = await getProviderNodes({ type: "openai-compatible" });
      const matchedOpenAI = openaiNodes.find((node) => node.prefix === parsed.providerAlias);
      if (matchedOpenAI) {
        return { provider: matchedOpenAI.id, model: parsed.model };
      }

      const anthropicNodes = await getProviderNodes({ type: "anthropic-compatible" });
      const matchedAnthropic = anthropicNodes.find((node) => node.prefix === parsed.providerAlias);
      if (matchedAnthropic) {
        return { provider: matchedAnthropic.id, model: parsed.model };
      }

      const embeddingNodes = await getProviderNodes({ type: "custom-embedding" });
      const matchedEmbedding = embeddingNodes.find((node) => node.prefix === parsed.providerAlias);
      if (matchedEmbedding) {
        return { provider: matchedEmbedding.id, model: parsed.model };
      }
    }
    return {
      provider: parsed.provider,
      model: parsed.model
    };
  }

  const combo = await getComboByName(parsed.model);
  if (combo) {
    return { provider: null, model: parsed.model };
  }

  return fallbackToClaudeOAuth(await getModelInfoCore(modelStr, getModelAliases));
}

export async function getComboModels(modelStr) {
  if (modelStr.includes("/")) return null;

  const combo = await getComboByName(modelStr);
  if (combo && combo.models && combo.models.length > 0) {
    return combo.models;
  }
  return null;
}

async function fallbackToClaudeOAuth(info) {
  if (info?.provider !== "anthropic") return info;
  const hasActive = async (provider) =>
    (await getProviderConnections({ provider, isActive: true })).length > 0;
  if (await hasActive("anthropic")) return info;
  if (!(await hasActive("claude"))) return info;
  return { ...info, provider: "claude" };
}
