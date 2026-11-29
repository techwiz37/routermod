import { NextResponse } from "next/server";
import { deleteProviderConnectionsByProvider, deleteProviderNode, getProviderConnections, getProviderNodeById, updateProviderConnection, updateProviderNode } from "@/models";
import { getRequestLocale, localizedProviderMessage } from "@/lib/i18n/requestLocale";
import { normalizeBaseUrls, resolveNodeBaseUrl } from "@/lib/providerNodeBaseUrls";

export async function PUT(request, { params }) {
  const locale = getRequestLocale(request);
  try {
    const { id } = await params;
    const body = await request.json();
    const { name, prefix, apiType, baseUrl, baseUrls, systemPrompt } = body;
    const node = await getProviderNodeById(id);

    if (!node) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "providerNodeNotFound") }, { status: 404 });
    }

    const finalName = name !== undefined ? name.trim() : node.name;
    const finalPrefix = prefix !== undefined ? prefix.trim() : node.prefix;
    const finalApiType = apiType !== undefined ? apiType : node.apiType;
    const finalBaseUrls = normalizeBaseUrls({
      baseUrls: baseUrls !== undefined ? baseUrls : node.baseUrls,
      baseUrl: baseUrl !== undefined ? baseUrl : node.baseUrl,
      kind: node.type,
    });
    const finalBaseUrl = finalBaseUrls[0] || (baseUrl !== undefined ? baseUrl.trim() : node.baseUrl);

    if (!finalName?.trim()) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "nameRequired") }, { status: 400 });
    }

    if (!finalPrefix?.trim()) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "prefixRequired") }, { status: 400 });
    }

    if (node.type === "openai-compatible" && (!finalApiType || !["chat", "responses"].includes(finalApiType))) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "apiTypeInvalid") }, { status: 400 });
    }

    if (!finalBaseUrl?.trim()) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "baseUrlRequired") }, { status: 400 });
    }

    const sanitizedBaseUrl = finalBaseUrl.trim();
    const sanitizedBaseUrls = finalBaseUrls.length ? finalBaseUrls : [sanitizedBaseUrl];

    const updates = {
      name: finalName.trim(),
      prefix: finalPrefix.trim(),
      baseUrl: sanitizedBaseUrl,
      baseUrls: sanitizedBaseUrls,
      systemPrompt: systemPrompt !== undefined ? systemPrompt || null : node.systemPrompt,
    };

    if (node.type === "openai-compatible") {
      updates.apiType = finalApiType;
    }

    const updated = await updateProviderNode(id, updates);

    const connections = await getProviderConnections({ provider: id });
    await Promise.all(connections.map((connection) => {
      const currentBaseUrl = typeof connection.providerSpecificData?.baseUrl === "string"
        ? connection.providerSpecificData.baseUrl.trim()
        : "";
      const resolved = resolveNodeBaseUrl(
        { baseUrl: sanitizedBaseUrl, baseUrls: sanitizedBaseUrls },
        currentBaseUrl,
      );
      const matchedBaseUrl = resolved.url || sanitizedBaseUrl;

      return updateProviderConnection(connection.id, {
        providerSpecificData: {
          ...(connection.providerSpecificData || {}),
          prefix: finalPrefix.trim(),
          apiType: node.type === "openai-compatible" ? finalApiType : undefined,
          baseUrl: matchedBaseUrl,
          nodeName: updated.name,
          systemPrompt: systemPrompt !== undefined ? systemPrompt || null : connection.providerSpecificData?.systemPrompt,
        }
      });
    }));

    return NextResponse.json({ node: updated });
  } catch (error) {
    console.log("Error updating provider node:", error);
    return NextResponse.json({ error: localizedProviderMessage(locale, "failedUpdateNode") }, { status: 500 });
  }
}

export async function PATCH(request, { params }) {
  const locale = getRequestLocale(request);
  try {
    const { id } = await params;
    const body = await request.json();
    const node = await getProviderNodeById(id);

    if (!node) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "providerNodeNotFound") }, { status: 404 });
    }

    const updates = {};
    if (body.modelRateLimits !== undefined && typeof body.modelRateLimits === "object") {
      updates.modelRateLimits = body.modelRateLimits;
    }

    const updated = await updateProviderNode(id, updates);

    const connections = await getProviderConnections({ provider: id });
    await Promise.all(connections.map((connection) => (
      updateProviderConnection(connection.id, {
        providerSpecificData: {
          ...(connection.providerSpecificData || {}),
          modelRateLimits: updated.modelRateLimits || {},
        }
      })
    )));

    return NextResponse.json({ success: true, node: updated });
  } catch (error) {
    console.log("Error patching provider node:", error);
    return NextResponse.json({ error: localizedProviderMessage(locale, "failedUpdateNode") }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  const locale = getRequestLocale(request);
  try {
    const { id } = await params;
    const node = await getProviderNodeById(id);

    if (!node) {
      return NextResponse.json({ error: localizedProviderMessage(locale, "providerNodeNotFound") }, { status: 404 });
    }

    await deleteProviderConnectionsByProvider(id);
    await deleteProviderNode(id);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.log("Error deleting provider node:", error);
    return NextResponse.json({ error: localizedProviderMessage(locale, "failedDeleteNode") }, { status: 500 });
  }
}
