import { getProxyPoolById, getProxyPools } from "@/models";
import { getSettings } from "@/lib/localDb";

function normalizeString(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

const rotateState = new Map();

const idOf = (pool) => (typeof pool === "string" ? pool : pool?.id);
const exitIpOf = (pool) => (typeof pool === "string" ? "" : pool?.exitIp || "");

export function pickProxyPoolId(pools, strategy, providerId) {
  const list = (Array.isArray(pools) ? pools : []).filter(Boolean);
  if (list.length === 0) return null;
  if (list.length === 1) return idOf(list[0]);

  if (strategy === "round-robin") {
    const groups = new Map();
    for (const pool of list) {
      const key = exitIpOf(pool) || `pool:${idOf(pool)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(pool);
    }
    const keys = [...groups.keys()];
    const state = rotateState.get(providerId) || { groupIndex: -1, bucketIndex: 0, ip: "" };
    let groupIndex = (state.groupIndex + 1) % keys.length;
    if (keys.length > 1 && keys[groupIndex] === state.ip) {
      groupIndex = (groupIndex + 1) % keys.length;
    }
    const key = keys[groupIndex];
    const bucket = groups.get(key);
    const pick = bucket[state.bucketIndex % bucket.length];
    state.groupIndex = groupIndex;
    state.bucketIndex = (state.bucketIndex + 1) % bucket.length;
    state.ip = key;
    rotateState.set(providerId, state);
    return idOf(pick);
  }

  if (strategy === "random") {
    return idOf(list[Math.floor(Math.random() * list.length)]);
  }

  return idOf(list[0]);
}

function normalizeLegacyProxy(providerSpecificData = {}) {
  const connectionProxyEnabled =
    providerSpecificData?.connectionProxyEnabled === true;

  const connectionProxyUrl = normalizeString(
    providerSpecificData?.connectionProxyUrl
  );

  const connectionNoProxy = normalizeString(
    providerSpecificData?.connectionNoProxy
  );

  return {
    connectionProxyEnabled,
    connectionProxyUrl,
    connectionNoProxy,
  };
}

export async function resolveConnectionProxyConfig(
  providerSpecificData = {},
  providerId = ""
) {
  try {
    let proxyPoolIdRaw = normalizeString(
      providerSpecificData?.proxyPoolId
    );

    if (providerId) {
      try {
        const settings = await getSettings();
        const override = (settings?.providerStrategies || {})[providerId] || {};
        let pickedId = normalizeString(override.proxyPoolId);
        const strategy = override.rotateStrategy || "none";
        if (strategy !== "none" && pickedId && pickedId !== "__none__") {
          const pools = (await getProxyPools({ isActive: true }))
            .filter((p) => p?.proxyUrl && p.isActive !== false);
          const selected = pools.find((p) => p.id === pickedId);
          const candidates = selected?.exitIp
            ? pools.filter((p) => p.id === pickedId || p.exitIp === selected.exitIp)
            : selected ? [selected] : pools;
          pickedId = pickProxyPoolId(candidates, strategy, providerId) || pickedId;
        }
        if (pickedId && pickedId !== "__none__") proxyPoolIdRaw = pickedId;
      } catch {  }
    }

    const proxyPoolId =
      proxyPoolIdRaw === "__none__" ? "" : proxyPoolIdRaw;

    const legacy = normalizeLegacyProxy(providerSpecificData);

    let poolStrictProxy = false;

    if (proxyPoolId) {
      const proxyPool = await getProxyPoolById(proxyPoolId);

      const proxyUrl = normalizeString(proxyPool?.proxyUrl);
      const noProxy = normalizeString(proxyPool?.noProxy);

      const isValidPool =
        proxyPool &&
        proxyPool.isActive === true &&
        proxyUrl;

      poolStrictProxy = proxyPool?.strictProxy === true;

      if (isValidPool) {
        if (proxyPool.type === "vercel" || proxyPool.type === "cloudflare" || proxyPool.type === "deno" || proxyPool.type === "netlify") {
          return {
            source: proxyPool.type,

            proxyPoolId,
            proxyPool,

            connectionProxyEnabled: false,
            connectionProxyUrl: "",
            connectionNoProxy: noProxy,

            strictProxy: proxyPool.strictProxy === true,

            vercelRelayUrl: proxyUrl,
          };
        }

        return {
          source: "pool",

          proxyPoolId,
          proxyPool,

          connectionProxyEnabled: true,
          connectionProxyUrl: proxyUrl,
          connectionNoProxy: noProxy,

          strictProxy: proxyPool.strictProxy === true,
        };
      }
    }

    if (
      legacy.connectionProxyEnabled &&
      legacy.connectionProxyUrl
    ) {
      return {
        source: "legacy",

        proxyPoolId: proxyPoolId || null,
        proxyPool: null,

        strictProxy: poolStrictProxy,

        ...legacy,
      };
    }

    return {
      source: "none",

      proxyPoolId: proxyPoolId || null,
      proxyPool: null,

      strictProxy: poolStrictProxy,

      ...legacy,
    };
  } catch (error) {
    console.error(
      "[resolveConnectionProxyConfig] Failed to resolve proxy config:",
      error
    );

    return {
      source: "error",

      proxyPoolId: null,
      proxyPool: null,

      connectionProxyEnabled: false,
      connectionProxyUrl: "",
      connectionNoProxy: "",

      strictProxy: false,
    };
  }
}
