export function upstreamModelId(id, prefixes = []) {
  const value = typeof id === "string" ? id.trim() : "";
  for (const prefix of prefixes) {
    if (prefix && value.startsWith(`${prefix}/`)) return value.slice(prefix.length + 1);
  }
  return value;
}
