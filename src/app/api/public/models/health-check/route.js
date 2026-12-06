import { NextResponse } from "next/server";
import { getApiKeys } from "@/lib/localDb";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import { GET as getPublicModels } from "../route.js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_MODELS = 200;
const CONCURRENCY = Number(process.env.MODEL_HEALTH_CONCURRENCY) || 16;
const TIMEOUT_MS = Number(process.env.MODEL_HEALTH_TIMEOUT_MS) || 40_000;
const CACHE_TTL_MS = Number(process.env.MODEL_HEALTH_CACHE_MS) || 2 * 60_000;
const TEST_PROMPT = "Hi";

let cached = { key: "", at: 0, payload: null };
let inFlight = { key: "", promise: null };

function baseUrl() {
  return process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:1337";
}

async function resolveAuthHeader() {
  const keys = await getApiKeys();
  const now = Date.now();
  const usable = (keys || []).filter((key) => {
    if (key.isActive === false || key.maintenanceEnabled) return false;
    if (key.expiresAt && new Date(key.expiresAt).getTime() <= now) return false;
    return typeof key.key === "string" && key.key.length > 0;
  });
  return usable.length > 0 ? `Bearer ${usable[0].key}` : null;
}

async function resolveInternalProbeHeaders() {
  const headers = {
    "x-9r-cli-token": await getConsistentMachineId("9r-cli-auth"),
    "x-routermod-model-test": "1",
    "x-routermod-health-probe": "1",
  };
  const authHeader = await resolveAuthHeader();
  if (authHeader) headers.Authorization = authHeader;
  return headers;
}

async function pingModel(modelId, probeHeaders) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const budgetMs = TIMEOUT_MS;
  const timeoutId = setTimeout(() => controller.abort(), budgetMs);
  try {
    const headers = { "Content-Type": "application/json", ...(probeHeaders || {}) };
    const response = await fetch(`${baseUrl()}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: "user", content: TEST_PROMPT }],
        stream: true,
        max_tokens: 10,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return { model: modelId, status: "error", ttft: null, error: `HTTP ${response.status}${detail ? `: ${detail.slice(0, 120)}` : ""}` };
    }
    const reader = response.body?.getReader?.();
    if (!reader) return { model: modelId, status: "no_response", ttft: null, error: "No readable stream" };
    const decoder = new TextDecoder();
    let ttft = null;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (decoder.decode(value, { stream: true }).includes("data:")) {
          ttft = Date.now() - startedAt;
          break;
        }
      }
    } catch {
    }
    return ttft === null
      ? { model: modelId, status: "no_response", ttft: null, error: "No token received" }
      : { model: modelId, status: "ok", ttft, error: null };
  } catch (error) {
    return error?.name === "AbortError"
      ? { model: modelId, status: "timeout", ttft: null, error: `Timeout after ${budgetMs / 1000}s` }
      : { model: modelId, status: "error", ttft: null, error: error?.message || "Unknown error" };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function probeModels(models, authHeader, { onProbe, onResult } = {}) {
  const results = new Array(models.length);
  let cursor = 0;
  let completed = 0;
  const worker = async () => {
    while (cursor < models.length) {
      const index = cursor++;
      const modelId = models[index];
      onProbe?.(modelId, index + 1);
      const result = await pingModel(modelId, authHeader);
      results[index] = result;
      completed += 1;
      onResult?.(result, completed);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, models.length) }, worker));
  return results;
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const catalogueResponse = await getPublicModels();
    const catalogue = await catalogueResponse.json();
    if (!Array.isArray(catalogue.models)) {
      return NextResponse.json({ error: "catalogue_unavailable" }, { status: 503 });
    }

    const allowed = new Map(catalogue.models.map((model) => [model.id, model.kind]));
    const requested = Array.isArray(body?.models) ? body.models : [];
    const models = [...new Set(requested.filter(
      (id) => typeof id === "string" && allowed.get(id) === "llm",
    ))].slice(0, MAX_MODELS);

    if (models.length === 0) {
      return NextResponse.json({ results: [], timestamp: Date.now(), summary: { total: 0, success: 0, failed: 0 } });
    }

    const key = [...models].sort().join("|");
    if (body?.stream === true) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (payload) => controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
          send({ type: "start", total: models.length });
          try {
            if (cached.key === key && Date.now() - cached.at < CACHE_TTL_MS) {
              for (const result of cached.payload.results) send({ type: "result", result, done: null, total: models.length });
              send({ type: "done", ...cached.payload });
              return;
            }
            const shared = inFlight.key === key ? inFlight.promise : null;
            if (shared) {
              const payload = await shared;
              for (const result of payload.results) send({ type: "result", result, done: null, total: models.length });
              send({ type: "done", ...payload });
              return;
            }
            const authHeader = await resolveInternalProbeHeaders();
            const run = probeModels(models, authHeader, {
              onProbe: (model, index) => send({ type: "probe", model, index, total: models.length }),
              onResult: (result, done) => send({ type: "result", result, done, total: models.length }),
            });
            inFlight = { key, promise: run.then(() => null) };
            let results;
            try {
              results = await run;
            } finally {
              if (inFlight.key === key) inFlight = { key: "", promise: null };
            }
            const success = results.filter((result) => result.status === "ok").length;
            const payload = {
              results,
              timestamp: Date.now(),
              summary: { total: results.length, success, failed: results.length - success },
            };
            cached = { key, at: Date.now(), payload };
            send({ type: "done", ...payload });
          } catch (error) {
            console.error("Public model health check stream failed:", error);
            send({ type: "error", error: "health_check_failed" });
          } finally {
            controller.close();
          }
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }

    if (cached.key === key && Date.now() - cached.at < CACHE_TTL_MS) {
      return NextResponse.json(cached.payload);
    }
    if (inFlight.key === key && inFlight.promise) {
      return NextResponse.json(await inFlight.promise);
    }

    const run = (async () => {
      const authHeader = await resolveInternalProbeHeaders();
      const results = await probeModels(models, authHeader);
      const success = results.filter((result) => result.status === "ok").length;
      return {
        results,
        timestamp: Date.now(),
        summary: { total: results.length, success, failed: results.length - success },
      };
    })();
    inFlight = { key, promise: run };
    try {
      const payload = await run;
      cached = { key, at: Date.now(), payload };
      return NextResponse.json(payload);
    } finally {
      if (inFlight.promise === run) inFlight = { key: "", promise: null };
    }
  } catch (error) {
    console.error("Public model health check failed:", error);
    return NextResponse.json(
      { error: "health_check_failed", results: [], timestamp: Date.now(), summary: { total: 0, success: 0, failed: 0 } },
      { status: 200 },
    );
  }
}
