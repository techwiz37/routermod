
function sanitizeOne(value, kind) {
  let url = typeof value === "string" ? value.trim() : "";
  if (!url) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const host = url.split(/[/:?#]/)[0].toLowerCase();
    const loopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
    url = `${loopback ? "http" : "https"}://${url}`;
  }
  for (const suffix of ["/chat/completions", "/completions", "/responses", "/messages", "/embeddings"]) {
    if (url.toLowerCase().endsWith(suffix)) {
      url = url.slice(0, -suffix.length);
      break;
    }
  }
  url = url.replace(/\/+$/, "");
  return url;
}

export function normalizeBaseUrls({ baseUrls, baseUrl, kind } = {}) {
  const source = Array.isArray(baseUrls) && baseUrls.length ? baseUrls : [baseUrl];
  const seen = new Set();
  const result = [];
  for (const entry of source) {
    const url = sanitizeOne(entry, kind);
    if (!url) continue;
    const key = baseUrlKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(url);
  }
  return result;
}

function baseUrlKey(value) {
  let key = String(value ?? "").trim().replace(/\/+$/, "").toLowerCase();
  key = key.replace(/\/(chat\/completions|completions|messages|responses|embeddings)$/, "");
  return key.replace(/\/v1$/, "");
}

export function resolveNodeBaseUrl(node, requested) {
  const allowed = Array.isArray(node?.baseUrls) && node.baseUrls.length
    ? node.baseUrls.filter((url) => typeof url === "string" && url.trim())
    : (node?.baseUrl ? [node.baseUrl] : []);
  const primary = allowed[0] || node?.baseUrl || null;
  const wanted = sanitizeOne(typeof requested === "string" ? requested : "", node?.type);

  if (!wanted) return { url: primary, matched: false, unknown: false };

  const wantedKey = baseUrlKey(wanted);
  const found = allowed.find((url) => baseUrlKey(url) === wantedKey);
  if (found) return { url: found, matched: true, unknown: false };

  return { url: null, matched: false, unknown: true };
}
