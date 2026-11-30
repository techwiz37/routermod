const HEADER = "x-routermod-modality-warning";

export function buildModalityWarning(warnings, provider, model) {
  if (!Array.isArray(warnings) || warnings.length === 0) return "";
  const list = [...new Set(warnings)].join(", ");
  return `${provider}/${model} does not support ${list}. Unsupported input was omitted and replaced with a text placeholder.`;
}

function mergeHeaders(existing, text) {
  const headers = new Headers(existing || {});
  if (!text) return headers;
  headers.set(HEADER, encodeURIComponent(text));
  const exposed = headers.get("access-control-expose-headers");
  if (!exposed || !exposed.toLowerCase().includes(HEADER)) {
    headers.set("access-control-expose-headers", exposed ? `${exposed}, ${HEADER}` : HEADER);
  }
  return headers;
}

function prependStreamWarning(body, text) {
  const encoder = new TextEncoder();
  const chunk = encoder.encode(`data: ${JSON.stringify({
    id: "modality-warning",
    object: "chat.completion.chunk",
    choices: [],
    warning: text,
  })}\n\n`);
  const reader = body.getReader();
  return new ReadableStream({
    async start(controller) {
      controller.enqueue(chunk);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      } finally {
        reader.releaseLock();
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

export async function applyModalityWarning(result, warnings, provider, model) {
  const text = buildModalityWarning(warnings, provider, model);
  if (!text || !result?.response) return result;

  const response = result.response;
  const headers = mergeHeaders(response.headers, text);
  const contentType = response.headers.get("content-type") || "";
  const init = { status: response.status, statusText: response.statusText, headers };

  if (contentType.includes("text/event-stream")) {
    const stream = response.body ? prependStreamWarning(response.body, text) : null;
    return { ...result, response: new Response(stream, init) };
  }

  try {
    const json = await response.json();
    if (json && typeof json === "object" && !Array.isArray(json)) json.warning = text;
    return { ...result, response: new Response(JSON.stringify(json), init) };
  } catch {
    return { ...result, response: new Response(response.body, init) };
  }
}
