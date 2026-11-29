
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const CACHE_DIRS = [
  "Default/Cache",
  "Default/Code Cache",
  "Default/GPUCache",
  "Default/DawnWebGPUCache",
  "Default/DawnGraphiteCache",
  "Default/GrShaderCache",
  "Default/ShaderCache",
  "Default/Service Worker/CacheStorage",
  "Default/Service Worker/ScriptCache",
  "GraphiteDawnCache",
];

function directorySize(dir) {
  let total = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += directorySize(full);
      else total += statSync(full).size;
    } catch {
    }
  }
  return total;
}

export function pruneProfileCaches(profileDir) {
  const removed = [];
  let freedBytes = 0;
  for (const relative of CACHE_DIRS) {
    const target = join(profileDir, relative);
    if (!existsSync(target)) continue;
    const before = directorySize(target);
    try {
      rmSync(target, { recursive: true, force: true });
      removed.push(relative);
      freedBytes += before;
    } catch {
    }
  }
  return { freedBytes, removed };
}

export function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
