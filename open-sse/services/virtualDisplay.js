import { spawn as nodeSpawn } from "node:child_process";

export const MISSING_DISPLAY_MESSAGE =
  "Missing X server or $DISPLAY: a headed browser needs a display. " +
  "Install Xvfb (apt-get install xvfb) or run with xvfb-run.";

export class MissingDisplayError extends Error {
  constructor(detail) {
    super(detail ? `${MISSING_DISPLAY_MESSAGE} (${detail})` : MISSING_DISPLAY_MESSAGE);
    this.name = "MissingDisplayError";
    this.code = "NINER_NO_DISPLAY";
  }
}

let current = null;
let starting = null;
let exitHookInstalled = false;

export function hasDisplay(env = process.env) {
  return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}

function startXvfb(spawn, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "Xvfb",
      ["-displayfd", "3", "-screen", "0", "1280x1024x24", "-nolisten", "tcp"],
      { stdio: ["ignore", "ignore", "ignore", "pipe"] }
    );
    let settled = false;
    let out = "";
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill("SIGTERM");
      } catch {
      }
      reject(err);
    };
    const timer = setTimeout(() => fail(new MissingDisplayError("Xvfb start timeout")), timeoutMs);
    timer.unref?.();
    child.once("error", (err) =>
      fail(new MissingDisplayError(err.code === "ENOENT" ? "Xvfb not found" : err.message))
    );
    child.once("exit", () => {
      if (current?.child === child) current = null;
      fail(new MissingDisplayError("Xvfb exited"));
    });
    const pipe = child.stdio?.[3];
    pipe?.on("data", (chunk) => {
      out += chunk.toString();
      const m = /^(\d+)\n/.exec(out);
      if (!m || settled) return;
      settled = true;
      clearTimeout(timer);
      const display = `:${m[1]}`;
      current = { child, display };
      child.unref?.();
      resolve(display);
    });
  });
}

export async function ensureVirtualDisplay(deps = {}) {
  const env = deps.env ?? process.env;
  if ((deps.platform ?? process.platform) !== "linux" || hasDisplay(env)) return undefined;
  if (current && current.child.exitCode === null && !current.child.killed) return current.display;
  current = null;
  if (!starting) {
    starting = startXvfb(deps.spawn ?? nodeSpawn, deps.timeoutMs ?? 5000).finally(() => {
      starting = null;
    });
    if (!exitHookInstalled && !deps.spawn) {
      exitHookInstalled = true;
      process.once("exit", () => stopVirtualDisplay());
    }
  }
  return starting;
}

export function stopVirtualDisplay() {
  const child = current?.child;
  current = null;
  try {
    child?.kill("SIGTERM");
  } catch {
  }
}
