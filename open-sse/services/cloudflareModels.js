// Real-time model catalog for the Cloudflare Workers AI provider.
//
// Cloudflare exposes the models available to an account through the native
// REST API: GET /client/v4/accounts/{account_id}/ai/models/search. This keeps
// the dashboard list in sync with Cloudflare (new models appear without an
// app update) instead of relying on the static registry list.
//
// Only task types the provider actually serves are returned: Text Generation
// (llm) and Text-to-Image (image), matching cloudflare-ai's serviceKinds.
// Everything else (embeddings, stt/tts, summarization, ...) is skipped.

const SEARCH_URL = "https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/models/search";
const MAX_PAGES = 10;
const PER_PAGE = 100;
const TIMEOUT_MS = 16000;

const TASK_KINDS = [
  { task: "text-generation", label: "Text Generation", kind: "llm" },
  { task: "text-to-image", label: "Text-to-Image", kind: "image" },
];

function kindForTask(task) {
  const name = String(task?.name || task || "").toLowerCase();
  for (const entry of TASK_KINDS) {
    if (name === entry.task || name === entry.label.toLowerCase()) return entry.kind;
  }
  return null;
}

function normalizeModel(item) {
  const id = String(item?.name || item?.id || "").trim();
  if (!id) return null;
  const kind = kindForTask(item?.task);
  if (!kind) return null;

  // Models under the @cf/cloudflare/ namespace are served through the native
  // /ai/run/ endpoint (systemone), not the OpenAI-compatible chat completions
  // path — mirror the static registry entry for clef-flash.
  if (id.startsWith("@cf/cloudflare/")) {
    return {
      id,
      name: item?.description || id,
      kind: "systemone",
      upstreamModelId: id.slice("@cf/cloudflare/".length),
      description: item?.description || "",
    };
  }

  return {
    id,
    name: item?.description || id,
    kind,
    description: item?.description || "",
  };
}

export async function resolveCloudflareModels({ apiKey, accountId }, { log = console } = {}) {
  if (!apiKey) return { models: [], error: "No Cloudflare API token found", status: 401 };
  if (!accountId) return { models: [], error: "No Cloudflare Account ID configured", status: 400 };

  const models = [];
  const seen = new Set();
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const url = SEARCH_URL.replace("{accountId}", encodeURIComponent(accountId));
      const params = new URLSearchParams({ per_page: String(PER_PAGE), page: String(page) });
      const response = await fetch(`${url}?${params.toString()}`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        log?.log?.(`Cloudflare models search failed (${response.status}): ${errorText.slice(0, 200)}`);
        return { models: [], error: `Cloudflare models search failed (${response.status})`, status: response.status };
      }
      const payload = await response.json().catch(() => ({}));
      if (payload?.success === false) {
        const message = payload?.errors?.[0]?.message || "Cloudflare returned an error";
        log?.log?.(`Cloudflare models search error: ${message}`);
        return { models: [], error: message, status: 502 };
      }
      const rows = Array.isArray(payload?.result) ? payload.result : [];
      for (const item of rows) {
        const model = normalizeModel(item);
        if (!model || seen.has(model.id)) continue;
        seen.add(model.id);
        models.push(model);
      }
      const info = payload?.result_info;
      const numPages = Number(info?.num_pages) || 1;
      if (page >= numPages || rows.length < PER_PAGE) break;
    }
  } catch (error) {
    log?.log?.(`Cloudflare models search failed: ${error.message}`);
    return { models: [], error: `Cloudflare models search failed: ${error.message}`, status: 502 };
  }

  models.sort((a, b) => {
    const kindOrder = { llm: 0, image: 1, systemone: 2 };
    const byKind = (kindOrder[a.kind] ?? 3) - (kindOrder[b.kind] ?? 3);
    return byKind !== 0 ? byKind : a.id.localeCompare(b.id);
  });

  return { models };
}
