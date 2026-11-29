import { HTTP_STATUS, RETRY_CONFIG, DEFAULT_RETRY_CONFIG, resolveRetryEntry, RETRY_AFTER_CAP_MS, FETCH_CONNECT_TIMEOUT_MS } from "../config/runtimeConfig.js";
import { parseRetryAfterMs } from "../utils/error.js";
import { shouldRefreshCredentials } from "../services/oauthCredentialManager.js";
import { proxyAwareFetch } from "../utils/proxyFetch.js";
import { dbg } from "../utils/debugLog.js";
import { ANTHROPIC_API_VERSION, OPENAI_COMPAT_BASE, ANTHROPIC_COMPAT_BASE } from "../providers/shared.js";
import { resolveOpenAICompatibleApiType } from "../services/provider.js";
import { prepareUpstreamBody } from "../utils/upstreamBodyLimit.js";
import { BODY_TRIMMED_HEADER } from "../config/upstreamBodyLimits.js";

const FIRST_CHUNK_TIMEOUT_MS = Number(process.env.UPSTREAM_FIRST_CHUNK_TIMEOUT_MS) || 45000;
const STREAM_IDLE_TIMEOUT_MS = Number(process.env.UPSTREAM_STREAM_IDLE_TIMEOUT_MS) || 60000;

export async function guardStream(response, { firstChunkMs = FIRST_CHUNK_TIMEOUT_MS, idleMs = STREAM_IDLE_TIMEOUT_MS } = {}) {
  const reader = response.body.getReader();
  const readWithin = (ms, what) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`upstream stream stalled: no ${what} for ${ms}ms`)), ms);
    reader.read().then(
      (result) => { clearTimeout(timer); resolve(result); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });

  let first;
  try {
    first = await readWithin(firstChunkMs, "first chunk");
  } catch (error) {
    reader.cancel(error).catch(() => {});
    throw error;
  }

  let sentFirst = false;
  const body = new ReadableStream({
    async pull(controller) {
      try {
        if (!sentFirst) {
          sentFirst = true;
          if (first.done) controller.close();
          else controller.enqueue(first.value);
          return;
        }
        const result = await readWithin(idleMs, "chunk");
        if (result.done) controller.close();
        else controller.enqueue(result.value);
      } catch (error) {
        reader.cancel(error).catch(() => {});
        controller.error(error);
      }
    },
    cancel(reason) { return reader.cancel(reason); },
  });

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export class BaseExecutor {
  constructor(provider, config) {
    this.provider = provider;
    this.config = config;
    this.noAuth = config?.noAuth || false;
  }

  getProvider() {
    return this.provider;
  }

  getBaseUrls() {
    return this.config.baseUrls || (this.config.baseUrl ? [this.config.baseUrl] : []);
  }

  getFallbackCount() {
    return this.getBaseUrls().length || 1;
  }

  buildUrl(model, stream, urlIndex = 0, credentials = null) {
    if (this.provider?.startsWith?.("openai-compatible-")) {
      const baseUrl = credentials?.providerSpecificData?.baseUrl || OPENAI_COMPAT_BASE;
      const normalized = baseUrl.replace(/\/$/, "");
      const path = resolveOpenAICompatibleApiType(this.provider, credentials) === "responses" ? "/responses" : "/chat/completions";
      return `${normalized}${path}`;
    }
    if (this.provider?.startsWith?.("anthropic-compatible-")) {
      const baseUrl = credentials?.providerSpecificData?.baseUrl || ANTHROPIC_COMPAT_BASE;
      const normalized = baseUrl.replace(/\/$/, "");
      return `${normalized}/messages`;
    }
    const baseUrls = this.getBaseUrls();
    return baseUrls[urlIndex] || baseUrls[0] || this.config.baseUrl;
  }

  buildHeaders(credentials, stream = true) {
    const headers = {
      "Content-Type": "application/json",
      ...this.config.headers
    };

    if (this.provider?.startsWith?.("anthropic-compatible-")) {
      if (credentials.apiKey) {
        headers["x-api-key"] = credentials.apiKey;
      } else if (credentials.accessToken) {
        headers["Authorization"] = `Bearer ${credentials.accessToken}`;
      }
      if (!headers["anthropic-version"]) {
        headers["anthropic-version"] = ANTHROPIC_API_VERSION;
      }
    } else {
      if (credentials.accessToken) {
        headers["Authorization"] = `Bearer ${credentials.accessToken}`;
      } else if (credentials.apiKey) {
        headers["Authorization"] = `Bearer ${credentials.apiKey}`;
      }
    }

    if (stream) {
      headers["Accept"] = "text/event-stream";
    }

    return headers;
  }

  transformRequest(model, body, stream, credentials) {
    return body;
  }

  shouldRetry(status, urlIndex) {
    return status === HTTP_STATUS.RATE_LIMITED && urlIndex + 1 < this.getFallbackCount();
  }

  async computeRetryDelay(response, attempt, defaultDelayMs) {
    if (!response || (response.status !== HTTP_STATUS.RATE_LIMITED && response.status !== 503)) {
      return defaultDelayMs;
    }
    const resetAt = parseRetryAfterMs(response.headers);
    if (resetAt == null) return defaultDelayMs;
    const waitMs = Math.max(0, resetAt - Date.now());
    return Math.min(waitMs || defaultDelayMs, RETRY_AFTER_CAP_MS);
  }

  async refreshCredentials(credentials, log, proxyOptions = null) {
    return null;
  }

  needsRefresh(credentials) {
    return shouldRefreshCredentials(this.provider, credentials);
  }

  parseError(response, bodyText) {
    return { status: response.status, message: bodyText || `HTTP ${response.status}` };
  }

  async execute({ model, body, stream, credentials, signal, log, proxyOptions = null, providerOverrides = null, directFetch = null, _preparedCache = null }) {
    const fallbackCount = this.getFallbackCount();
    const preparedByUrl = _preparedCache || new Map();
    let lastError = null;
    let lastStatus = 0;
    const retryAttemptsByUrl = {};
    const forceFreshSocketByUrl = {};

    const retryConfig = { ...DEFAULT_RETRY_CONFIG, ...this.config.retry };

    const tryRetry = async (urlIndex, statusKey, reason, response = null) => {
      const { attempts, delayMs } = resolveRetryEntry(retryConfig[statusKey]);
      if (attempts <= 0 || retryAttemptsByUrl[urlIndex] >= attempts) return false;
      let waitMs = delayMs;
      if (response && this.computeRetryDelay) {
        const dynamic = await this.computeRetryDelay(response, retryAttemptsByUrl[urlIndex] + 1, delayMs);
        if (dynamic === false) return false;
        if (dynamic != null) waitMs = dynamic;
      }
      retryAttemptsByUrl[urlIndex]++;
      log?.debug?.("RETRY", `${reason} retry ${retryAttemptsByUrl[urlIndex]}/${attempts} after ${waitMs / 1000}s`);
      await new Promise(resolve => setTimeout(resolve, waitMs));
      return true;
    };

    for (let urlIndex = 0; urlIndex < fallbackCount; urlIndex++) {
      const url = this.buildUrl(model, stream, urlIndex, credentials);
      let prepared = preparedByUrl.get(urlIndex);
      if (!prepared) {
        prepared = prepareUpstreamBody(url, this.transformRequest(model, body, stream, credentials));
        preparedByUrl.set(urlIndex, prepared);
      }
      const transformedBody = prepared.body;
      const headers = this.buildHeaders(credentials, stream, url, model, transformedBody);
      if (providerOverrides?.headers) Object.assign(headers, providerOverrides.headers);

      if (prepared.errorResponse) {
        log?.warn?.("BODY_LIMIT", `${this.provider}/${model} | ${prepared.beforeBytes} bytes exceeds upstream limit; no request sent`);
        return { response: prepared.errorResponse, url, headers, transformedBody };
      }
      if (prepared.removedGroups) {
        log?.warn?.("BODY_LIMIT", `${this.provider}/${model} | ${prepared.beforeBytes} -> ${prepared.afterBytes} UTF-8 bytes | ${prepared.removedGroups} oldest complete turn(s) omitted; latest turn, instructions and tool schemas preserved`);
      }

      if (!retryAttemptsByUrl[urlIndex]) retryAttemptsByUrl[urlIndex] = 0;

      const connectCtrl = new AbortController();
      const timeoutMs = this.config?.timeoutMs || FETCH_CONNECT_TIMEOUT_MS;
      const connectTimer = setTimeout(() => connectCtrl.abort(new Error("fetch connect timeout")), timeoutMs);
      const mergedSignal = signal ? AbortSignal.any([signal, connectCtrl.signal]) : connectCtrl.signal;

      try {
        const bodyStr = prepared.serialized ?? JSON.stringify(transformedBody);
        const fetchT0 = Date.now();
        dbg("FETCH", `${this.provider.toUpperCase()} → ${url} | body=${Buffer.byteLength(bodyStr, "utf8")}B | connectTimeout=${timeoutMs}ms`);
        const effectiveProxyOptions = forceFreshSocketByUrl[urlIndex]
          ? { ...(proxyOptions || {}), forceFreshSocket: true }
          : proxyOptions;
        const response = await proxyAwareFetch(url, {
          method: "POST",
          headers,
          body: bodyStr,
          signal: mergedSignal,
          ...(directFetch ? { directFetch } : {}),
        }, effectiveProxyOptions);
        clearTimeout(connectTimer);
        const ct = response.headers?.get?.("content-type") || "";
        const cl = response.headers?.get?.("content-length") || "?";
        dbg("FETCH", `${this.provider.toUpperCase()} ← ${response.status} | ttft=${Date.now() - fetchT0}ms | ct=${ct} | cl=${cl}`);

        if (this.isTerminalResponse && await this.isTerminalResponse(response)) {
          return { response, url, headers, transformedBody };
        }
        if (await tryRetry(urlIndex, response.status, `status ${response.status}`, response)) {
          if (response.status === HTTP_STATUS.BAD_GATEWAY) forceFreshSocketByUrl[urlIndex] = true;
          urlIndex--;
          continue;
        }

        if (this.shouldRetry(response.status, urlIndex)) {
          log?.debug?.("RETRY", `${response.status} on ${url}, trying fallback ${urlIndex + 1}`);
          lastStatus = response.status;
          continue;
        }

        let guarded = stream && response.ok && response.body ? await guardStream(response) : response;
        if (prepared.removedGroups) {
          const responseHeaders = new Headers(guarded.headers);
          responseHeaders.set(BODY_TRIMMED_HEADER, String(prepared.removedGroups));
          guarded = new Response(guarded.body, { status: guarded.status, statusText: guarded.statusText, headers: responseHeaders });
        }
        return { response: guarded, url, headers, transformedBody };
      } catch (error) {
        clearTimeout(connectTimer);
        lastError = error;
        const isConnectTimeout = connectCtrl.signal.aborted && error.name === "AbortError";
        dbg("FETCH", `${this.provider.toUpperCase()} ✖ ${error.name}: ${error.message}${isConnectTimeout ? " (connect timeout)" : ""}`);
        if (error.name === "AbortError" && !isConnectTimeout) throw error;

        if (await tryRetry(urlIndex, HTTP_STATUS.BAD_GATEWAY, `network "${error.message}"`)) {
          forceFreshSocketByUrl[urlIndex] = true;
          urlIndex--;
          continue;
        }

        if (urlIndex + 1 < fallbackCount) {
          log?.debug?.("RETRY", `Error on ${url}, trying fallback ${urlIndex + 1}`);
          continue;
        }
        throw error;
      }
    }

    throw lastError || new Error(`All ${fallbackCount} URLs failed with status ${lastStatus}`);
  }
}

export default BaseExecutor;
