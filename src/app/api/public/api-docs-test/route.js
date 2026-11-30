import { getApiKeyByKey, validateApiKey } from "@/lib/localDb";
import { UPDATER_CONFIG } from "@/shared/constants/config";
import { KEY_SESSION_COOKIE } from "@/lib/auth/keySession.js";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store, private" };
const TIMEOUT_MS = 60_000;
const MAX_BODY_BYTES = 32_768;

const ALLOWED = new Set([
  "/v1/chat/completions",
  "/v1/models",
  "/v1/embeddings",
  "/v1/pricing",
]);

async function activeKey(key) {
  if (!key || !(await validateApiKey(key))) return null;
  const record = await getApiKeyByKey(key);
  if (!record?.isActive) return null;
  if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) return null;
  return record;
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: HEADERS });
}

export async function POST(request) {
  const key = request.cookies.get(KEY_SESSION_COOKIE)?.value;
  const record = await activeKey(key);
  if (!record) return json({ error: "Invalid or expired key session." }, 401);

  let payload = null;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const target = typeof payload?.path === "string" ? payload.path : "";
  const method = typeof payload?.method === "string" ? payload.method.toUpperCase() : "GET";

  if (!ALLOWED.has(target)) return json({ error: `Endpoint not allowed in the live tester: ${target}` }, 403);
  if (target === "/v1/models" && method !== "GET") return json({ error: "Use GET for /v1/models." }, 405);
  if (target === "/v1/pricing" && method !== "GET") return json({ error: "Use GET for /v1/pricing." }, 405);

  let finalTarget = target;
  if (payload?.modelId) {
    const modelId = String(payload.modelId);
    if (!/^[\w.\-\/]+$/.test(modelId)) return json({ error: "Invalid model id." }, 400);
    finalTarget = `/v1/models/${encodeURIComponent(modelId)}`;
    if (method !== "GET") return json({ error: "Use GET for /v1/models/{model}." }, 405);
  }

  let bodyText = null;
  if (method === "POST") {
    if (payload?.body && typeof payload.body === "object") {
      bodyText = JSON.stringify(payload.body);
      if (bodyText.length > MAX_BODY_BYTES) return json({ error: "Request body too large for the live tester." }, 413);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    const baseUrl = `http://127.0.0.1:${process.env.PORT || UPDATER_CONFIG.appPort}`;
    const res = await fetch(`${baseUrl}${finalTarget}`, {
      method,
      headers: {
        ...(bodyText ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${key}`,
      },
      body: bodyText || undefined,
      signal: AbortSignal.any([controller.signal, request.signal].filter(Boolean)),
    });
    const latencyMs = Date.now() - started;
    const raw = await res.text();

    let parsed = null;
    try { parsed = raw ? JSON.parse(raw) : null; } catch {}

    return json({
      status: res.status,
      ok: res.ok,
      body: parsed ?? (raw ? raw.slice(0, 8000) : ""),
      latencyMs,
    });
  } catch (error) {
    const aborted = error?.name === "AbortError";
    return json({
      status: 504,
      ok: false,
      body: { error: aborted ? `No response within ${TIMEOUT_MS / 1_000} seconds.` : (error?.message || "Request failed.") },
      latencyMs: Date.now() - started,
    }, 200);
  } finally {
    clearTimeout(timer);
  }
}
