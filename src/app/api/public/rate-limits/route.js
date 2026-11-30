import { GET as getPublicModels } from "../models/route.js";
import { getProviderNodes } from "@/lib/db/repos/nodesRepo.js";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const HEADERS = {
  "Cache-Control": "no-store, must-revalidate",
};

function rateLimitEntry(rule, source) {
  if (!rule) return null;
  return {
    maxRequests: Number(rule.maxRequests) || 0,
    windowMinutes: Number(rule.windowMinutes) || 1,
    source,
  };
}

export async function GET() {
  try {
    const [modelsResponse, nodes] = await Promise.all([
      getPublicModels(),
      getProviderNodes().catch(() => []),
    ]);
    const payload = await modelsResponse.json();
    const nodeMap = Object.fromEntries((nodes || []).filter((node) => node?.id).map((node) => [node.id, node]));

    const models = (payload.models || []).map((model) => {
      const node = nodeMap[model.provider?.id] || null;
      const rules = node?.modelRateLimits && typeof node.modelRateLimits === "object" ? node.modelRateLimits : {};
      const prefix = String(model.provider?.alias || model.id.split("/")[0] || "");
      const modelKey = prefix && model.id.startsWith(`${prefix}/`) ? model.id.slice(prefix.length + 1) : model.id;
      const direct = rules[modelKey] || null;
      const wildcard = !direct && rules["*"] ? rules["*"] : null;
      return {
        id: model.id,
        name: model.name || model.id,
        provider: model.provider
          ? { id: model.provider.id, name: model.provider.name, alias: model.provider.alias }
          : null,
        kind: model.kind || "llm",
        modelKey,
        rateLimit: direct
          ? rateLimitEntry(direct, "model")
          : wildcard
            ? rateLimitEntry(wildcard, "provider")
            : null,
      };
    });

    return Response.json({
      models,
      total: models.length,
      limited: models.filter((model) => model.rateLimit).length,
    }, { headers: HEADERS });
  } catch (error) {
    console.log("Error fetching public rate limits:", error);
    return Response.json({ error: "Failed to fetch rate limits" }, { status: 500, headers: HEADERS });
  }
}
