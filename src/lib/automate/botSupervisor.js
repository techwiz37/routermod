import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getDataDir } from "@/lib/dataDir";

let started = false;
let child = null;
let restartTimer = null;
let syncTimer = null;
let stopping = false;
let standby = false;
let consecutiveFastExits = 0;
let restartSuspended = false;
let wasActive = null;

const PIDFILE = path.join(getDataDir(), "whatsapp-bot.pid");
const FAST_EXIT_MS = 20_000;
const STABLE_RUN_MS = 60_000;
const MAX_FAST_EXITS = 8;
const MAX_RESTART_DELAY_MS = 5 * 60_000;

function cmdlineOf(pid) {
  try {
    if (process.platform === "win32") {
      return execFileSync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").CommandLine`,
      ], { encoding: "utf8", windowsHide: true, timeout: 3000 }).trim();
    }
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim();
  } catch {
    return "";
  }
}

function pidIsBot(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  const cmd = cmdlineOf(pid);
  return cmd.includes("whatsapp-bot.mjs") && cmd.includes("node");
}

function stopBotPid(pid) {
  if (!pidIsBot(pid)) return false;
  console.log(`[BotSupervisor] cleaning up orphaned bot pid=${pid}`);
  try { process.kill(pid, "SIGTERM"); } catch {}
  setTimeout(() => {
    if (pidIsBot(pid)) {
      try { process.kill(pid, "SIGKILL"); } catch {}
    }
  }, 3000).unref?.();
  return true;
}

function clearOrphan() {
  try {
    const pid = Number.parseInt(fs.readFileSync(PIDFILE, "utf8").trim(), 10);
    if (pidIsBot(pid)) stopBotPid(pid);
  } catch {}
  fs.rmSync(PIDFILE, { force: true });

  try {
    if (process.platform === "win32") return;
    for (const entry of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = Number.parseInt(entry, 10);
      if (pid === process.pid || pid === child?.pid) continue;
      // Any whatsapp-bot process that is not our own child is a leftover from
      // a previous server run (its supervisor may even still be alive as an
      // orphan itself) — two bots must never share the session database.
      if (pidIsBot(pid)) stopBotPid(pid);
    }
  } catch {}
}

function resolveBotScript() {
  const roots = [
    process.env.ROUTERMOD_ROOT,
    process.cwd(),
    path.resolve(process.cwd(), "..", ".."),
  ].filter(Boolean);
  for (const root of roots) {
    const script = path.join(root, "whatsapp-bot.mjs");
    if (fs.existsSync(script) && fs.existsSync(path.join(root, "node_modules", "zapo-js"))) {
      return { root, script };
    }
  }
  return null;
}

// Blue/green deploys keep two Next.js processes alive briefly. Only the slot
// the gateway currently routes to may own the WhatsApp session, otherwise the
// two bots fight over the same session, get logged out, and their supervisors
// respawn them every few seconds forever.
function gatewayStateCandidates() {
  const candidates = process.env.ROUTERMOD_GATEWAY_STATE
    ? [process.env.ROUTERMOD_GATEWAY_STATE]
    : [];
  const fromStandalone = path.resolve(process.cwd(), "..", "..");
  candidates.push(
    path.join(fromStandalone, ".routermod-gateway.json"),
    path.join(process.cwd(), "..", "..", ".routermod-gateway.json"),
    path.join(process.cwd(), ".routermod-gateway.json"),
  );
  return [...new Set(candidates)];
}

function readActivePort() {
  for (const file of gatewayStateCandidates()) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const port = Number(data?.activePort);
      if (Number.isInteger(port) && port > 0) return port;
    } catch {}
  }
  return null;
}

function isActiveSlot() {
  if (process.env.NODE_ENV !== "production") return true;
  const activePort = readActivePort();
  if (!activePort) return true; // no gateway (legacy/single process)
  const ownPort = Number(process.env.ROUTERMOD_APP_PORT || process.env.PORT);
  return !Number.isInteger(ownPort) || ownPort === activePort;
}

function stopChildForStandby() {
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (!child) return;
  standby = true;
  try { child.kill("SIGTERM"); } catch { standby = false; }
}

function launch() {
  if (stopping || standby || restartSuspended) return;
  if (process.env.ROUTERMOD_WA_DISABLE === "1") return;
  if (!isActiveSlot()) return;

  const resolved = resolveBotScript();
  if (!resolved) {
    console.error("[BotSupervisor] whatsapp-bot.mjs or its dependencies not found; bot disabled");
    return;
  }

  try {
    const startedAt = Date.now();
    child = spawn(process.execPath, [resolved.script], {
      cwd: resolved.root,
      env: {
        ...process.env,
        ROUTERMOD_WA_DIR: process.env.ROUTERMOD_WA_DIR || path.join(getDataDir(), "whatsapp"),
        ROUTERMOD_WA_DB: process.env.ROUTERMOD_WA_DB || path.join(getDataDir(), "db", "whatsapp.sqlite"),
        ROUTERMOD_WA_SOCKET: process.env.ROUTERMOD_WA_SOCKET || (
          process.platform === "win32"
            ? "\\\\.\\pipe\\routermod-whatsapp-control"
            : path.join(getDataDir(), "whatsapp", "control.sock")
        ),
      },
      stdio: "ignore",
      windowsHide: true,
    });
    fs.writeFileSync(PIDFILE, String(child.pid));
    console.log(`[BotSupervisor] WhatsApp bot started (pid=${child.pid})`);

    child.on("exit", (code, signal) => {
      child = null;
      fs.rmSync(PIDFILE, { force: true });
      if (stopping || standby) {
        standby = false;
        return;
      }
      if (!isActiveSlot()) return; // became the standby slot mid-run

      const livedMs = Date.now() - startedAt;
      if (livedMs >= STABLE_RUN_MS) consecutiveFastExits = 0;
      else if (livedMs < FAST_EXIT_MS) consecutiveFastExits += 1;
      else consecutiveFastExits = 0;

      if (consecutiveFastExits >= MAX_FAST_EXITS) {
        restartSuspended = true;
        console.error(
          `[BotSupervisor] WhatsApp bot exited ${consecutiveFastExits} times almost immediately — ` +
          "restarting stopped until the app restarts. Another bot may still own the session.",
        );
        return;
      }

      const delayMs = Math.min(
        3000 * 2 ** Math.max(0, consecutiveFastExits - 1),
        MAX_RESTART_DELAY_MS,
      );
      console.warn(
        `[BotSupervisor] WhatsApp bot exited (${signal || code}) — restarting in ${Math.round(delayMs / 1000)}s`,
      );
      restartTimer = setTimeout(() => {
        restartTimer = null;
        launch();
      }, delayMs);
      restartTimer.unref?.();
    });

    child.on("error", (error) => {
      console.error(`[BotSupervisor] WhatsApp bot spawn failed: ${error.message}`);
      child = null;
      fs.rmSync(PIDFILE, { force: true });
    });
  } catch (error) {
    console.error(`[BotSupervisor] cannot start WhatsApp bot: ${error.message}`);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      launch();
    }, 10_000);
    restartTimer.unref?.();
  }
}

function syncActiveSlot() {
  if (stopping) return;
  const active = isActiveSlot();
  if (wasActive === false && active) {
    // We just became the live slot: clear any suspension from the overlap period.
    restartSuspended = false;
    consecutiveFastExits = 0;
  }
  wasActive = active;

  if (!active) {
    stopChildForStandby();
    return;
  }
  if (!restartSuspended && !child && !restartTimer) launch();
}

export function startBotSupervisor() {
  if (started) return;
  started = true;
  stopping = false;

  if (isActiveSlot()) clearOrphan();
  syncActiveSlot();

  syncTimer = setInterval(syncActiveSlot, 5000);
  syncTimer.unref?.();

  const stop = () => {
    stopping = true;
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
    if (child && !child.killed) child.kill("SIGTERM");
    fs.rmSync(PIDFILE, { force: true });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("beforeExit", stop);
}

export function stopBotSupervisor() {
  stopping = true;
  started = false;
  if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  if (child && !child.killed) child.kill("SIGTERM");
  child = null;
  fs.rmSync(PIDFILE, { force: true });
}
