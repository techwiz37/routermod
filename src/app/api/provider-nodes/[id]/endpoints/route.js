import { NextResponse } from "next/server";
import { getProviderNodeById, getProviderConnections } from "@/models";
import { resolveConnectionModels } from "@/lib/providerModels/resolveConnectionModels";
import { resolveNodeBaseUrl } from "@/lib/providerNodeBaseUrls";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const node = await getProviderNodeById(id);
    if (!node) {
      return NextResponse.json({ error: "Provider node not found" }, { status: 404 });
    }

    const connections = await getProviderConnections({ provider: id, isActive: true });
    const endpoints = [];

    for (const connection of connections) {
      const requested = typeof connection.providerSpecificData?.baseUrl === "string"
        ? connection.providerSpecificData.baseUrl.trim()
        : "";
      const resolved = resolveNodeBaseUrl(node, requested);
      const baseUrl = resolved.url || requested || node.baseUrl || "";
      if (!baseUrl) continue;

      const existing = endpoints.find((entry) => entry.baseUrl === baseUrl);
      if (existing) {
        existing.connectionIds.push(connection.id);
        existing.connectionNames.push(connection.name || connection.id.slice(0, 8));
        continue;
      }

      endpoints.push({
        baseUrl,
        connectionIds: [connection.id],
        connectionNames: [connection.name || connection.id.slice(0, 8)],
      });
    }

    const declared = Array.isArray(node.baseUrls) && node.baseUrls.length
      ? node.baseUrls
      : (node.baseUrl ? [node.baseUrl] : []);
    for (const url of declared) {
      if (!url || endpoints.some((entry) => entry.baseUrl === url)) continue;
      endpoints.push({ baseUrl: url, connectionIds: [], connectionNames: [] });
    }

    return NextResponse.json(
      { endpoints },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.log("Error listing provider node endpoints:", error);
    return NextResponse.json({ error: "Failed to list endpoints" }, { status: 500 });
  }
}

export async function POST(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const requestedBaseUrl = typeof body?.baseUrl === "string" ? body.baseUrl.trim() : "";

    const node = await getProviderNodeById(id);
    if (!node) {
      return NextResponse.json({ error: "Provider node not found" }, { status: 404 });
    }

    const connections = await getProviderConnections({ provider: id, isActive: true });
    if (connections.length === 0) {
      return NextResponse.json({ error: "No active connection for this provider" }, { status: 400 });
    }

    const resolved = resolveNodeBaseUrl(node, requestedBaseUrl);
    if (resolved.unknown) {
      return NextResponse.json({ error: "Base URL is not part of this provider node" }, { status: 400 });
    }
    const targetBaseUrl = resolved.url || requestedBaseUrl || node.baseUrl || "";

    const connection = connections.find((entry) => {
      const current = typeof entry.providerSpecificData?.baseUrl === "string"
        ? entry.providerSpecificData.baseUrl.trim()
        : "";
      const entryResolved = resolveNodeBaseUrl(node, current);
      return (entryResolved.url || current) === targetBaseUrl;
    });

    if (!connection) {
      return NextResponse.json(
        { error: "No API key is configured for this endpoint. Add a key for it first." },
        { status: 400 },
      );
    }

    const result = await resolveConnectionModels(connection);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: result.status || 500 });
    }

    return NextResponse.json(
      {
        baseUrl: targetBaseUrl,
        connectionId: connection.id,
        connectionName: connection.name || connection.id.slice(0, 8),
        models: result.models || [],
        ...(result.warning ? { warning: result.warning } : {}),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.log("Error fetching endpoint models:", error);
    return NextResponse.json({ error: "Failed to fetch models" }, { status: 500 });
  }
}
