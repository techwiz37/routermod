import { getMeta, setMeta } from "@/lib/db/helpers/metaStore";
import { isIpBlacklisted, normalizeIp, parseIpBlacklistInput } from "@/shared/utils/ipBlacklist";

const META_KEY = "gateway:blocked-ips";

const cache = { value: null, ts: 0 };
const TTL_MS = 2000;

function normalizeEntry(entry) {
  if (typeof entry === "string") return { ip: normalizeIp(entry), message: "" };
  const ip = normalizeIp(entry?.ip || entry?.address);
  if (!ip) return null;
  return { ip, message: typeof entry?.message === "string" ? entry.message.slice(0, 500) : "" };
}

export async function getBlockedEntries() {
  const now = Date.now();
  if (cache.value && now - cache.ts < TTL_MS) return cache.value;
  let list = [];
  try {
    const raw = await getMeta(META_KEY, "[]");
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) {
      list = parsed.map(normalizeEntry).filter(Boolean);
    }
  } catch {
    list = [];
  }
  cache.value = list;
  cache.ts = now;
  return list;
}

export async function getBlockedIps() {
  return (await getBlockedEntries()).map((entry) => entry.ip);
}

export async function setBlockedEntries(entries) {
  const { valid } = parseIpBlacklistInput((entries || []).map((entry) => entry?.ip || entry));
  const validSet = new Set(valid.map(normalizeIp));
  const byIp = new Map();
  for (const entry of entries || []) {
    const normalized = normalizeEntry(entry);
    if (normalized && validSet.has(normalized.ip)) byIp.set(normalized.ip, normalized);
  }
  const next = [...valid].map((ip) => byIp.get(ip) || { ip, message: "" }).slice(0, 1000);
  await setMeta(META_KEY, JSON.stringify(next));
  cache.value = next;
  cache.ts = Date.now();
  return next;
}

export async function isIpBlocked(ip) {
  const normalized = normalizeIp(ip);
  if (!normalized) return false;
  if (["127.0.0.1", "::1", "localhost"].includes(normalized)) return false;
  const entries = await getBlockedEntries();
  return isIpBlacklisted(normalized, entries.map((entry) => entry.ip));
}

export async function getBlockMessage(ip) {
  const normalized = normalizeIp(ip);
  if (!normalized) return "";
  const entries = await getBlockedEntries();
  for (const entry of entries) {
    if (isIpBlacklisted(normalized, [entry.ip])) return entry.message || "";
  }
  return "";
}

export function invalidateBlockedIpsCache() {
  cache.value = null;
  cache.ts = 0;
}
