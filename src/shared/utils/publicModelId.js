export function publicModelId(prefix, originalId, customId) {
  const value = typeof customId === "string" ? customId.trim() : "";
  if (!value || value === originalId) return `${prefix}/${originalId}`;
  return value.includes("/") ? value : `${prefix}/${value}`;
}

export function usageModelParts(provider, model, publicProvider, knownPrefixes = []) {
  const raw = String(model || "");
  const owner = String(provider || "");
  const prefix = publicProvider(owner);
  const keys = [...new Set([owner, prefix, ...knownPrefixes].filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (raw.startsWith(`${key}/`)) {
      return { providerKey: owner, modelId: raw.slice(key.length + 1) };
    }
  }
  return { providerKey: owner, modelId: raw };
}

export function usageModelAlias(provider, model, aliases, canonicalProvider = (value) => value) {
  const raw = String(model || "");
  if (Object.hasOwn(aliases, raw)) return raw;
  const owner = canonicalProvider(provider);
  for (const [alias, target] of Object.entries(aliases)) {
    if (typeof target !== "string") continue;
    const slash = target.indexOf("/");
    if (slash < 1 || canonicalProvider(target.slice(0, slash)) !== owner) continue;
    const original = target.slice(slash + 1);
    if (raw === target || raw === original || raw === `${provider}/${original}`) return alias;
  }
  return null;
}
