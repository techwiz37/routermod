
import { getCustomModels, addCustomModel, deleteCustomModel } from "@/models";
import { getDeletedModels, getSyncedModelIds, setSyncedModelIds } from "@/lib/db/index.js";
import { SOLANA_MODEL_SYNC_CONFIG } from "@/shared/constants/config";

const C = SOLANA_MODEL_SYNC_CONFIG;

const g = (globalThis.__solanaModelSync ??= { timer: null, running: false, lastError: null, lastSync: null, lastResult: null });

// solana2api can gain or lose models at any time, so the Solana catalog is
// reconciled against its live /v1/models on a schedule: new upstream models
// are added as custom models, vanished ones are dropped — but only the ones
// this sync added itself, never models the user created or deleted by hand.
export function solanaModelsUrl(baseUrl = process.env.SOLANA2API_BASE_URL) {
  const base = baseUrl || "http://127.0.0.1:18620/v1/chat/completions";
  return base.replace(/\/v1\/chat\/completions\/?$/, "/v1/models");
}

function createDefaultDeps() {
  return {
    getCustomModels,
    addCustomModel,
    deleteCustomModel,
    getDeletedModels,
    getSyncedModelIds,
    setSyncedModelIds,
    fetchImpl: fetch,
  };
}

export async function syncSolanaModels(deps = createDefaultDeps()) {
  const url = solanaModelsUrl();
  const response = await deps.fetchImpl(url, { signal: AbortSignal.timeout(C.fetchTimeoutMs), cache: "no-store" });
  if (!response.ok) throw new Error(`solana /v1/models HTTP ${response.status}`);
  const payload = await response.json();
  const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : [];
  const liveIds = [...new Set(rows
    .map((row) => (typeof row === "string" ? row : row?.id))
    .filter((id) => typeof id === "string" && id.trim())
    .map((id) => id.trim()))];

  const customs = (await deps.getCustomModels()).filter((model) => (
    model.providerAlias === C.providerAlias && (model.type || "llm") === "llm"
  ));
  const customIds = new Set(customs.map((model) => model.id));
  const deleted = new Set((await deps.getDeletedModels())[C.providerAlias] || []);
  const previouslySynced = await deps.getSyncedModelIds();

  const toAdd = liveIds.filter((id) => !customIds.has(id) && !deleted.has(id));
  const syncedSet = new Set(previouslySynced);
  const toRemove = previouslySynced.filter((id) => !liveIds.includes(id) && !deleted.has(id));

  let added = 0;
  for (const id of toAdd) {
    if (await deps.addCustomModel({ providerAlias: C.providerAlias, id, type: "llm", isFree: true })) added += 1;
    syncedSet.add(id);
  }
  let removed = 0;
  for (const id of toRemove) {
    await deps.deleteCustomModel({ providerAlias: C.providerAlias, id, type: "llm" });
    syncedSet.delete(id);
    removed += 1;
  }

  await deps.setSyncedModelIds([...syncedSet]);
  return { live: liveIds.length, added, removed };
}

export async function runSolanaModelSyncTick() {
  if (g.running) return;
  g.running = true;
  try {
    const result = await syncSolanaModels();
    g.lastError = null;
    g.lastSync = Date.now();
    if (result.added || result.removed) {
      g.lastResult = result;
      console.log(`[SolanaModelSync] live ${result.live} · added ${result.added} · removed ${result.removed}`);
    }
  } catch (error) {
    g.lastError = error?.message || String(error);
    console.warn(`[SolanaModelSync] sync failed: ${g.lastError}`);
  } finally {
    g.running = false;
  }
}

export function getSolanaModelSyncState() {
  return {
    running: g.running,
    lastSync: g.lastSync,
    lastError: g.lastError,
    lastResult: g.lastResult,
    url: solanaModelsUrl(),
    intervalMs: C.intervalMs,
  };
}

export function startSolanaModelSync() {
  if (g.timer) return;
  if (String(process.env.SOLANA_MODEL_SYNC || "").toLowerCase() === "off") return;

  const schedule = (delay) => {
    g.timer = setTimeout(async () => {
      await runSolanaModelSyncTick().catch(() => {});
      schedule(C.intervalMs);
    }, delay);
    g.timer.unref?.();
  };
  schedule(C.initialDelayMs);
}

export function stopSolanaModelSync() {
  if (!g.timer) return;
  clearTimeout(g.timer);
  g.timer = null;
}
