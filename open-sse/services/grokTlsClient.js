import { loadRuntimeDep } from "./lazyRuntime.js";

const GROK_TLS_BROWSER = "chrome_146";
const GROK_TLS_OS = "macos";

export const GROK_TLS_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36";

let sessionPromise = null;

async function loadSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const wreq = await loadRuntimeDep("wreq-js");
      if (typeof wreq.createSession !== "function") {
        throw new Error("wreq-js runtime is missing createSession");
      }
      return wreq.createSession({ browser: GROK_TLS_BROWSER, os: GROK_TLS_OS });
    })().catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}

export class GrokTlsUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = "GrokTlsUnavailableError";
  }
}

export function isCloudflareChallenge(text) {
  return typeof text === "string" && /just a moment|attention required|cf-mitigated/i.test(text);
}

export async function grokTlsFetch(url, { method = "GET", headers = {}, body, timeoutMs = 120000, signal } = {}) {
  let session;
  try {
    session = await loadSession();
  } catch (error) {
    throw new GrokTlsUnavailableError(
      `wreq-js unavailable (${error instanceof Error ? error.message : "unknown"}) — install the optional wreq-js dependency to use Grok Web`
    );
  }

  const options = {
    method: method.toUpperCase(),
    headers,
    redirect: "follow",
    timeout: timeoutMs,
  };
  if (body !== undefined) options.body = body;
  if (signal) options.signal = signal;

  const res = await session.fetch(url, options);
  const buffer = await res.arrayBuffer();
  const responseHeaders = {};
  try {
    if (res.headers && typeof res.headers.forEach === "function") {
      res.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
    }
  } catch {
  }
  return new Response(buffer, { status: res.status, headers: responseHeaders });
}
