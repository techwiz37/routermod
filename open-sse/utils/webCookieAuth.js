
export function stripCookieInputPrefix(rawValue) {
  const trimmed = (rawValue || "").trim();
  if (!trimmed) return "";

  const withoutBearer = trimmed.replace(/^bearer\s+/i, "");
  return withoutBearer.replace(/^cookie:/i, "").trim();
}

export function parseJsonCookiesToHeader(rawValue) {
  const trimmed = (rawValue || "").trim();
  if (!trimmed || (!trimmed.startsWith("[") && !trimmed.startsWith("{"))) return null;

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!Array.isArray(parsed)) parsed = parsed?.cookies;
  if (!Array.isArray(parsed)) return null;
  if (parsed.length === 0) return "";

  const parts = [];
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`Invalid cookie JSON at index ${i}: expected an object`);
    }
    if (typeof entry.name !== "string" || !entry.name) {
      throw new Error(`Invalid cookie JSON at index ${i}: missing required field 'name'`);
    }
    if (typeof entry.value !== "string") {
      throw new Error(`Invalid cookie JSON at index ${i}: missing required field 'value'`);
    }
    parts.push(`${entry.name}=${entry.value}`);
  }

  return parts.join("; ");
}

export function normalizeCookieHeaderInput(rawValue) {
  const stripped = stripCookieInputPrefix(String(rawValue ?? ""));
  const jsonResult = parseJsonCookiesToHeader(stripped);
  if (jsonResult !== null) return jsonResult;
  if (stripped.startsWith("[") || stripped.startsWith("{")) {
    throw new Error("Invalid cookie JSON: expected an array of cookie objects or an object with a cookies array");
  }
  return stripped;
}

export function normalizeSessionCookieHeader(rawValue, defaultCookieName) {
  const stripped = stripCookieInputPrefix(rawValue);
  if (!stripped) return "";

  const jsonResult = parseJsonCookiesToHeader(stripped);
  if (jsonResult !== null) {
    return jsonResult;
  }

  if (stripped.includes("=")) {
    return stripped;
  }

  return `${defaultCookieName}=${stripped}`;
}

const COOKIE_ATTRIBUTE_NAMES = new Set([
  "path",
  "domain",
  "expires",
  "max-age",
  "secure",
  "httponly",
  "samesite",
]);

export function toPlaywrightCookies(rawValue, defaultDomain) {
  const entries = [];
  for (const part of String(rawValue || "").split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!name || !value) continue;
    if (COOKIE_ATTRIBUTE_NAMES.has(name.toLowerCase())) continue;

    const bareDomain = String(defaultDomain || "").replace(/^\./, "");
    if (name.startsWith("__Host-")) {
      entries.push({ name, value, domain: bareDomain, path: "/", secure: true });
    } else {
      entries.push({
        name,
        value,
        domain: defaultDomain,
        path: "/",
        secure: true,
      });
    }
  }
  return entries;
}

export function extractCookieValue(rawValue, cookieName) {
  const trimmed = stripCookieInputPrefix(rawValue);
  if (!trimmed) return "";

  if (trimmed.includes(";")) {
    const escaped = cookieName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = trimmed.match(new RegExp("(?:^|;\\s*)" + escaped + "=([^;\\s]+)"));
    return match ? match[1] : "";
  }

  const prefix = `${cookieName}=`;
  if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);

  return trimmed;
}

export function buildGrokCookieHeader(rawValue) {
  const sso = extractCookieValue(rawValue, "sso");
  if (!sso) return "";

  const parts = [`sso=${sso}`];
  for (const name of ["sso-rw", "cf_clearance", "__cf_bm"]) {
    if (new RegExp("(?:^|;\\s*)" + name + "=").test(rawValue)) {
      const value = extractCookieValue(rawValue, name);
      if (value) parts.push(`${name}=${value}`);
    }
  }
  return parts.join("; ");
}




export function normalizeSessionCookieHeaders(rawValues, defaultCookieName) {
  const seen = new Set();
  const normalizedHeaders = [];

  for (const rawValue of rawValues) {
    if (typeof rawValue !== "string") continue;
    const normalized = normalizeSessionCookieHeader(rawValue, defaultCookieName);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    normalizedHeaders.push(normalized);
  }

  return normalizedHeaders;
}
