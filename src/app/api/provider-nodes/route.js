import { NextResponse } from "next/server";
import { createProviderNode, getProviderNodes, getProviderNodeById } from "@/models";
import { OPENAI_COMPATIBLE_PREFIX, ANTHROPIC_COMPATIBLE_PREFIX, CUSTOM_EMBEDDING_PREFIX } from "@/shared/constants/providers";
import { generateId } from "@/shared/utils";
import { getRequestLocale, localizedProviderMessage } from "@/lib/i18n/requestLocale";
import { normalizeBaseUrls } from "@/lib/providerNodeBaseUrls";

export const dynamic = "force-dynamic";

const OPENAI_COMPATIBLE_DEFAULTS = {
  baseUrl: "https://api.openai.com/v1",
};

const ANTHROPIC_COMPATIBLE_DEFAULTS = {
  baseUrl: "https://api.anthropic.com/v1",
};

const CUSTOM_EMBEDDING_DEFAULTS = {
  baseUrl: "https://api.openai.com/v1",
};

export async function GET(request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    const node = id ? await getProviderNodeById(id) : null;
    const nodes = id ? (node ? [node] : []) : await getProviderNodes();
    return NextResponse.json({ nodes });
  } catch (error) {
    console.log("Error fetching provider nodes:", error);
    return NextResponse.json({ error: localizedProviderMessage(getRequestLocale(request), "failedFetchNodes") }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const locale = getRequestLocale(request);
    const body = await request.json();
    const { name, prefix, apiType, baseUrl, baseUrls, systemPrompt, type } = body;

    if (!name?.trim()) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "nameRequired") }, { status: 400 });
    }

    if (!prefix?.trim()) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "nameRequired") }, { status: 400 });
    }

    const nodeType = type || "openai-compatible";

    if (nodeType === "openai-compatible") {
      if (!apiType || !["chat", "responses"].includes(apiType)) {
        return NextResponse.json({ error: localizedProviderMessage(locale, "invalidNodeType") }, { status: 400 });
      }

      const urls = normalizeBaseUrls({ baseUrls, baseUrl, kind: "openai-compatible" });
      const primaryBaseUrl = urls[0] || OPENAI_COMPATIBLE_DEFAULTS.baseUrl;

      const node = await createProviderNode({
        id: `${OPENAI_COMPATIBLE_PREFIX}${apiType}-${generateId()}`,
        type: "openai-compatible",
        prefix: prefix.trim(),
        apiType,
        baseUrl: primaryBaseUrl,
        baseUrls: urls.length ? urls : [primaryBaseUrl],
        name: name.trim(),
        systemPrompt: systemPrompt || null,
      });
      return NextResponse.json({ node }, { status: 201 });
    }

    if (nodeType === "custom-embedding") {
      const urls = normalizeBaseUrls({ baseUrls, baseUrl, kind: "custom-embedding" });
      const primaryBaseUrl = urls[0] || CUSTOM_EMBEDDING_DEFAULTS.baseUrl;

      const node = await createProviderNode({
        id: `${CUSTOM_EMBEDDING_PREFIX}${generateId()}`,
        type: "custom-embedding",
        prefix: prefix.trim(),
        baseUrl: primaryBaseUrl,
        baseUrls: urls.length ? urls : [primaryBaseUrl],
        name: name.trim(),
        systemPrompt: systemPrompt || null,
      });
      return NextResponse.json({ node }, { status: 201 });
    }

    if (nodeType === "anthropic-compatible") {
      const urls = normalizeBaseUrls({ baseUrls, baseUrl, kind: "anthropic-compatible" });
      const primaryBaseUrl = urls[0] || ANTHROPIC_COMPATIBLE_DEFAULTS.baseUrl;

      const node = await createProviderNode({
        id: `${ANTHROPIC_COMPATIBLE_PREFIX}${generateId()}`,
        type: "anthropic-compatible",
        prefix: prefix.trim(),
        baseUrl: primaryBaseUrl,
        baseUrls: urls.length ? urls : [primaryBaseUrl],
        name: name.trim(),
        systemPrompt: systemPrompt || null,
      });
      return NextResponse.json({ node }, { status: 201 });
    }

    return NextResponse.json({ error: localizedProviderMessage(locale, "invalidNodeType") }, { status: 400 });
  } catch (error) {
    console.log("Error creating provider node:", error);
    return NextResponse.json({ error: localizedProviderMessage(getRequestLocale(request), "failedCreateNode") }, { status: 500 });
  }
}
