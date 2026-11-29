
import { spawn } from "node:child_process";
import { loadRuntimeDep } from "./lazyRuntime.js";
import { createServer } from "node:net";

let shared = null;
let starting = null;

export function isObscuraUsable() {
  const flag = process.env.NINEROUTER_BROWSER_POOL;
  if (flag === undefined) return true;
  return flag !== "off" && flag !== "0" && flag !== "false";
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      srv.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("obscura: could not allocate a free port"));
      });
    });
  });
}

async function obscuraBinaryPath() {
  const bin = process.env.OBSCURA_BIN;
  if (bin) return bin;
  const { resolve } = await import("node:path");
  const { existsSync, accessSync, constants } = await import("node:fs");
  const dirs = (process.env.PATH || "").split(":");
  for (const dir of dirs) {
    const candidate = resolve(dir, "obscura");
    try {
      accessSync(candidate, constants.X_OK);
      if (existsSync(candidate)) return candidate;
    } catch {
    }
  }
  return null;
}

async function waitForCdpEndpoint(endpoint, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const probe = endpoint.replace(/^ws/, "http").replace(/\/$/, "") + "/json/version";
      const res = await fetch(probe, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) return true;
    } catch {
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

export async function ensureObscuraServer() {
  if (!isObscuraUsable()) return null;
  if (shared) return shared;
  if (starting) return starting;
  starting = (async () => {
    const endpoint = process.env.OBSCURA_CDP_ENDPOINT;
    if (endpoint) {
      shared = { child: null, endpoint };
      return shared;
    }
    const bin = await obscuraBinaryPath();
    if (!bin) return null;
    const port = Number(process.env.OBSCURA_PORT) || (await findFreePort());
    const child = spawn(bin, ["serve", "--port", String(port), "--host", "127.0.0.1"], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    child.stderr?.on("data", () => {});
    const endpointForServer = `http://127.0.0.1:${port}`;
    const died = new Promise((resolve) => {
      child.once("exit", () => resolve(true));
      child.once("error", () => resolve(true));
    });
    const ready = await Promise.race([
      waitForCdpEndpoint(endpointForServer, 30_000),
      died.then(() => false),
    ]);
    if (ready !== true) {
      child.kill("SIGKILL");
      return null;
    }
    shared = { child, endpoint: endpointForServer };
    return shared;
  })();
  try {
    return await starting;
  } finally {
    starting = null;
  }
}

export async function connectObscuraBrowser() {
  const server = await ensureObscuraServer();
  if (!server) return null;
  try {
    const { chromium } = await loadRuntimeDep("playwright-core");
    const browser = await chromium.connectOverCDP(server.endpoint);
    return { browser, child: server.child };
  } catch {
    return null;
  }
}

export function killSharedObscuraServer() {
  if (shared?.child) {
    try {
      shared.child.kill("SIGKILL");
    } catch {
    }
  }
  shared = null;
}
