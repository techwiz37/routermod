import { Readable } from "stream";
import {
  MEMORY_CONFIG,
  OPENCODE_MAX_HOPS,
  OPENCODE_HOP_BUDGET_MS,
  FRESH_RETRY_KEEPALIVE_TIMEOUT_MS,
  STALE_SOCKET_ERROR_CODES,
  NON_STALE_SOCKET_ERROR_CODES,
  STALE_SOCKET_ERROR_SUBSTRINGS,
  resolveKeepAliveTimeouts,
  isFreshSocketReplayEnabled,
} from "../config/runtimeConfig.js";
import { dbg } from "./debugLog.js";
import { ensureClaudeCliVersion, applyClaudeCliVersion } from "./claudeCliVersion.js";
import {
  warpHop,
  warpStatus,
  warpProxyReachable,
  whenWarpStable,
  beginWarpRequest,
  releaseWarpRequest,
  waitForWarpIdle,
  ensureWarpProxyReady,
} from "@/lib/network/warpRotator.js";

const WARP_AUTO_HOP_BUDGET_MS = Number(process.env.ROUTERMOD_WARP_HOP_BUDGET_MS || OPENCODE_HOP_BUDGET_MS);
const WARP_AUTO_HOP_MAX = Number(process.env.ROUTERMOD_WARP_HOP_MAX || OPENCODE_MAX_HOPS);

function isRouterModWarpProxy(proxyUrl) {
  try {
    const u = new URL(proxyUrl);
    const port = String(process.env.ROUTERMOD_WARP_PORT || 40000);
    const host = u.hostname.replace(/^\[|\]$/g, "");
    return (host === "127.0.0.1" || host === "localhost" || host === "::1")
      && (u.port || (u.protocol === "https:" ? "443" : "80")) === port;
  } catch { return false; }
}

const HOP_DISRUPTION_RE = /broken pipe|econnreset|econnrefused|connection error|stream closed|socket closed|sendrequest|und_err_socket|proxy required but failed/i;

function isHopDisruption(error) {
  if (!error || error?.name === "AbortError") return false;
  const message = `${error?.message || ""} ${error?.cause?.message || ""}`;
  return HOP_DISRUPTION_RE.test(message);
}

async function retryAfterHop(url, options, once) {
  const maxAttempts = WARP_AUTO_HOP_MAX;
  const deadline = Date.now() + WARP_AUTO_HOP_BUDGET_MS;
  for (let attempt = 1; attempt <= maxAttempts && Date.now() < deadline; attempt++) {
    try {
      return await once();
    } catch (error) {
      const replaySafe = isBodyReplaySafe(options?.body);
      if (!replaySafe || !isHopDisruption(error) || options?.signal?.aborted || attempt >= maxAttempts) throw error;
      console.log(`[WARP-HOP] tunnel dropped mid-request (${String(error?.message || error).slice(0, 110)}) — rotating then retry ${attempt}/${maxAttempts}: ${safeTargetHost(url)}`);
      await whenWarpStable().catch(() => {});
      const detail = `${error?.message || ""} ${error?.cause?.message || ""}`;
      if (/proxyconnect|connection refused|econnrefused|proxy required but failed/i.test(detail)) {
        console.log(`[WARP-HOP] proxy unreachable — reconnecting tunnel then retry ${attempt}/${maxAttempts}`);
        await ensureWarpProxyReady().catch(() => {});
      }
      const hop = await warpHop().catch((e) => ({ ok: false, changed: false, error: e?.message }));
      console.log(`[WARP-HOP] disruption hop ${attempt}/${maxAttempts}: ${hop?.oldIp || "?"} → ${hop?.newIp || "?"} (changed=${hop?.changed}${hop?.error ? `, ${hop.error}` : ""})`);
      proxyDispatchers.clear();
      await new Promise((resolve) => setTimeout(resolve, Math.min(250 * attempt, 1000)));
    }
  }
  return once();
}

function withWarpTracking(response, onRelease) {
  if (!response?.body || typeof response.body.pipeThrough !== "function") {
    onRelease();
    return response;
  }
  let released = false;
  const release = () => { if (!released) { released = true; onRelease(); } };
  const tracked = response.body.pipeThrough(new TransformStream({
    flush() { release(); },
    cancel() { release(); },
  }));
  return new Response(tracked, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function warpHopAndRetry(url, options, proxyUrl, once, onBeforeHop, onAfterHop) {
  const deadline = Date.now() + WARP_AUTO_HOP_BUDGET_MS;
  for (let hop = 1; hop <= WARP_AUTO_HOP_MAX && Date.now() < deadline; hop++) {
    const res = await once();
    if (res?.status !== 429 || options?.signal?.aborted) return res;

    try { await res.body?.cancel?.(); } catch {  }
    onBeforeHop?.();
    await waitForWarpIdle();

    console.log(`[WARP-HOP] HTTP 429 from ${safeTargetHost(url)} — rotating WARP IP (${hop}/${WARP_AUTO_HOP_MAX})`);
    let result;
    try { result = await warpHop(); }
    catch (error) {
      console.log(`[WARP-HOP] failed on ${hop}/${WARP_AUTO_HOP_MAX}, continuing: ${error?.message || error}`);
      onAfterHop?.();
      continue;
    }
    onAfterHop?.();
    console.log(`[WARP-HOP] ${hop}/${WARP_AUTO_HOP_MAX} ${result?.oldIp || "?"} → ${result?.newIp || "?"} (changed=${result?.changed})`);
    if (!result?.ok || !result?.changed) {
      proxyDispatchers.clear();
      continue;
    }

    proxyDispatchers.clear();
  }
  return once();
}

const CLAUDE_UA_PROBE = /claude-cli\/\d/;
function hasClaudeCliHeader(headers) {
  if (!headers) return false;
  const values = headers instanceof Headers ? [...headers.values()] : Array.isArray(headers) ? headers.map((h) => h[1]) : Object.values(headers);
  return values.some((v) => typeof v === "string" && CLAUDE_UA_PROBE.test(v));
}

const proxyDispatchers = new Map();
const directDispatchers = new Map();

export function resetDirectDispatchersForTests() {
  directDispatchers.clear();
  proxyDispatchers.clear();
}

export function isStaleSocketError(error) {
  if (!error || error.name === "AbortError" || isTlsCertError(error)) return false;
  const code = error?.cause?.code || error?.code || "";
  if (NON_STALE_SOCKET_ERROR_CODES.has(code)) return false;
  if (STALE_SOCKET_ERROR_CODES.has(code)) return true;
  const msg = `${error?.message || ""} ${error?.cause?.message || ""}`.toLowerCase();
  return STALE_SOCKET_ERROR_SUBSTRINGS.some((sub) => msg.includes(sub));
}

let undiciFetch = null;
async function rawFetch(url, options) {
  undiciFetch ??= (await import("undici")).fetch;
  return undiciFetch(url, options);
}


const DNS_CACHE = new Map();
const TLS_CERT_ERRORS = new Set([
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function isTlsCertError(err) {
  const code = err?.cause?.code || err?.code;
  return TLS_CERT_ERRORS.has(code);
}
const MITM_BYPASS_HOSTS = [
  "cloudcode-pa.googleapis.com",
  "daily-cloudcode-pa.googleapis.com",
  "api.individual.githubcopilot.com",
  "q.us-east-1.amazonaws.com",
  "codewhisperer.us-east-1.amazonaws.com",
  "api2.cursor.sh",
];
const GOOGLE_DNS_SERVERS = ["8.8.8.8", "8.8.4.4"];
const HTTPS_PORT = 443;
const HTTP_SUCCESS_MIN = 200;
const HTTP_SUCCESS_MAX = 300;

function normalizeString(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

function safeProxyHost(proxyUrl) {
  try {
    const parsed = new URL(String(proxyUrl));
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch {
    return "unparseable-proxy-url";
  }
}

function safeTargetHost(url) {
  try {
    return new URL(typeof url === "string" ? url : url.toString()).host;
  } catch {
    return "unparseable-url";
  }
}

async function resolveRealIP(hostname) {
  const cached = DNS_CACHE.get(hostname);
  if (cached && Date.now() < cached.expiry) return cached.ip;

  try {
    const dns = await import("dns");
    const { promisify } = await import("util");
    const resolver = new dns.Resolver();
    resolver.setServers(GOOGLE_DNS_SERVERS);
    const resolve4 = promisify(resolver.resolve4.bind(resolver));
    const addresses = await resolve4(hostname);
    DNS_CACHE.set(hostname, { ip: addresses[0], expiry: Date.now() + MEMORY_CONFIG.dnsCacheTtlMs });
    return addresses[0];
  } catch (error) {
    console.warn(`[ProxyFetch] DNS resolve failed for ${hostname}:`, error.message);
    return null;
  }
}

function shouldBypassMitmDns(url) {
  try {
    const hostname = new URL(url).hostname;
    return MITM_BYPASS_HOSTS.some(host => hostname.includes(host));
  } catch { return false; }
}

function shouldBypassByNoProxy(targetUrl, noProxyValue) {
  const noProxy = normalizeString(noProxyValue);
  if (!noProxy) return false;

  let hostname;
  try { hostname = new URL(targetUrl).hostname.toLowerCase(); } catch { return false; }
  const patterns = noProxy.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);

  return patterns.some((pattern) => {
    if (pattern === "*") return true;
    if (pattern.startsWith(".")) return hostname.endsWith(pattern) || hostname === pattern.slice(1);
    return hostname === pattern || hostname.endsWith(`.${pattern}`);
  });
}

function getEnvProxyUrl(targetUrl) {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  if (shouldBypassByNoProxy(targetUrl, noProxy)) return null;

  let protocol;
  try { protocol = new URL(targetUrl).protocol; } catch { return null; }

  if (protocol === "https:") {
    return process.env.HTTPS_PROXY || process.env.https_proxy ||
      process.env.ALL_PROXY || process.env.all_proxy;
  }

  return process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy;
}

function normalizeProxyUrl(proxyUrl) {
  const normalizedInput = normalizeString(proxyUrl);
  if (!normalizedInput) return null;

  try {

    new URL(normalizedInput);
    return normalizedInput;
  } catch {
    return `http://${normalizedInput}`;
  }
}

function resolveConnectionProxyUrl(targetUrl, proxyOptions) {
  const enabled = proxyOptions?.enabled === true || proxyOptions?.connectionProxyEnabled === true;
  if (!enabled) return null;

  const proxyUrlRaw = normalizeString(proxyOptions?.url ?? proxyOptions?.connectionProxyUrl);
  if (!proxyUrlRaw) return null;

  const noProxy = normalizeString(proxyOptions?.noProxy ?? proxyOptions?.connectionNoProxy);
  if (noProxy && shouldBypassByNoProxy(targetUrl, noProxy)) return null;

  return normalizeProxyUrl(proxyUrlRaw);
}

const TLS_ECDH_CURVE = process.env.NINEROUTER_TLS_ECDH_CURVE || "X25519:prime256v1:secp384r1";
const TLS_COMPAT_CURVES = "X25519:P-256:P-384";
const compatTlsHosts = new Set();

function hostOf(url) {
  try {
    return new URL(typeof url === "string" ? url : url.toString()).host;
  } catch {
    return "";
  }
}

function isTlsResetError(err) {
  const code = err?.cause?.code || err?.code;
  return code === "ECONNRESET" || code === "UND_ERR_SOCKET" || code === "EPIPE";
}

const EYEBALLS_CONNECT = { autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 250 };
function buildConnectOptions(insecure, curve = TLS_ECDH_CURVE) {
  return { ...EYEBALLS_CONNECT, ecdhCurve: curve, ...(insecure ? { rejectUnauthorized: false } : {}) };
}

function evictOldest(cacheMap) {
  if (cacheMap.size >= MEMORY_CONFIG.proxyDispatchersMaxSize) {
    cacheMap.delete(cacheMap.keys().next().value);
  }
}

async function getOrCreateDirectAgent(key, insecure, keepAliveTimeout, keepAliveMaxTimeout, curve = TLS_ECDH_CURVE) {
  const cached = directDispatchers.get(key);
  if (cached) return cached;
  const { Agent } = await import("undici");
  evictOldest(directDispatchers);
  const agent = new Agent({
    connect: buildConnectOptions(insecure, curve),
    keepAliveTimeout,
    keepAliveMaxTimeout,
  });
  directDispatchers.set(key, agent);
  return agent;
}

export function getDirectDispatcher(insecure = false) {
  const { keepAliveTimeout, keepAliveMaxTimeout } = resolveKeepAliveTimeouts();
  const key = `direct::${insecure ? "insecure" : "secure"}::${keepAliveTimeout}::${keepAliveMaxTimeout}`;
  return getOrCreateDirectAgent(key, insecure, keepAliveTimeout, keepAliveMaxTimeout);
}

export function getFreshRetryDispatcher(insecure = false) {
  const key = `fresh::${insecure ? "insecure" : "secure"}`;
  return getOrCreateDirectAgent(
    key,
    insecure,
    FRESH_RETRY_KEEPALIVE_TIMEOUT_MS,
    FRESH_RETRY_KEEPALIVE_TIMEOUT_MS
  );
}

function getCompatTlsDispatcher(insecure = false) {
  const { keepAliveTimeout, keepAliveMaxTimeout } = resolveKeepAliveTimeouts();
  const key = `compat::${insecure ? "insecure" : "secure"}::${keepAliveTimeout}::${keepAliveMaxTimeout}`;
  return getOrCreateDirectAgent(key, insecure, keepAliveTimeout, keepAliveMaxTimeout, TLS_COMPAT_CURVES);
}

async function getDispatcher(proxyUrl, insecure = false, forceFreshSocket = false) {
  const normalized = normalizeProxyUrl(proxyUrl);
  if (!normalized) {
    return forceFreshSocket ? getFreshRetryDispatcher(insecure) : getDirectDispatcher(insecure);
  }

  const key = `${normalized}::${insecure ? "insecure" : "secure"}`;
  if (!proxyDispatchers.has(key)) {
    if (proxyDispatchers.size >= MEMORY_CONFIG.proxyDispatchersMaxSize) {
      proxyDispatchers.delete(proxyDispatchers.keys().next().value);
    }
    const { ProxyAgent } = await import("undici");
    const dispatcher = new ProxyAgent({
      uri: normalized,
      connect: EYEBALLS_CONNECT,
      requestTls: { ecdhCurve: TLS_ECDH_CURVE, ...(insecure ? { rejectUnauthorized: false } : {}) },
    });
    proxyDispatchers.set(key, dispatcher);
  }

  return proxyDispatchers.get(key);
}

function isBodyReplaySafe(body) {
  return !(body && typeof body.getReader === "function" && body.locked);
}

async function fetchWithTlsFallback(url, options, proxyUrl, forceFreshSocket = false) {
  try {
    if (!proxyUrl && options.directFetch) return await options.directFetch(url, options);
    if (!proxyUrl && compatTlsHosts.has(hostOf(url))) {
      return await rawFetch(url, { ...options, dispatcher: await getCompatTlsDispatcher(false) });
    }
    const dispatcher = await getDispatcher(proxyUrl, false, forceFreshSocket);
    return await rawFetch(url, { ...options, dispatcher });
  } catch (err) {
    const host = hostOf(url);
    if (
      !proxyUrl
      && !options.directFetch
      && host
      && !compatTlsHosts.has(host)
      && !options.signal?.aborted
      && isBodyReplaySafe(options.body)
      && isTlsResetError(err)
    ) {
      try {
        const res = await rawFetch(url, { ...options, dispatcher: await getCompatTlsDispatcher(false) });
        compatTlsHosts.add(host);
        dbg("FETCH", `${host} resets X25519-only TLS; using standard curves from now on`);
        return res;
      } catch {
      }
    }
    const isStrictSsl = options.strictTls === true || process.env.STRICT_SSL === "true" || process.env.STRICT_SSL === "1";
    if (!isStrictSsl && isTlsCertError(err)) {
      if (!isBodyReplaySafe(options.body)) {
        throw err;
      }
      console.warn(`[ProxyFetch] TLS cert verification failed (${err.cause?.code || err.code}), retrying with insecure TLS: ${url}`);
      const insecureDispatcher = await getDispatcher(proxyUrl, true, forceFreshSocket);
      return await rawFetch(url, { ...options, dispatcher: insecureDispatcher });
    }

    if (
      !proxyUrl
      && !forceFreshSocket
      && !options.directFetch
      && !options.signal?.aborted
      && isBodyReplaySafe(options.body)
      && isFreshSocketReplayEnabled()
      && isStaleSocketError(err)
    ) {
      dbg("FETCH", `stale keep-alive socket (${err.cause?.code || err.code || err.message}), retrying on fresh socket: ${url}`);
      return await fetchWithTlsFallback(url, options, proxyUrl, true);
    }
    throw err;
  }
}

async function createBypassRequest(parsedUrl, realIP, options) {
  const httpsModule = await import("https");
  const netModule = await import("net");
  const https = httpsModule.default ?? httpsModule;
  const net = netModule.default ?? netModule;

  return new Promise((resolve, reject) => {
    const socket = new net.Socket();

    socket.connect(HTTPS_PORT, realIP, () => {
      const reqOptions = {
        socket,
        servername: parsedUrl.hostname,
        path: parsedUrl.pathname + parsedUrl.search,
        method: options.method || "POST",
        headers: {
          ...options.headers,
          Host: parsedUrl.hostname,
        },
      };

      const req = https.request(reqOptions, (res) => {
        const response = {
          ok: res.statusCode >= HTTP_SUCCESS_MIN && res.statusCode < HTTP_SUCCESS_MAX,
          status: res.statusCode,
          statusText: res.statusMessage,
          headers: new Map(Object.entries(res.headers)),
          body: Readable.toWeb(res),
          text: async () => {
            const chunks = [];
            for await (const chunk of res) chunks.push(chunk);
            return Buffer.concat(chunks).toString();
          },
          json: async () => JSON.parse(await response.text()),
        };
        resolve(response);
      });

      req.on("error", reject);
      if (options.body) {
        req.write(typeof options.body === "string" ? options.body : JSON.stringify(options.body));
      }
      req.end();
    });

    socket.on("error", reject);
  });
}

async function proxyAwareFetchOnce(url, options = {}, proxyOptions = null) {
  if (hasClaudeCliHeader(options?.headers)) {
    void ensureClaudeCliVersion(rawFetch);
    options = { ...options, headers: applyClaudeCliVersion(options.headers) };
  }
  const targetUrl = typeof url === "string" ? url : url.toString();

  const vercelRelayUrl = normalizeString(proxyOptions?.vercelRelayUrl);
  if (vercelRelayUrl) {
    const parsed = new URL(targetUrl);
    const baseHeaders = options.headers instanceof Headers
      ? Object.fromEntries(options.headers.entries())
      : { ...(options.headers || {}) };
    const relayHeaders = {
      ...baseHeaders,
      "x-relay-target": `${parsed.protocol}//${parsed.host}`,
      "x-relay-path": `${parsed.pathname}${parsed.search}`,
    };
    return await rawFetch(vercelRelayUrl, { ...options, headers: relayHeaders });
  }

  const connectionProxyUrl = resolveConnectionProxyUrl(targetUrl, proxyOptions);
  const envProxyUrl = connectionProxyUrl ? null : normalizeProxyUrl(getEnvProxyUrl(targetUrl));
  const proxyUrl = connectionProxyUrl || envProxyUrl;
  const forceFreshSocket = proxyOptions?.forceFreshSocket === true || options?.forceFreshSocket === true;

  if (proxyUrl && options?.directFetch?.proxyCapable === true) {
    try {
      const res = await options.directFetch(url, { ...options, proxyUrl }, proxyUrl);
      const via = res?.headers?.get?.("x-9r-proxy-via");
      dbg("PROXY", `PROXY ROUTING VERIFIED | ${safeTargetHost(targetUrl)} | transport=adapter | proxy=${via || safeProxyHost(proxyUrl)} | status=${res?.status}`);
      return res;
    } catch (err) {
      if (err?.name === "OpencodeTlsUnavailableError") {
        console.warn(`[ProxyFetch] directFetch unavailable (${err.message}); failing open to native proxied fetch`);
      } else if (proxyOptions?.strictProxy === true) {
        throw new Error(`[ProxyFetch] Proxy required but failed (strictProxy=true): ${err.message}`);
      } else {
        throw err;
      }
    }
  }

  if (shouldBypassMitmDns(targetUrl)) {
    if (proxyUrl) {
      try {
        return await fetchWithTlsFallback(url, options, proxyUrl, forceFreshSocket);
      } catch (proxyError) {
        if (proxyOptions?.strictProxy === true) {
          throw new Error(`[ProxyFetch] Proxy required but failed (strictProxy=true): ${proxyError.message}`);
        }
        console.warn(`[ProxyFetch] Proxy failed, falling back to direct bypass: ${proxyError.message}`);
      }
    }
    try {
      const parsedUrl = new URL(targetUrl);
      const realIP = await resolveRealIP(parsedUrl.hostname);
      if (realIP) return await createBypassRequest(parsedUrl, realIP, options);
    } catch (error) {
      console.warn(`[ProxyFetch] MITM bypass failed: ${error.message}`);
    }
  }

  if (proxyUrl) {
    try {
      return await fetchWithTlsFallback(url, options, proxyUrl, forceFreshSocket);
    } catch (proxyError) {
      if (proxyOptions?.strictProxy === true) {
        throw new Error(`[ProxyFetch] Proxy required but failed (strictProxy=true): ${proxyError.message}`);
      }
      console.warn(`[ProxyFetch] Proxy failed, falling back to direct: ${proxyError.message}`);
      return fetchWithTlsFallback(url, options, null, forceFreshSocket);
    }
  }

  const proxyIntended = proxyOptions?.proxyPoolId
    || proxyOptions?.enabled === true
    || proxyOptions?.connectionProxyEnabled === true
    || !!normalizeString(proxyOptions?.url ?? proxyOptions?.connectionProxyUrl);
  if (proxyOptions?.strictProxy === true && proxyIntended) {
    throw new Error("[ProxyFetch] Proxy required but none resolved (strictProxy=true)");
  }

  return fetchWithTlsFallback(url, options, null, forceFreshSocket);
}

export async function proxyAwareFetch(url, options = {}, proxyOptions = null) {
  const targetUrl = typeof url === "string" ? url : url.toString();
  let proxyUrl = null;
  try {
    const connectionProxyUrl = resolveConnectionProxyUrl(targetUrl, proxyOptions);
    proxyUrl = connectionProxyUrl || normalizeProxyUrl(getEnvProxyUrl(targetUrl));
  } catch {  }

  const once = () => proxyAwareFetchOnce(url, options, proxyOptions);
  if (!proxyUrl || !isRouterModWarpProxy(proxyUrl)) return await once();

  // Without a working tunnel every attempt is refused, and the hop loop below
  // would retry up to 100 times before failing. Detect a missing/closed tunnel
  // up front so callers get a useful error instead of minutes of spinning. A
  // reachable port is enough: userspace WARP clients do not ship warp-cli.
  const reachable = await warpProxyReachable();
  if (!reachable) {
    try {
      const status = await warpStatus();
      if (!status.available) {
        throw Object.assign(
          new Error("[WARP] WARP proxy is not running: warp-cli is not installed and 127.0.0.1:40000 is closed. Start Cloudflare WARP or remove the WARP proxy from this provider."),
          { code: "WARP_UNAVAILABLE" },
        );
      }
      if (!status.connected) {
        throw Object.assign(
          new Error("[WARP] WARP tunnel is not connected and 127.0.0.1:40000 is closed. Reconnect WARP (mode proxy) before using this provider."),
          { code: "WARP_UNAVAILABLE" },
        );
      }
    } catch (error) {
      if (error?.code === "WARP_UNAVAILABLE") throw error;
    }
  }

  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 20_000);
    try {
      whenWarpStable().then(() => { clearTimeout(timer); resolve(); }, () => { clearTimeout(timer); resolve(); });
    } catch { clearTimeout(timer); resolve(); }
  });

  let held = false;
  const hold = () => { if (!held) { beginWarpRequest(); held = true; } };
  const drop = () => { if (held) { releaseWarpRequest(); held = false; } };
  hold();
  const onBeforeHop = () => drop();
  const onAfterHop = () => hold();

  try {
    const stable = () => retryAfterHop(url, options, once);
    const response = options?.directFetch?.proxyCapable === true
      ? await stable()
      : await warpHopAndRetry(url, options, proxyUrl, stable, onBeforeHop, onAfterHop);
    return withWarpTracking(response, drop);
  } catch (error) {
    drop();
    throw error;
  }
}

async function patchedFetch(url, options = {}) {
  return proxyAwareFetch(url, options, null);
}

if (globalThis.fetch !== patchedFetch) {
  globalThis.fetch = patchedFetch;
}

export default patchedFetch;
