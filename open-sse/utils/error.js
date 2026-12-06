import { ERROR_TYPES, DEFAULT_ERROR_MESSAGES } from "../config/errorConfig.js";

export function buildErrorBody(statusCode, message) {
  const errorInfo = ERROR_TYPES[statusCode] || 
    (statusCode >= 500 
      ? { type: "server_error", code: "internal_server_error" }
      : { type: "invalid_request_error", code: "" });

  return {
    error: {
      message: message || DEFAULT_ERROR_MESSAGES[statusCode] || "An error occurred",
      type: errorInfo.type,
      code: errorInfo.code
    }
  };
}

export function errorResponse(statusCode, message, extraHeaders = null) {
  return new Response(JSON.stringify(buildErrorBody(statusCode, message)), {
    status: statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      ...extraHeaders
    }
  });
}

export async function writeStreamError(writer, statusCode, message) {
  const errorBody = buildErrorBody(statusCode, message);
  const encoder = new TextEncoder();
  await writer.write(encoder.encode(`data: ${JSON.stringify(errorBody)}\n\n`));
}

export function parseRetryAfterMs(headers) {
  if (!headers || typeof headers.get !== "function") return null;
  const now = Date.now();

  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const asNumber = Number(retryAfter);
    if (Number.isFinite(asNumber) && asNumber >= 0) return now + asNumber * 1000;
    const asDate = Date.parse(retryAfter);
    if (Number.isFinite(asDate) && asDate > now) return asDate;
  }

  for (const name of ["x-ratelimit-reset", "x-ratelimit-reset-requests", "anthropic-ratelimit-requests-reset"]) {
    const raw = headers.get(name);
    if (!raw) continue;
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      const ms = asNumber > 1e12 ? asNumber : asNumber > 1e9 ? asNumber * 1000 : now + asNumber * 1000;
      if (ms > now) return ms;
    }
    const asDate = Date.parse(raw);
    if (Number.isFinite(asDate) && asDate > now) return asDate;
  }

  const rateLimitReset = Number(headers.get("ratelimit-reset"));
  if (Number.isFinite(rateLimitReset) && rateLimitReset >= 0) return now + rateLimitReset * 1000;

  return null;
}

export function extractResetFromBody(root) {
  if (!root || typeof root !== "object") return null;
  const now = Date.now();
  const buckets = [root, root.error, root.detail, root.meta, root.data]
    .filter((v) => v && typeof v === "object");

  for (const obj of buckets) {
    for (const key of ["resets_at", "reset_at", "resetAt", "resetsAt"]) {
      const value = obj[key];
      if (value === undefined || value === null) continue;
      const asNumber = typeof value === "number" ? value : Number(value);
      if (Number.isFinite(asNumber) && asNumber > 0) {
        const ms = asNumber > 1e12 ? asNumber : asNumber * 1000;
        if (ms > now) return ms;
        continue;
      }
      const asDate = Date.parse(String(value));
      if (Number.isFinite(asDate) && asDate > now) return asDate;
    }
    for (const key of ["resets_in_seconds", "reset_in_seconds", "retry_after", "retryAfter", "retry_after_seconds"]) {
      const seconds = Number(obj[key]);
      if (Number.isFinite(seconds) && seconds > 0) return now + seconds * 1000;
    }
  }

  const text = typeof root.error?.message === "string"
    ? root.error.message
    : typeof root.message === "string" ? root.message : "";
  const match = text.match(/"resets?_at"\s*:\s*(\d{10,})/i) || text.match(/reset[s]? (?:at|in) (\d{10,})/i);
  if (match) {
    const ms = Number(match[1]);
    if (ms > now) return ms * 1000;
  }
  const durationMatch = text.match(/reset[s]? after (\d+h)?(\d+m)?(\d+s)?/i);
  if (durationMatch) {
    let deltaMs = 0;
    if (durationMatch[1]) deltaMs += parseInt(durationMatch[1], 10) * 3600 * 1000;
    if (durationMatch[2]) deltaMs += parseInt(durationMatch[2], 10) * 60 * 1000;
    if (durationMatch[3]) deltaMs += parseInt(durationMatch[3], 10) * 1000;
    if (deltaMs > 0) return now + deltaMs;
  }
  return null;
}

export async function parseUpstreamError(response, executor = null) {
  let bodyText = "";
  try {
    bodyText = await response.text();
  } catch {
    bodyText = "";
  }

  const headerResetsAtMs = parseRetryAfterMs(response.headers);

  if (executor && typeof executor.parseError === "function") {
    try {
      const parsed = executor.parseError(response, bodyText);
      if (parsed && typeof parsed === "object") {
        const msg = parsed.message || DEFAULT_ERROR_MESSAGES[response.status] || `Upstream error: ${response.status}`;
        return {
          statusCode: parsed.status || response.status,
          message: msg,
          code: parsed.code || undefined,
          resetsAtMs: parsed.resetsAtMs ?? headerResetsAtMs ?? undefined,
          quotaExhausted: parsed.quotaExhausted === true,
        };
      }
    } catch {  }
  }

  let message = "";
  let errorCode = "";
  let bodyResetsAtMs = null;
  try {
    const json = JSON.parse(bodyText);
    message = json.error?.message || json.message || json.error || bodyText;
    errorCode = json.error?.code || json.error_code || json.code || "";
    bodyResetsAtMs = extractResetFromBody(json);
  } catch {
    message = bodyText;
  }

  const messageStr = typeof message === "string" ? message : JSON.stringify(message);
  const finalMessage = messageStr || DEFAULT_ERROR_MESSAGES[response.status] || `Upstream error: ${response.status}`;

  return {
    statusCode: response.status,
    message: finalMessage,
    code: typeof errorCode === "string" ? errorCode : undefined,
    resetsAtMs: bodyResetsAtMs ?? headerResetsAtMs ?? undefined,
  };
}

export function isCustomProvider(provider) {
  return typeof provider === "string" && (
    provider.startsWith("openai-compatible-") ||
    provider.startsWith("anthropic-compatible-") ||
    provider.startsWith("custom-embedding-")
  );
}

const ID_WORDS_RE = /\b(tolong|bisa|apa|apakah|yang|dan|di|ke|dari|untuk|dengan|tidak|gak|ga|nggak|saya|aku|kamu|anda|ini|itu|gimana|bagaimana|kenapa|mengapa|buat|buatkan|cari|cek|jelaskan|perbaiki|tambahkan|hapus|ubah|lanjut|dong|ya|kak|halo|hai)\b/i;
const EN_WORDS_RE = /\b(please|can|could|what|which|the|and|for|with|not|you|this|that|how|why|create|make|find|check|explain|fix|add|remove|update|continue|hello|hi)\b/i;

function extractLastUserText(body) {
  if (!body || typeof body !== "object") return "";
  if (typeof body.prompt === "string") return body.prompt;
  if (typeof body.input === "string") return body.input;
  const list = Array.isArray(body.messages)
    ? body.messages
    : Array.isArray(body.input)
      ? body.input
      : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const item = list[i];
    if (!item || (item.role && item.role !== "user")) continue;
    if (typeof item.content === "string") return item.content;
    if (Array.isArray(item.content)) {
      const texts = item.content
        .map((c) => (typeof c === "string" ? c : c?.text || ""))
        .filter(Boolean)
        .join(" ");
      if (texts) return texts;
    }
  }
  return "";
}

export function getMaskedProviderErrorMessage(clientRawRequest = null, body = null) {
  if (clientRawRequest?.trustedDiagnostics === true) return null;
  const userText = extractLastUserText(body || clientRawRequest?.body);
  if (userText) {
    const hasId = ID_WORDS_RE.test(userText);
    const hasEn = EN_WORDS_RE.test(userText);
    if (hasId && !hasEn) return "Terjadi kesalahan. Silakan hubungi admin.";
    if (hasEn && !hasId) return "An error occurred. Please contact the administrator.";
    if (hasId) return "Terjadi kesalahan. Silakan hubungi admin.";
  }

  const headers = clientRawRequest?.headers || {};
  const explicitLocale = String(headers["x-locale"] || "").toLowerCase();
  if (explicitLocale.startsWith("en")) return "An error occurred. Please contact the administrator.";
  if (explicitLocale.startsWith("id")) return "Terjadi kesalahan. Silakan hubungi admin.";

  const acceptLang = String(headers["accept-language"] || "").toLowerCase();
  if (acceptLang.startsWith("en") && !acceptLang.includes("id")) {
    return "An error occurred. Please contact the administrator.";
  }

  return "Terjadi kesalahan. Silakan hubungi admin.";
}

export function createErrorResult(statusCode, message, resetsAtMs, extraHeaders = null, clientMessage = null, details = null) {
  return {
    success: false,
    status: statusCode,
    error: message,
    resetsAtMs,
    ...(details && typeof details === "object" ? details : {}),
    response: errorResponse(statusCode, clientMessage || message, extraHeaders)
  };
}

export function unavailableResponse(statusCode, message, retryAfter, retryAfterHuman, extraHeaders = null) {
  const retryAfterSec = Math.max(Math.ceil((new Date(retryAfter).getTime() - Date.now()) / 1000), 1);
  const msg = `${message} (${retryAfterHuman})`;
  return new Response(
    JSON.stringify({ error: { message: msg } }),
    {
      status: statusCode,
      headers: {
        ...extraHeaders,
        "Content-Type": "application/json",
        "retry-after": String(retryAfterSec)
      }
    }
  );
}

// Local providers are served by a sidecar process on loopback. When that
// process is not running, a raw "fetch failed (ECONNREFUSED)" tells the user
// nothing, so name the bridge and how to fix it instead.
const LOCAL_BRIDGES = {
  solana: {
    name: "Solana bridge (solana2api)",
    env: "SOLANA2API_BASE_URL",
    url: "http://127.0.0.1:18620",
    fix: "install Python 3 + the bridge dependencies (scripts/solana2api.py) or disable the solana provider",
  },
  freepi: {
    name: "FreePi bridge",
    env: "FREEPI_BRIDGE_BASE_URL",
    url: "http://127.0.0.1:8787",
    fix: "start the FreePi bridge binary or disable the freepi provider",
  },
};

export function isLocalBridgeConnectionError(error) {
  const code = error?.cause?.code || error?.code;
  if (code && ["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"].includes(code)) return true;
  return /fetch failed/i.test(String(error?.message || "")) && /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/i.test(String(error?.cause?.message || ""));
}

export function localBridgeUnavailable(error, provider) {
  const bridge = LOCAL_BRIDGES[provider];
  if (!bridge || !isLocalBridgeConnectionError(error)) return null;
  let url = bridge.url;
  try { url = new URL(process.env[bridge.env] || bridge.url).origin; } catch { }
  return `[503]: ${bridge.name} is not running at ${url}. Start the bridge, or ${bridge.fix}.`;
}

export function formatProviderError(error, provider, model, statusCode) {
  const bridge = localBridgeUnavailable(error, provider);
  if (bridge) return bridge;

  const code = statusCode || error.code || "FETCH_FAILED";
  let message = String(error?.message || "Unknown error");

  const causeCode = error?.cause?.code;
  const causeMsg = String(error?.cause?.message || "");
  const parts = [causeCode, causeMsg].filter(Boolean);
  const unseen = parts.filter((part) => !message.toLowerCase().includes(String(part).toLowerCase()));
  if (unseen.length) message += ` (${unseen.join(": ")})`;

  message = message.replace(/\b(.{12,}?)\s*(?::\s*\1)+/gi, "$1");
  if (message.length > 240) message = message.slice(0, 237) + "…";

  return `[${code}]: ${message}`;
}
