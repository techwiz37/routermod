import fs from "node:fs";
import path from "path";
import os from "os";

const APP_NAME = "routermod";

function findProjectRoot(startDir) {
  let directory = path.resolve(startDir);
  let projectRoot = null;
  while (true) {
    if (
      fs.existsSync(path.join(directory, "src", "lib", "dataDir.js")) &&
      fs.existsSync(path.join(directory, "ecosystem.config.cjs"))
    ) projectRoot = directory;
    const parent = path.dirname(directory);
    if (parent === directory) return projectRoot;
    directory = parent;
  }
}

function defaultDir() {
  if (process.platform === "win32") {
    const projectRoot = findProjectRoot(process.cwd());
    if (projectRoot) return path.resolve(projectRoot, "..", `.${APP_NAME}`);
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), APP_NAME);
  }
  return path.join(os.homedir(), `.${APP_NAME}`);
}

export function getDataDir() {
  const configured = process.env.DATA_DIR;
  if (!configured) return defaultDir();

  if (process.platform === "win32" && /^\//.test(configured)) {
    console.warn(`[DATA_DIR] '${configured}' is a Unix path on Windows → fallback to default`);
    return defaultDir();
  }

  try {
    fs.mkdirSync(configured, { recursive: true });
    return configured;
  } catch (e) {
    if (e?.code === "EACCES" || e?.code === "EPERM") {
      console.warn(`[DATA_DIR] '${configured}' not writable → fallback to default`);
      return defaultDir();
    }
    throw e;
  }
}

export const DATA_DIR = getDataDir();
