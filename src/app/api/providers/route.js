import { NextResponse } from "next/server";
import {
  getProviderConnections,
  createProviderConnection,
  getProviderNodeById,
  getProviderNodes,
  getProxyPoolById,
  updateProviderNode,
} from "@/models";
import { APIKEY_PROVIDERS } from "@/shared/constants/config";
import { AI_PROVIDERS, FREE_TIER_PROVIDERS, WEB_COOKIE_PROVIDERS, isOpenAICompatibleProvider, isAnthropicCompatibleProvider, isCustomEmbeddingProvider, getProviderAlias } from "@/shared/constants/providers";
import { normalizeProviderId, normalizeProviderSpecificData } from "@/lib/providerNormalization";
import { resolveNodeBaseUrl, normalizeBaseUrls } from "@/lib/providerNodeBaseUrls";
import { toProviderConnectionResponse } from "@/lib/providerConnectionResponse";
import { getRequestLocale, localizedProviderMessage } from "@/lib/i18n/requestLocale";
import { getProviderModelTests } from "@/lib/db/repos/providerModelTestRepo";

export const dynamic = "force-dynamic";

function normalizeProxyConfig(body = {}) {
  const enabled = body?.connectionProxyEnabled === true;
  const url = typeof body?.connectionProxyUrl === "string" ? body.connectionProxyUrl.trim() : "";
  const noProxy = typeof body?.connectionNoProxy === "string" ? body.connectionNoProxy.trim() : "";

  if (enabled && !url) {
    return { error: "Connection proxy URL is required when connection proxy is enabled" };
  }

  return {
    connectionProxyEnabled: enabled,
    connectionProxyUrl: url,
    connectionNoProxy: noProxy,
  };
}

async function normalizeProxyPoolId(proxyPoolId) {
  if (proxyPoolId === undefined || proxyPoolId === null || proxyPoolId === "" || proxyPoolId === "__none__") {
    return { proxyPoolId: null };
  }

  const normalizedId = String(proxyPoolId).trim();
  if (!normalizedId) {
    return { proxyPoolId: null };
  }

  const proxyPool = await getProxyPoolById(normalizedId);
  if (!proxyPool) {
    return { error: "Proxy pool not found" };
  }

  return { proxyPoolId: normalizedId };
}

export async function GET(request) {
  try {
    const searchParams = new URL(request.url).searchParams;
    const provider = searchParams.get("provider");
    const summary = searchParams.get("view") === "summary";
    const connections = await getProviderConnections(provider ? { provider } : {});

    let nodeNameMap = {};
    try {
      const nodes = await getProviderNodes();
      for (const node of nodes) {
        if (node.id && node.name) nodeNameMap[node.id] = node.name;
      }
    } catch { }

    const safeConnections = connections.map(c => {
      const isCompatible = isOpenAICompatibleProvider(c.provider) || isAnthropicCompatibleProvider(c.provider);
      const name = isCompatible
        ? (c.name || nodeNameMap[c.provider] || c.providerSpecificData?.nodeName || c.provider)
        : c.name;
      if (summary) {
        return {
          id: c.id, provider: c.provider, authType: c.authType, name,
          isActive: c.isActive, testStatus: c.testStatus,
          lastError: c.lastError, lastErrorAt: c.lastErrorAt, errorCode: c.errorCode,
          providerSpecificData: {
            nodeName: c.providerSpecificData?.nodeName,
            apiType: c.providerSpecificData?.apiType,
          },
          ...Object.fromEntries(Object.entries(c).filter(([key]) => key.startsWith("modelLock_"))),
        };
      }
      return {
        ...toProviderConnectionResponse(c),
        name,
        providerAlias: getProviderAlias(c.provider) || c.provider,
      };
    });

    return NextResponse.json({ connections: safeConnections, ...(summary ? { modelTests: await getProviderModelTests() } : {}) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.log("Error fetching providers:", error);
    return NextResponse.json({ error: localizedProviderMessage(getRequestLocale(request), "failedFetchProviders") }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const locale = getRequestLocale(request);
    const body = await request.json();
    const provider = normalizeProviderId(body.provider);
    const { apiKey, name, displayName, priority, globalPriority, defaultModel, testStatus } = body;
    const proxyConfig = normalizeProxyConfig(body);
    if (proxyConfig.error) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "connectionProxyRequired") }, { status: 400 });
    }

    const proxyPoolResult = await normalizeProxyPoolId(body.proxyPoolId);
    if (proxyPoolResult.error) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "proxyPoolNotFound") }, { status: 400 });
    }
    const proxyPoolId = proxyPoolResult.proxyPoolId;

    const isWebCookieProvider = !!WEB_COOKIE_PROVIDERS[provider];
    const supportsApiKeyMode = !!AI_PROVIDERS[provider]?.authModes?.includes("apikey");
    const isValidProvider = APIKEY_PROVIDERS[provider] ||
      FREE_TIER_PROVIDERS[provider] ||
      supportsApiKeyMode ||
      isWebCookieProvider ||
      isOpenAICompatibleProvider(provider) ||
      isAnthropicCompatibleProvider(provider) ||
      isCustomEmbeddingProvider(provider);

    if (!provider || !isValidProvider) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "invalidProvider") }, { status: 400 });
    }
    const apiKeySubstitute = AI_PROVIDERS[provider]?.apiKeyOptionalWith;
    const hasApiKeySubstitute = !!(apiKeySubstitute && body.providerSpecificData?.[apiKeySubstitute]);
    if (!apiKey && provider !== "ollama-local" && !hasApiKeySubstitute) {
      return NextResponse.json({ error: localizedProviderMessage(locale, isWebCookieProvider ? "cookieRequired" : "apiKeyRequired") }, { status: 400 });
    }
    const connectionName = name || displayName || AI_PROVIDERS[provider]?.name;
    if (!connectionName) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "nameRequired") }, { status: 400 });
    }

    let providerSpecificData = normalizeProviderSpecificData(provider, body, body.providerSpecificData);

    const resolveConnectionBaseUrl = async (node) => {
      const requested = typeof body.providerSpecificData?.baseUrl === "string"
        ? body.providerSpecificData.baseUrl.trim()
        : "";
      const resolved = resolveNodeBaseUrl(node, requested);
      if (!resolved.unknown) return { baseUrl: resolved.url || node.baseUrl };

      const [clean] = normalizeBaseUrls({ baseUrl: requested, kind: node.type });
      if (!clean || !/^https?:\/\//i.test(clean)) return { error: "baseUrlNotInNode" };

      const declared = Array.isArray(node.baseUrls) && node.baseUrls.length
        ? node.baseUrls
        : (node.baseUrl ? [node.baseUrl] : []);
      const baseUrls = normalizeBaseUrls({ baseUrls: [...declared, clean], kind: node.type });
      try {
        await updateProviderNode(node.id, {
          baseUrls,
          baseUrl: node.baseUrl || clean,
        });
      } catch (error) {
        console.log("Failed to register endpoint on provider node:", error?.message || error);
        return { error: "baseUrlNotInNode" };
      }
      return { baseUrl: clean };
    };

    if (isOpenAICompatibleProvider(provider)) {
      const node = await getProviderNodeById(provider);
      if (!node) {
        return NextResponse.json({ error: localizedProviderMessage(locale, "providerNodeNotFound") }, { status: 404 });
      }
      const endpoint = await resolveConnectionBaseUrl(node);
      if (endpoint.error) {
        return NextResponse.json({ error: localizedProviderMessage(locale, "baseUrlNotInNode") }, { status: 400 });
      }
      providerSpecificData = {
        prefix: node.prefix,
        apiType: node.apiType,
        baseUrl: endpoint.baseUrl,
        nodeName: node.name,
        systemPrompt: node.systemPrompt,
      };
    } else if (isAnthropicCompatibleProvider(provider)) {
      const node = await getProviderNodeById(provider);
      if (!node) {
        return NextResponse.json({ error: localizedProviderMessage(locale, "providerNodeNotFound") }, { status: 404 });
      }
      const endpoint = await resolveConnectionBaseUrl(node);
      if (endpoint.error) {
        return NextResponse.json({ error: localizedProviderMessage(locale, "baseUrlNotInNode") }, { status: 400 });
      }
      providerSpecificData = {
        prefix: node.prefix,
        baseUrl: endpoint.baseUrl,
        nodeName: node.name,
        systemPrompt: node.systemPrompt,
      };
    } else if (isCustomEmbeddingProvider(provider)) {
      const node = await getProviderNodeById(provider);
      if (!node) {
        return NextResponse.json({ error: localizedProviderMessage(locale, "providerNodeNotFound") }, { status: 404 });
      }
      const endpoint = await resolveConnectionBaseUrl(node);
      if (endpoint.error) {
        return NextResponse.json({ error: localizedProviderMessage(locale, "baseUrlNotInNode") }, { status: 400 });
      }
      providerSpecificData = {
        prefix: node.prefix,
        baseUrl: endpoint.baseUrl,
        nodeName: node.name,
        systemPrompt: node.systemPrompt,
      };
    }

    const mergedProviderSpecificData = {
      ...(providerSpecificData || {}),
      connectionProxyEnabled: proxyConfig.connectionProxyEnabled,
      connectionProxyUrl: proxyConfig.connectionProxyUrl,
      connectionNoProxy: proxyConfig.connectionNoProxy,
    };

    if (proxyPoolId !== null) {
      mergedProviderSpecificData.proxyPoolId = proxyPoolId;
    }

    const newConnection = await createProviderConnection({
      provider,
      authType: isWebCookieProvider ? "cookie" : "apikey",
      name: connectionName,
      apiKey: apiKey || "",
      priority: priority || 1,
      globalPriority: globalPriority || null,
      defaultModel: defaultModel || null,
      providerSpecificData: mergedProviderSpecificData,
      isActive: true,
      testStatus: testStatus || "unknown",
      allowOverwrite: body.id ? true : (body.allowOverwrite === true || body.overwrite === true),
    });

    return NextResponse.json(
      { connection: toProviderConnectionResponse(newConnection) },
      { status: 201 },
    );
  } catch (error) {
    if (error?.code === "PROVIDER_NAME_CONFLICT") {
      return NextResponse.json(
        { error: error.message, code: error.code, existingId: error.existingId, existingName: error.existingName },
        { status: 409 }
      );
    }
    console.log("Error creating provider:", error);
    return NextResponse.json({ error: localizedProviderMessage(getRequestLocale(request), "failedCreateProvider") }, { status: 500 });
  }
}
