import { trackKeyInFlight } from "@/lib/db/repos/keyUsageRepo.js";
import { extractClientApiKey } from "./keyAccess.js";

export function trackKeyInFlightResponse(request, response) {
  const apiKey = extractClientApiKey(request);
  if (!apiKey || !response) return response;

  trackKeyInFlight(apiKey, 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    trackKeyInFlight(apiKey, -1);
  };

  const signal = request?.signal;
  if (signal) {
    if (signal.aborted) {
      release();
      return response;
    }
    signal.addEventListener("abort", release, { once: true });
  }

  const body = response.body;
  if (!body) {
    release();
    return response;
  }

  const wrapped = body.pipeThrough(
    new TransformStream({
      flush: release,
      cancel: release,
    })
  );

  return new Response(wrapped, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
