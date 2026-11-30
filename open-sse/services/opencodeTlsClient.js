
import { loadRuntimeDep } from "./lazyRuntime.js";

const OPENCODE_CIPHER_LIST = [
  "TLS_AES_128_GCM_SHA256",
  "TLS_AES_256_GCM_SHA384",
  "TLS_CHACHA20_POLY1305_SHA256",
  "ECDHE-ECDSA-AES128-GCM-SHA256",
  "ECDHE-RSA-AES128-GCM-SHA256",
  "ECDHE-ECDSA-AES256-GCM-SHA384",
  "ECDHE-RSA-AES256-GCM-SHA384",
  "ECDHE-ECDSA-CHACHA20-POLY1305",
  "ECDHE-RSA-CHACHA20-POLY1305",
  "ECDHE-ECDSA-AES128-SHA",
  "ECDHE-RSA-AES128-SHA",
  "ECDHE-ECDSA-AES256-SHA",
  "ECDHE-RSA-AES256-SHA",
  "AES128-GCM-SHA256",
  "AES256-GCM-SHA384",
  "AES128-SHA",
  "AES256-SHA",
].join(":");

const DEFAULT_TIMEOUT_MS = Number(process.env.OPENCODE_TIMEOUT_MS) || 120000;
const STALL_MS = Number(process.env.OPENCODE_STALL_MS) || 45000;

const sessionsByProxy = new Map();
const SESSIONS_MAX = 8;

export class OpencodeTlsUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = "OpencodeTlsUnavailableError";
  }
}

function normalizeProxyKey(proxyUrl) {
  const raw = typeof proxyUrl === "string" ? proxyUrl.trim() : "";
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch {
    return raw;
  }
}

async function buildSession(proxyUrl) {
  const wreq = await loadRuntimeDep("wreq-js");
  if (typeof wreq.createSession !== "function") {
    throw new Error("wreq-js runtime is missing createSession");
  }
  const session = await wreq.createSession({
    emulation: { tlsOptions: { cipherList: OPENCODE_CIPHER_LIST } },
    ...(proxyUrl ? { proxy: proxyUrl } : {}),
  });
  return Object.assign(session, { __proxyKey: normalizeProxyKey(proxyUrl) });
}

async function loadSession(proxyUrl = "") {
  const key = normalizeProxyKey(proxyUrl);
  if (!sessionsByProxy.has(key)) {
    if (sessionsByProxy.size >= SESSIONS_MAX) {
      const oldestKey = sessionsByProxy.keys().next().value;
      const oldest = sessionsByProxy.get(oldestKey);
      sessionsByProxy.delete(oldestKey);
      oldest?.then?.((session) => session.close?.()).catch(() => {});
    }
    const promise = buildSession(proxyUrl).catch((error) => {
      sessionsByProxy.delete(key);
      throw error;
    });
    sessionsByProxy.set(key, promise);
  }
  return sessionsByProxy.get(key);
}

function dropOpencodeTlsSession(proxyUrl) {
  const key = normalizeProxyKey(proxyUrl);
  const pending = sessionsByProxy.get(key);
  sessionsByProxy.delete(key);
  pending?.then?.((session) => session.close?.()).catch(() => {});
}

export function resetOpencodeTlsSession() {
  const pending = [...sessionsByProxy.values()];
  sessionsByProxy.clear();
  for (const promise of pending) promise?.then?.((session) => session.close?.()).catch(() => {});
}

const EARLY_STREAM_FAILURE_RE =
  /broken pipe|stream closed|error decoding response body|error reading a body from connection|operation timed out|request or response body error/i;

function withStallTimeout(promise, ms) {
  let timer;
  const watchdog = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("OpenCode upstream stalled: no response chunk"), { code: "STALL" })), ms);
    timer?.unref?.();
  });
  return Promise.race([promise, watchdog]).finally(() => clearTimeout(timer));
}

function resilientBody(res, retry, signal) {
  const source = res?.body;
  if (!source || typeof source.getReader !== "function" || !res.ok) return source;

  let reader = source.getReader();
  let gotChunk = false;
  let retries = 0;
  return new ReadableStream({
    async pull(controller) {
      for (;;) {
        try {
          const { done, value } = await withStallTimeout(reader.read(), STALL_MS);
          if (done) { controller.close(); return; }
          gotChunk = true;
          controller.enqueue(value);
          return;
        } catch (error) {
          const detail = `${error?.message || ""} ${error?.cause?.message || ""}`;
          const stalled = error?.code === "STALL" || /operation timed out|request or response body error/i.test(detail);
          if (!gotChunk && stalled && retries < 1 && !signal?.aborted) {
            retries++;
            try { await reader.cancel?.(); } catch {  }
            try {
              const replay = await retry();
              if (replay?.body && typeof replay.body.getReader === "function") {
                reader = replay.body.getReader();
                continue;
              }
            } catch {  }
          }
          controller.error(stalled && gotChunk ? new Error("OpenCode upstream stalled after a partial response") : error);
          return;
        }
      }
    },
    cancel(reason) { return reader.cancel(reason); }
  });
}

export async function opencodeTlsFetch(url, init = {}, { signal, timeoutMs = DEFAULT_TIMEOUT_MS, proxyUrl = "" } = {}) {
  let session;
  try {
    session = await loadSession(proxyUrl);
  } catch (error) {
    throw new OpencodeTlsUnavailableError(
      `wreq-js unavailable (${error instanceof Error ? error.message : "unknown"}) — install the optional wreq-js dependency to reach the OpenCode free tier`
    );
  }

  const options = {
    method: init.method || "GET",
    headers: init.headers,
    redirect: "follow",
    timeout: timeoutMs,
  };
  if (init.body !== undefined) options.body = init.body;
  if (signal) options.signal = signal;

  let res;
  try {
    res = await session.fetch(url, options);
  } catch (error) {
    const stalled = /timed out|timeout/i.test(`${error?.message || ""} ${error?.cause?.message || ""}`);
    if (!stalled || signal?.aborted) throw error;
    dropOpencodeTlsSession(proxyUrl);
    const fresh = await loadSession(proxyUrl);
    res = await fresh.fetch(url, options);
  }
  const headers = {};
  res.headers?.forEach?.((value, key) => {
    headers[key] = value;
  });
  if (proxyUrl) headers["x-9r-proxy-via"] = session.__proxyKey || "wreq-js-proxy";
  const retry = async () => {
    dropOpencodeTlsSession(proxyUrl);
    const fresh = await loadSession(proxyUrl);
    return fresh.fetch(url, options);
  };
  return new Response(resilientBody(res, retry, signal), { status: res.status, statusText: res.statusText, headers });
}

export const __test__ = { OPENCODE_CIPHER_LIST, normalizeProxyKey, sessionsByProxy, resilientBody, dropOpencodeTlsSession };
