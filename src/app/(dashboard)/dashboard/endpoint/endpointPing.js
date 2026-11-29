import { CLIENT_PING_TIMEOUT_MS } from "./endpointConstants";


async function probe(url, path, mode) {
  try {
    const res = await fetch(`${url}${path}`, {
      mode,
      cache: "no-store",
      signal: AbortSignal.timeout(CLIENT_PING_TIMEOUT_MS),
    });
    if (mode === "no-cors") return res.type === "opaque" || res.ok;
    return res.ok;
  } catch {
    return false;
  }
}

export async function clientPingUrl(url) {
  if (!url) return false;
  if (await probe(url, "/api/tunnel/ping", "cors")) return true;
  return probe(url, "/api/health", "no-cors");
}

export async function clientPing(url) {
  if (!url) return false;
  try {
    const res = await fetch(`${url}/api/tunnel/ping`, {
      mode: "cors",
      cache: "no-store",
      signal: AbortSignal.timeout(CLIENT_PING_TIMEOUT_MS),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return !!(data && data.ok === true);
  } catch {
    return clientPingUrl(url);
  }
}

export async function clientPingAny(...urls) {
  const checks = urls.filter(Boolean).map(clientPing);
  if (!checks.length) return false;
  return new Promise((resolve) => {
    let pending = checks.length;
    checks.forEach((p) => p.then((ok) => {
      if (ok) resolve(true);
      else if (--pending === 0) resolve(false);
    }));
  });
}

export const WENYAN_LOCALES = ["zh-CN", "zh-TW"];
