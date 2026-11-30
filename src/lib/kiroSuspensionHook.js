import { spawn, execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";


const LOCK_FILE = process.env.ROUTERMOD_KIRO_REG_LOCK
  || path.join(os.tmpdir(), "routermod-kiro-reg.lock");
const HOOK_DISABLED = true;
const MIN_TRIGGER_GAP_MS = 30_000;
const SUPPRESS_LOG_GAP_MS = 60_000;
let lastTriggeredAt = 0;
let lastSuppressedLogAt = 0;

function registrationConfig() {
  return {
    cwd: process.env.ROUTERMOD_KIRO_REG_DIR || path.join(os.homedir(), "reg"),
    script: process.env.ROUTERMOD_KIRO_REG_SCRIPT || "krg.js",
    args: (process.env.ROUTERMOD_KIRO_REG_ARGS || "4").split(/\s+/).filter(Boolean),
  };
}

export function findRunningKrgPids() {
  try {
    const out = execFileSync("ps", ["-eo", "pid=,args="], {
      encoding: "utf8",
      timeout: 3000,
    });
    return out
      .split("\n")
      .map((line) => {
        const match = line.trim().match(/^(\d+)\s+(.*)$/);
        if (!match) return null;
        const pid = Number(match[1]);
        if (pid === process.pid) return null;
        const args = match[2];
        const isNode = /(?:^|[\s/\\])node(?:js)?(?:\s|$)/.test(args);
        return isNode && /(?:^|[\s/\\])krg\.js(?:\s|$)/.test(args) ? pid : null;
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLockPid() {
  try {
    return parseInt(fs.readFileSync(LOCK_FILE, "utf8").trim(), 10) || null;
  } catch {
    return null;
  }
}

function releaseLock() {
  try { fs.unlinkSync(LOCK_FILE); } catch {}
}

function defaultRunner({ cwd, script, args }) {
  const child = spawn(process.execPath, [script, ...args], {
    cwd,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, KRG_HUMAN: process.env.KRG_HUMAN ?? "1" },
  });
  child.on("error", (error) => {
    console.warn(`[KIRO_HOOK] auto-registration failed to start: ${error?.message || error}`);
    releaseLock();
  });
  child.on("exit", (code) => {
    releaseLock();
    console.log(`[KIRO_HOOK] registration batch exited (code ${code}) — lock released`);
  });
  child.unref();
  return child;
}

export function runKiroSuspensionHook(connectionId = "unknown", runner = defaultRunner, deps = {}) {
  if (HOOK_DISABLED) return false;
  const label = String(connectionId || "unknown");
  const now = Date.now();

  const liveKrgPids = (deps.findRunningKrgPids || findRunningKrgPids)();
  if (liveKrgPids.length > 0) {
    const runningPid = liveKrgPids[0];
    if (readLockPid() !== runningPid) {
      try { fs.writeFileSync(LOCK_FILE, String(runningPid)); } catch {  }
    }
    if (now - lastSuppressedLogAt >= SUPPRESS_LOG_GAP_MS) {
      lastSuppressedLogAt = now;
      console.log(`[KIRO_HOOK] krg already running (pid ${runningPid}), ignoring further triggers`);
    }
    return false;
  }

  const runningPid = readLockPid();
  if (runningPid) {
    releaseLock();
    console.log(`[KIRO_HOOK] stale lock (pid ${runningPid} dead), cleared`);
  }

  if (now - lastTriggeredAt < MIN_TRIGGER_GAP_MS) return false;

  lastTriggeredAt = now;
  const config = registrationConfig();
  try {
    const child = runner(config);
    if (child && typeof child === "object" && "pid" in child && child.pid) {
      fs.writeFileSync(LOCK_FILE, String(child.pid));
    }
    console.log(`[KIRO_HOOK] ${label.slice(0, 8)} → spawn ${config.script} ${config.args.join(" ")}`);
    return true;
  } catch (error) {
    console.warn(`[KIRO_HOOK] could not launch auto-registration: ${error?.message || error}`);
    releaseLock();
    return false;
  }
}
