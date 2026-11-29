import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getAutomateConfig, updateAutomateConfig } from "@/lib/db/repos/automateRepo";
import { makeKv } from "@/lib/db/helpers/kvStore";
import { applyKiroFarmEnv } from "./kiroFarmConfig.js";
import { findRunningKrgPids } from "@/lib/kiroSuspensionHook";


const KV_SCOPE = "kiroFarmAdaptive";
const KV_KEY = "state";
const MAX_TAIL_BYTES = 2 * 1024 * 1024;
const DEFAULT_FAIL_BATCHES = 3;
const DEFAULT_MIN_INTERVAL_MS = 10 * 60 * 1000;

const adaptiveKv = makeKv(KV_SCOPE);

function adaptiveEnabled() {
  const raw = String(process.env.ROUTERMOD_KIRO_ADAPTIVE ?? "1").toLowerCase();
  return !["0", "off", "false", "no"].includes(raw);
}

function failBatches() {
  const value = Number(process.env.ROUTERMOD_KIRO_ADAPT_FAIL_BATCHES);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_FAIL_BATCHES;
}

function minIntervalMs() {
  const value = Number(process.env.ROUTERMOD_KIRO_ADAPT_MIN_INTERVAL_MS);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MIN_INTERVAL_MS;
}

export function kiroRegistrationLogPath() {
  const dir = process.env.ROUTERMOD_KIRO_REG_DIR || path.join(os.homedir(), "reg");
  return process.env.ROUTERMOD_KIRO_REG_LOG || path.join(dir, "krg_js.log");
}

export function parseBatchResults(text) {
  if (!text) return [];
  const clean = text.replace(/\x1b\[[0-9;]*m/g, "");
  const re = /BATCH FINISHED\s*[·.]?\s*RESULT:\s*(\d+)\s*\/\s*(\d+)\s*SUCCESS/g;
  const out = [];
  for (const match of clean.matchAll(re)) {
    const successes = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isFinite(successes) || !Number.isFinite(total)) continue;
    out.push({ successes, total });
  }
  return out;
}

export function readBatchResultsSince(file, offset = 0) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return { size: null, results: [] };
  }
  if (offset > size) return { size, results: [] };
  let start = Math.max(0, offset);
  if (size - start > MAX_TAIL_BYTES) start = size - MAX_TAIL_BYTES;
  if (start >= size) return { size, results: [] };

  const length = size - start;
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buffer, 0, length, start);
  } finally {
    fs.closeSync(fd);
  }

  let text = buffer.toString("utf8");
  if (start > offset) {
    const newline = text.indexOf("\n");
    text = newline >= 0 ? text.slice(newline + 1) : "";
  }
  return { size, results: parseBatchResults(text) };
}

export function shouldSwitchKiroFarmProxy({
  proxy,
  batches,
  nowMs = Date.now(),
  lastSwitchAt = 0,
  minBatches = DEFAULT_FAIL_BATCHES,
  minInterval = DEFAULT_MIN_INTERVAL_MS,
} = {}) {
  if (!Array.isArray(batches) || batches.length < minBatches) return null;
  if (nowMs - lastSwitchAt < minInterval) return null;
  const recent = batches.slice(-minBatches);
  const succeeded = recent.some((batch) => Number(batch?.successes) > 0);
  if (succeeded) return null;
  return !proxy;
}

function samePid(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return a === b;
  return Number(a) === Number(b);
}

export async function maybeAdaptKiroFarmProxy(deps = {}) {
  if (!adaptiveEnabled()) return { switched: false, reason: "disabled" };

  const {
    nowMs = Date.now(),
    logFile = kiroRegistrationLogPath(),
    findPids = findRunningKrgPids,
    kv = adaptiveKv,
    getConfig = getAutomateConfig,
    persistConfig = updateAutomateConfig,
    applyEnv = applyKiroFarmEnv,
  } = deps;

  const config = await getConfig();
  const proxy = config?.kiroFarmProxy !== false;
  const livePids = (() => {
    try { return findPids() || []; } catch { return []; }
  })();
  const currentPid = livePids.length > 0 ? Number(livePids[0]) : null;

  let state = await kv.get(KV_KEY, null);
  if (!state || typeof state !== "object") {
    const { size } = readBatchResultsSince(logFile, 0);
    state = { proxy, switchedAt: 0, offset: size || 0, pendingPid: currentPid };
    await kv.set(KV_KEY, state);
    return { switched: false, reason: "initialized" };
  }

  if (Boolean(state.proxy) !== proxy) {
    const { size } = readBatchResultsSince(logFile, 0);
    state = { proxy, switchedAt: nowMs, offset: size || 0, pendingPid: currentPid };
    await kv.set(KV_KEY, state);
    return { switched: false, reason: "manual-change" };
  }

  if (state.pendingPid !== null && state.pendingPid !== undefined) {
    if (samePid(state.pendingPid, currentPid)) {
      return { switched: false, reason: "waiting-for-old-batch" };
    }
    const { size } = readBatchResultsSince(logFile, 0);
    state = { ...state, offset: size || 0, pendingPid: null };
    await kv.set(KV_KEY, state);
    return { switched: false, reason: "old-batch-exited" };
  }

  const { size, results } = readBatchResultsSince(logFile, state.offset || 0);
  if (size === null) return { switched: false, reason: "no-log" };
  if (size < (state.offset || 0)) {
    await kv.set(KV_KEY, { ...state, offset: 0 });
    return { switched: false, reason: "log-rotated" };
  }

  const nextProxy = shouldSwitchKiroFarmProxy({
    proxy,
    batches: results,
    nowMs,
    lastSwitchAt: Number(state.switchedAt) || 0,
    minBatches: failBatches(),
    minInterval: minIntervalMs(),
  });
  if (nextProxy === null) return { switched: false, reason: "healthy-or-warming-up" };

  const merged = { ...config, kiroFarmProxy: nextProxy };
  await persistConfig(merged);
  applyEnv(merged);
  const nextState = {
    proxy: nextProxy,
    switchedAt: nowMs,
    offset: size,
    pendingPid: currentPid,
  };
  await kv.set(KV_KEY, nextState);

  const from = proxy ? "PROXY" : "DIRECT";
  const to = nextProxy ? "PROXY" : "DIRECT";
  console.log(`[KIRO_FARM] ${from} → ${to} (${failBatches()} batch terakhir 0 sukses)`);
  return { switched: true, proxy: nextProxy, from, to };
}
