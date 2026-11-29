
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let cached = null;

export function getWritableDataDir() {
  if (cached) return cached;
  const candidates = [
    process.env.DATA_DIR,
    path.join(os.homedir(), ".9router"),
    path.join(os.tmpdir(), "9router"),
  ].filter(Boolean);
  for (const base of candidates) {
    try {
      fs.mkdirSync(base, { recursive: true });
      fs.accessSync(base, fs.constants.W_OK);
      cached = base;
      return base;
    } catch {
    }
  }
  cached = process.cwd();
  return cached;
}
