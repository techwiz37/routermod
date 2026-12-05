/**
 * Internal vision bridge.
 *
 * FreePi's chat bridge is text-only and the FreePi account in use rejects
 * upstream image input (`image_input_not_allowed`). To still let the
 * `freepi`/`fr` GLM & DeepSeek models "read" an image, RouterMod describes the
 * image with one of its own vision-capable models (Antigravity Gemini by
 * default) and injects the description into the otherwise text-only request.
 *
 * The call is made in-process through handleChatCore so it does not consume the
 * caller's API key window or depend on the public gateway port.
 */

const DEFAULT_VISION_MODEL = (process.env.ROUTERMOD_VISION_MODEL || "antigravity/gemini-3.8-flash-low").trim();
const DEFAULT_VISION_FALLBACKS = [
  "antigravity/gemini-3.8-flash-medium",
  "antigravity/gemini-3.8-flash",
];
const VISION_MODEL_CANDIDATES = (process.env.ROUTERMOD_VISION_MODELS
  ? process.env.ROUTERMOD_VISION_MODELS.split(",")
  : DEFAULT_VISION_FALLBACKS)
  .map((entry) => entry.trim())
  .filter(Boolean);

function parseModel(value) {
  const raw = String(value || "").trim();
  const slash = raw.indexOf("/");
  if (slash > 0 && slash < raw.length - 1) {
    return { provider: raw.slice(0, slash), model: raw.slice(slash + 1) };
  }
  return { provider: "antigravity", model: raw || "gemini-3.8-flash-low" };
}

function extractText(value) {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (typeof part?.text === "string") return part.text;
        if (typeof part?.content === "string") return part.content;
        return "";
      })
      .filter(Boolean)
      .join("\n")
      .trim();
  }
  return "";
}

function extractResponseText(data) {
  if (!data) return "";
  if (typeof data === "string") {
    // Some providers answer with SSE even for non-stream probes.
    if (data.includes("data:")) {
      const parts = [];
      for (const line of data.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try { parts.push(extractResponseText(JSON.parse(payload))); } catch { /* ignore */ }
      }
      return parts.filter(Boolean).join("\n").trim();
    }
    return data.trim();
  }
  const candidates = [
    data?.choices?.[0]?.message?.content,
    data?.choices?.[0]?.delta?.content,
    data?.candidates?.[0]?.content?.parts,
    data?.output?.[0]?.content,
    data?.response,
    data?.text,
    data?.content,
  ];
  for (const candidate of candidates) {
    const text = extractText(candidate);
    if (text) return text;
  }
  return "";
}

async function readResponse(response) {
  if (!response) return "";
  try {
    if (typeof response.clone === "function") {
      const text = await response.clone().text();
      const parsed = text ? tryParse(text) : null;
      const extracted = extractResponseText(parsed ?? text);
      if (extracted) return extracted;
    }
  } catch { /* fall through */ }
  try {
    if (typeof response.json === "function") return extractResponseText(await response.json());
  } catch { /* fall through */ }
  try {
    if (typeof response.text === "function") return extractResponseText(await response.text());
  } catch { /* fall through */ }
  return "";
}

function tryParse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function visionPrompt(question) {
  const asked = String(question || "").trim();
  return [
    "You are an image reader for another language model that cannot see images.",
    "Describe the image precisely and completely: objects, people, layout, colors, charts, UI elements, and all readable text (transcribe it exactly).",
    asked ? `Then answer this request using the image: ${asked}` : "",
    "Do not mention that you are a model or that another model asked. Output only the description/answer.",
  ].filter(Boolean).join("\n");
}

async function describeOnce({ provider, model, mediaType, imageBase64, question, exclude = null }) {
  const [{ getProviderCredentials }, { checkAndRefreshToken }, { handleChatCore }] = await Promise.all([
    import("@/sse/services/auth.js"),
    import("@/sse/services/tokenRefresh.js"),
    import("../handlers/chatCore.js"),
  ]);

  const credentials = await getProviderCredentials(provider, exclude, model);
  if (!credentials || credentials.allRateLimited || credentials.endpointUnavailable) {
    return { error: credentials?.lastError || `No ${provider} vision account is available`, exhausted: true };
  }
  const connectionId = credentials.connectionId || credentials.id || null;
  let refreshed;
  try {
    refreshed = await checkAndRefreshToken(provider, credentials);
  } catch (error) {
    return { error: error?.message || String(error), connectionId, retryable: true };
  }
  if (!refreshed || !refreshed.accessToken) {
    return { error: `Could not refresh ${provider} credentials for vision`, connectionId, retryable: true };
  }

  const body = {
    model: `${provider}/${model}`,
    stream: false,
    max_tokens: 900,
    messages: [{
      role: "user",
      content: [
        { type: "text", text: visionPrompt(question) },
        { type: "image_url", image_url: { url: `data:${mediaType};base64,${imageBase64}` } },
      ],
    }],
  };

  const result = await handleChatCore({
    body,
    modelInfo: { provider, model },
    credentials: refreshed,
    log: null,
    clientRawRequest: { headers: {}, body, trustedDiagnostics: true },
    connectionId: refreshed.connectionId || connectionId,
    apiKey: null,
    sourceFormatOverride: "openai",
    promptInjections: [],
  });

  if (!result?.success || !result.response) {
    const error = result?.error || `Vision model ${provider}/${model} failed (${result?.status || "unknown"})`;
    const status = Number(result?.status) || 502;
    console.warn(`[internal-vision] ${provider}/${model} failed (${status}, ${connectionId?.slice(0, 8) || "?"}): ${error}`);
    return {
      error,
      status,
      connectionId,
      retryable: connectionId && status !== 400,
    };
  }
  const text = await readResponse(result.response);
  if (!text) {
    console.warn(`[internal-vision] ${provider}/${model} returned no text`);
    return { error: `Vision model ${provider}/${model} returned no description`, connectionId, retryable: true };
  }
  return { text };
}

/**
 * Describe an image with the first working local vision model.
 * @returns {Promise<{text?: string, error?: string}>}
 */
export async function describeImageWithInternalVision({ mediaType, imageBase64, question }) {
  const configured = VISION_MODEL_CANDIDATES.length ? VISION_MODEL_CANDIDATES : [DEFAULT_VISION_MODEL];
  const seen = new Set();
  const models = [];
  for (const raw of [`${DEFAULT_VISION_MODEL}`, ...configured]) {
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    models.push(raw);
  }

  let lastError = "";
  const MAX_ACCOUNT_ATTEMPTS = 3;
  for (const raw of models) {
    const { provider, model } = parseModel(raw);
    if (!model) continue;
    const exclude = new Set();
    for (let attempt = 0; attempt < MAX_ACCOUNT_ATTEMPTS; attempt++) {
      try {
        const result = await describeOnce({ provider, model, mediaType, imageBase64, question, exclude });
        if (result.text) return result;
        lastError = result.error || lastError;
        if (result.exhausted || !result.retryable || !result.connectionId) break;
        exclude.add(result.connectionId);
      } catch (error) {
        lastError = error?.message || String(error);
        console.warn(`[internal-vision] ${raw} threw: ${lastError}`);
        break;
      }
    }
  }
  return { error: lastError || "No internal vision model could read the image" };
}
