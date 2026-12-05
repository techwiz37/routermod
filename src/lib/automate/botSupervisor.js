import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getDataDir } from "@/lib/dataDir";

let started = false;
let child = null;
let restartTimer = null;
let stopping = false;

const PIDFILE = path.join(getDataDir(), "whatsapp-bot.pid");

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

export function startBotSupervisor() {
  if (started) return;
  started = true;
  clearOrphan();

  const launch = () => {
    if (stopping || process.env.ROUTERMOD_WA_DISABLE === "1") return;
    const resolved = resolveBotScript();
    if (!resolved) {
      console.error("[BotSupervisor] whatsapp-bot.mjs or its dependencies not found; bot disabled");
      return;
    }
    try {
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
        if (stopping) return;
        console.warn(`[BotSupervisor] WhatsApp bot exited (${signal || code}) — restarting in 3s`);
        restartTimer = setTimeout(launch, 3000);
        restartTimer.unref?.();
      });
      child.on("error", (error) => {
        console.error(`[BotSupervisor] WhatsApp bot spawn failed: ${error.message}`);
        fs.rmSync(PIDFILE, { force: true });
      });
    } catch (error) {
      console.error(`[BotSupervisor] cannot start WhatsApp bot: ${error.message}`);
      restartTimer = setTimeout(launch, 10_000);
      restartTimer.unref?.();
    }
  };

  launch();

  const stop = () => {
    stopping = true;
    if (restartTimer) clearTimeout(restartTimer);
    if (child && !child.killed) child.kill("SIGTERM");
    fs.rmSync(PIDFILE, { force: true });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("beforeExit", stop);
}
