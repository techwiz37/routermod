import { createHash } from "node:crypto";
import { fetchImageAsBase64, parseDataUri } from "../translator/concerns/image.js";
import { describeImageWithInternalVision } from "./internalVision.js";

const FREEPI_BRIDGE_BASE_URL = "http://127.0.0.1:8787/v1/chat/completions";
const FREEPI_VISION_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const FREEPI_VISION_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const VISION_CACHE_LIMIT = 64;
const visionCache = new Map();
// Current FreePi bridges do not expose /tools/vision. Remember that for a
// while so each image does not pay for a guaranteed 404 round-trip.
let bridgeVisionMissingUntil = 0;

function getVisionEndpoint(baseUrl) {
  return new URL("/tools/vision", baseUrl || process.env.FREEPI_BRIDGE_BASE_URL || FREEPI_BRIDGE_BASE_URL).toString();
}

function readVisionText(value) {
  if (typeof value === "string") return value.trim();
  if (!Array.isArray(value)) return "";
  return value.map((part) => {
    if (typeof part === "string") return part;
    return typeof part?.text === "string" ? part.text : "";
  }).filter(Boolean).join("\n").trim();
}

function extractVisionText(data) {
  if (typeof data === "string") return data.trim();
  const candidates = [
    data?.text,
    data?.answer,
    data?.description,
    data?.result,
    data?.content,
    data?.output_text,
    data?.choices?.[0]?.message?.content,
  ];
  for (const candidate of candidates) {
    const text = readVisionText(candidate);
    if (text) return text;
  }
  return "";
}

function getImageUrl(block) {
  if (block?.type === "image_url") {
    return typeof block.image_url === "string" ? block.image_url : block.image_url?.url;
  }
  if (block?.type === "input_image") {
    return typeof block.image_url === "string" ? block.image_url : block.image_url?.url;
  }
  return null;
}

function getMessageQuestion(message) {
  const text = Array.isArray(message?.content)
    ? message.content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n").trim()
    : typeof message?.content === "string" ? message.content.trim() : "";
  return text || "Describe this image, including important details and any readable text.";
}

function readImageBase64(parsed) {
  if (!parsed) return { error: "Image attachment must be a data URL or a public HTTP(S) URL." };
  const mediaType = parsed.mimeType.toLowerCase() === "image/jpg" ? "image/jpeg" : parsed.mimeType.toLowerCase();
  if (!FREEPI_VISION_TYPES.has(mediaType)) {
    return { error: "FreePi image reading supports PNG, JPEG, and WebP attachments." };
  }

  const base64 = parsed.base64.replace(/\s/g, "");
  const image = Buffer.from(base64, "base64");
  if (!image.length || image.toString("base64").replace(/=+$/, "") !== base64.replace(/=+$/, "")) {
    return { error: "The image attachment contains invalid base64 data." };
  }
  if (image.length > FREEPI_VISION_MAX_IMAGE_BYTES) {
    return { error: "FreePi image reading supports images up to 5 MB." };
  }
  return { image, mediaType };
}

function cacheVisionText(key, text) {
  visionCache.delete(key);
  visionCache.set(key, text);
  if (visionCache.size > VISION_CACHE_LIMIT) {
    visionCache.delete(visionCache.keys().next().value);
  }
}

async function analyzeImage(url, question, { fetchImpl = fetch, bridgeBaseUrl, internalVision, internalVisionImpl } = {}) {
  let parsed = parseDataUri(url);
  if (!parsed) {
    const fetched = await fetchImageAsBase64(url);
    parsed = fetched ? parseDataUri(fetched.url) : null;
  }
  const image = readImageBase64(parsed);
  if (image.error) return image;

  const cacheKey = createHash("sha256")
    .update(image.image)
    .update("\0")
    .update(question)
    .digest("hex");
  const cachedText = visionCache.get(cacheKey);
  if (cachedText) return { text: cachedText };

  const fallbackToInternal = async (reason, status = 502) => {
    if (!internalVision && !internalVisionImpl) return { error: reason, status };
    try {
      const result = internalVisionImpl
        ? await internalVisionImpl({
          mediaType: image.mediaType,
          imageBase64: image.image.toString("base64"),
          question,
        })
        : await describeImageWithInternalVision({
          mediaType: image.mediaType,
          imageBase64: image.image.toString("base64"),
          question,
        });
      if (result?.text) {
        cacheVisionText(cacheKey, result.text);
        return { text: result.text };
      }
      console.warn(`[freepi-vision] internal vision failed: ${result?.error || "unavailable"}`);
      return { error: `${reason}; internal vision: ${result?.error || "unavailable"}`, status };
    } catch (error) {
      console.warn(`[freepi-vision] internal vision threw: ${error?.message || error}`);
      return { error: `${reason}; internal vision: ${error?.message || String(error)}`, status };
    }
  };

  if (Date.now() < bridgeVisionMissingUntil) {
    return fallbackToInternal("FreePi bridge does not expose /tools/vision");
  }

  let response;
  try {
    response = await fetchImpl(getVisionEndpoint(bridgeBaseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_b64: image.image.toString("base64"),
        media_type: image.mediaType,
        question,
      }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (error) {
    // Some legacy bridge builds return "a is not a function" here because /tools/vision
    // is overloaded. Prefer an internal vision model; otherwise degrade so the
    // text chat still works instead of surfacing a hard error.
    const message = String(error?.message || error || "bridge unavailable");
    const internal = await fallbackToInternal(`Could not reach the FreePi vision endpoint: ${message}`);
    if (internal.text) return internal;
    return {
      text: `[Image attachment unavailable: ${message.slice(0, 150)}]`,
      degraded: true,
    };
  }

  const raw = await response.text().catch(() => "");
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!response.ok) {
    const detail = data?.error?.message || data?.error || data?.message || raw;
    const reason = `FreePi vision endpoint returned HTTP ${response.status}${detail ? `: ${String(detail).slice(0, 300)}` : ""}`;
    if (response.status === 404 || response.status === 403) {
      bridgeVisionMissingUntil = Date.now() + 10 * 60 * 1000;
    }
    return fallbackToInternal(reason, response.status);
  }

  const isPlainText = response.headers.get("content-type")?.toLowerCase().startsWith("text/plain");
  const text = extractVisionText(data) || (isPlainText ? raw.trim() : "");
  if (!text) {
    return fallbackToInternal("FreePi vision endpoint returned no image description");
  }
  cacheVisionText(cacheKey, text);
  return { text };
}

function visionFallback(error) {
  // The bridge's optional vision helper can be unavailable independently of
  // the chat endpoint. Do not turn an otherwise valid text request into a
  // 503 when that helper is down (older bridge builds returned `a is not a
  // function` here). The image is still represented in the prompt so the
  // model can answer or explain that it cannot inspect it.
  return {
    text: `[Image attachment unavailable: ${String(error || "vision service unavailable").slice(0, 180)}]`,
    degraded: true,
  };
}

export async function prepareFreePiImages(body, options = {}) {
  if (!Array.isArray(body?.messages)) return { count: 0 };
  const fetchImpl = options.fetchImpl || fetch;
  const degraded = [];
  let count = 0;

  for (const message of body.messages) {
    if (!Array.isArray(message?.content)) continue;
    const question = getMessageQuestion(message);
    const nextContent = [];
    for (const block of message.content) {
      const isImage = block?.type === "image_url" || block?.type === "input_image";
      if (!isImage) {
        nextContent.push(block);
        continue;
      }
      const url = getImageUrl(block);
      if (typeof url !== "string" || !url) {
        const message = "FreePi image attachment is missing its image URL.";
        if (!options.bestEffort) return { error: message, status: 400 };
        degraded.push(message);
        count += 1;
        nextContent.push({ type: "text", text: `[Image attachment ${count}]\n${visionFallback(message).text}` });
        continue;
      }

      let result = await analyzeImage(url, question, { ...options, fetchImpl });
      if (result.error) {
        if (options.bestEffort) {
          degraded.push(result.error);
          result = visionFallback(result.error);
        } else {
          return { error: result.error, status: result.status || 400 };
        }
      }
      if (result.error) {
        return { error: result.error, status: result.status || 400 };
      }
      count += 1;
      nextContent.push({
        type: "text",
        text: `[Image attachment ${count}]\n${result.text}`,
      });
    }
    message.content = nextContent;
  }

  return { count, ...(degraded.length ? { degraded } : {}) };
}
