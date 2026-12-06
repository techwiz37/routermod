const http = require("http");
const path = require("path");
const os = require("os");
const fs = require("fs");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");

// A reverse gateway (scripts/routermod-gateway.mjs) owns the public port and
// forwards to this process on a private port, so the same build can run on an
// alternate port during a zero-downtime deploy.
const APP_PORT = String(process.env.ROUTERMOD_APP_PORT || process.env.PORT || "1337");
const APP_HOSTNAME = process.env.ROUTERMOD_APP_HOST || "0.0.0.0";
process.env.PORT = APP_PORT;
process.env.HOSTNAME = APP_HOSTNAME;

const origCreate = http.createServer.bind(http);

const PEER_TOKEN = crypto.randomBytes(24).toString("hex");
process.env.NINEROUTER_PEER_TOKEN = PEER_TOKEN;

// Servers created by Next are registered here so a SIGTERM from the deploy
// script stops accepting new requests but lets in-flight (including streaming)
// responses finish before the process exits.
const liveServers = [];
const shutdownTasks = [];
let shuttingDown = false;

function registerServer(server) {
  liveServers.push(server);
}

function registerShutdownTask(task) {
  shutdownTasks.push(task);
}

function runShutdownTasks() {
  for (const task of shutdownTasks.splice(0)) {
    try {
      task();
    } catch {}
  }
}

function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const graceMs = Number(process.env.ROUTERMOD_SHUTDOWN_GRACE_MS || 900000);
  const force = setTimeout(() => {
    runShutdownTasks();
    process.exit(0);
  }, graceMs);
  if (force.unref) force.unref();

  let pending = liveServers.length;
  const finish = () => {
    pending -= 1;
    if (pending > 0) return;
    clearTimeout(force);
    runShutdownTasks();
    process.exit(0);
  };

  if (pending === 0) {
    clearTimeout(force);
    runShutdownTasks();
    process.exit(0);
    return;
  }
  for (const server of liveServers) {
    try {
      if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
      server.close(finish);
    } catch {
      finish();
    }
  }
}

process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

let backgroundRefreshStarted = false;
let backgroundHealthStarted = false;
let backgroundCookieRefreshStarted = false;
let backgroundBackupStarted = false;
let solanaBridgeChild = null;
let solanaBridgeRestartTimer = null;
let solanaBridgeStopping = false;
let freepiBridgeChild = null;
let freepiBridgeRestartTimer = null;
let freepiBridgePollTimer = null;
let freepiBridgeStopping = false;
let freepiBridgeLastState = "";

function startBackgroundConnectionHealthFromCustomServer() {
  if (backgroundHealthStarted) return;
  backgroundHealthStarted = true;
  const modPath = path.join(__dirname, "src", "sse", "services", "backgroundConnectionHealth.js");
  import(pathToFileURL(modPath).href)
    .then((m) => {
      try {
        m.startBackgroundConnectionHealth();
      } catch (e) {
        console.error("[BackgroundConnectionHealth] start failed:", e && e.message ? e.message : e);
      }
      const stop = () => {
        try {
          m.stopBackgroundConnectionHealth();
        } catch {
        }
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    })
    .catch((e) => {
      if (process.env.DEBUG_BACKGROUND_CONNECTION_HEALTH) {
        console.error("[BackgroundConnectionHealth] import failed:", e && e.message ? e.message : e);
      }
    });
}

function startBackgroundTokenRefreshFromCustomServer() {
  if (backgroundRefreshStarted) return;
  backgroundRefreshStarted = true;
  const modPath = path.join(__dirname, "src", "sse", "services", "backgroundTokenRefresh.js");
  import(pathToFileURL(modPath).href)
    .then((m) => {
      try {
        m.startBackgroundTokenRefresh();
      } catch (e) {
        console.error("[BackgroundTokenRefresh] start failed:", e && e.message ? e.message : e);
      }
      const stop = () => {
        try {
          m.stopBackgroundTokenRefresh();
        } catch {
        }
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    })
    .catch((e) => {
      if (process.env.DEBUG_BACKGROUND_TOKEN_REFRESH) {
        console.error("[BackgroundTokenRefresh] import failed:", e && e.message ? e.message : e);
      }
    });
}

function startBackgroundCookieRefreshFromCustomServer() {
  if (backgroundCookieRefreshStarted) return;
  backgroundCookieRefreshStarted = true;
  const modPath = path.join(__dirname, "src", "sse", "services", "backgroundCookieRefresh.js");
  import(pathToFileURL(modPath).href)
    .then((m) => {
      try {
        m.startBackgroundCookieRefresh();
      } catch (e) {
        console.error("[BackgroundCookieRefresh] start failed:", e && e.message ? e.message : e);
      }
      const stop = () => {
        try {
          m.stopBackgroundCookieRefresh();
        } catch {
        }
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    })
    .catch((e) => {
      if (process.env.DEBUG_BG_COOKIE_REFRESH) {
        console.error("[BackgroundCookieRefresh] import failed:", e && e.message ? e.message : e);
      }
    });
}

function startBackupSchedulerFromCustomServer() {
  if (backgroundBackupStarted) return;
  backgroundBackupStarted = true;
  const modPath = path.join(__dirname, "src", "lib", "db", "backupScheduler.js");
  import(pathToFileURL(modPath).href)
    .then((m) => {
      try {
        m.startBackupScheduler();
      } catch (e) {
        console.error("[BackupScheduler] start failed:", e && e.message ? e.message : e);
      }
      const stop = () => {
        try {
          m.stopBackupScheduler();
        } catch {
        }
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    })
    .catch((e) => {
      if (process.env.DEBUG_BACKUP_SCHEDULER) {
        console.error("[BackupScheduler] import failed:", e && e.message ? e.message : e);
      }
    });
}

function findPython() {
  const candidates = [
    process.env.SOLANA2API_PYTHON,
    // venv provisioned by scripts/setup-solana-bridge.mjs
    path.join(process.env.SOLANA2API_VENV || path.join(os.homedir(), ".routermod", "solana2api-venv"), "Scripts", "python.exe"),
    path.join(process.env.SOLANA2API_VENV || path.join(os.homedir(), ".routermod", "solana2api-venv"), "bin", "python"),
    "/root/.solana2api-venv/bin/python",
    "/usr/bin/python3",
    path.join(process.env.SOLANA2API_VENV || "", "bin", "python"),
    path.join(process.env.SOLANA2API_VENV || "", "Scripts", "python.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (candidate.endsWith("Python")) {
        // Windows installs live in Programs/Python/Python3xx/python.exe
        for (const entry of fs.readdirSync(candidate)) {
          const exe = path.join(candidate, entry, "python.exe");
          if (fs.existsSync(exe)) return { python: exe, args: [] };
        }
        continue;
      }
      if (fs.existsSync(candidate)) return { python: candidate, args: [] };
    } catch { }
  }
  // Fall back to PATH (python.exe / py.exe on Windows).
  const names = process.platform === "win32" ? ["python.exe", "py.exe", "python3.exe"] : ["python3", "python"];
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    for (const name of names) {
      const exe = path.join(dir, name);
      if (!fs.existsSync(exe)) continue;
      // The Windows "py" launcher needs -3 to pick Python 3.
      return { python: exe, args: path.basename(exe).startsWith("py.") ? ["-3"] : [] };
    }
  }
  return { python: null, args: [] };
}

function solanaBridgeConfig() {
  const baseUrl = process.env.SOLANA2API_BASE_URL || "http://127.0.0.1:18620/v1/chat/completions";
  let healthUrl = baseUrl;
  try {
    const u = new URL(baseUrl);
    u.pathname = "/health";
    u.search = "";
    healthUrl = u.toString();
  } catch {  }
  const repoRoot = path.resolve(__dirname, "..", "..");
  const script = [path.join(__dirname, "scripts", "solana2api.py"), path.join(repoRoot, "scripts", "solana2api.py")]
    .find((p) => fs.existsSync(p)) || path.join(repoRoot, "scripts", "solana2api.py");
  // venv lives outside the repo: a symlink inside the project makes Turbopack
  const { python, args } = findPython();
  return { healthUrl, script, python, pythonArgs: args, cwd: path.dirname(script) };
}

function isSolanaBridgeHealthy(healthUrl) {
  return new Promise((resolve) => {
    const req = http.get(healthUrl, { timeout: 2500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
  });
}

async function spawnSolanaBridge() {
  const cfg = solanaBridgeConfig();
  if (!cfg.python || !fs.existsSync(cfg.script)) {
    const missing = [
      !cfg.python ? "python (set SOLANA2API_PYTHON)" : null,
      !fs.existsSync(cfg.script) ? cfg.script : null,
    ].filter(Boolean).join(" + ");
    console.error(`[SolanaBridge] not started — missing ${missing}. The solana provider will return 503 until this is fixed.`);
    return;
  }
  const hasXvfb = process.platform !== "win32"
    && process.env.SOLANA2API_HEADLESS !== "1"
    && (fs.existsSync("/usr/bin/xvfb-run") || fs.existsSync("/usr/local/bin/xvfb-run"));
  const args = [...cfg.pythonArgs, cfg.script];
  const child = hasXvfb
    ? spawn("xvfb-run", ["-a", cfg.python, ...args], { cwd: cfg.cwd, stdio: "ignore", detached: false, windowsHide: true })
    : spawn(cfg.python, args, { cwd: cfg.cwd, stdio: "ignore", detached: false, env: { ...process.env, SOLANA2API_HEADLESS: "1" }, windowsHide: true });
  solanaBridgeChild = child;
  console.log(`[SolanaBridge] starting ${cfg.script} (pid ${child.pid || "?"})`);
  child.on("error", (err) => console.error("[SolanaBridge] spawn failed:", err.message));
  child.on("exit", (code) => {
    if (solanaBridgeChild !== child || solanaBridgeStopping) return;
    solanaBridgeChild = null;
    console.warn(`[SolanaBridge] exited (code ${code}) — restarting in 5s`);
    clearTimeout(solanaBridgeRestartTimer);
    solanaBridgeRestartTimer = setTimeout(() => {
      solanaBridgeRestartTimer = null;
      startSolanaBridgeSupervisor();
    }, 5000);
    if (solanaBridgeRestartTimer.unref) solanaBridgeRestartTimer.unref();
  });
}

async function startSolanaBridgeSupervisor() {
  if (solanaBridgeStopping || process.env.DISABLE_SOLANA_BRIDGE) return;
  const cfg = solanaBridgeConfig();
  if (await isSolanaBridgeHealthy(cfg.healthUrl)) {
    console.log("[SolanaBridge] already healthy — reusing existing bridge");
    return;
  }
  await spawnSolanaBridge();
}

function stopSolanaBridgeSupervisor() {
  solanaBridgeStopping = true;
  clearTimeout(solanaBridgeRestartTimer);
  const child = solanaBridgeChild;
  solanaBridgeChild = null;
  if (child && child.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
  }
}

function freepiBridgeConfig() {
  const baseUrl = process.env.FREEPI_BRIDGE_BASE_URL || "http://127.0.0.1:8787/v1/chat/completions";
  let healthUrl = baseUrl;
  try {
    const u = new URL(baseUrl);
    u.pathname = "/health";
    u.search = "";
    healthUrl = u.toString();
  } catch {}
  const repoRoot = path.resolve(__dirname, "..", "..");
  const binaryName = process.platform === "win32" ? "freepi-bridge.exe" : "freepi-bridge";
  const binary = [process.env.FREEPI_BRIDGE_BIN, path.join(__dirname, ".bin", binaryName), path.join(repoRoot, ".bin", binaryName)]
    .find((p) => p && fs.existsSync(p));
  return { healthUrl, binary };
}

function isBridgeHealthy(healthUrl) {
  return new Promise((resolve) => {
    const req = http.get(healthUrl, { timeout: 2500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
  });
}

function freepiFleetScript() {
  return [
    process.env.FREEPI_FLEET_SCRIPT,
    path.join(__dirname, "scripts", "freepi-fleet.mjs"),
    path.resolve(__dirname, "..", "..", "scripts", "freepi-fleet.mjs"),
    path.resolve(process.cwd(), "scripts", "freepi-fleet.mjs"),
  ].find((p) => p && fs.existsSync(p)) || null;
}

function freepiFirstToken() {
  for (const raw of [process.env.ROUTERMOD_FREEPI_DB_SESSIONS, process.env.FREEPI_SESSIONS]) {
    for (const entry of String(raw || "").split(",")) {
      const item = entry.trim();
      const value = item.slice(item.indexOf("=") + 1).trim();
      if (value && !value.toLowerCase().endsWith(".json")) return value;
    }
  }
  return process.env.FREEPI_TOKEN || null;
}

async function spawnFreepiBridge() {
  const cfg = freepiBridgeConfig();
  if (!cfg.binary) {
    console.error("[FreePiBridge] binary missing — run `node scripts/install-freepi-bridge.mjs`");
    return;
  }
  const hasToken = process.env.FREEPI_TOKEN
    || process.env.ROUTERMOD_FREEPI_DB_SESSIONS
    || process.env.FREEPI_SESSIONS;
  if (!hasToken) {
    console.log("[FreePiBridge] no FreePi token yet — connect FreePi from the Providers page first");
    return;
  }

  // The fleet owns the bridge port and fans requests over every FreePi session it
  // can find (one bridge instance per session), so the provider no longer depends
  // on a single account. Falls back to a plain bridge when the script is missing.
  const fleet = freepiFleetScript();
  const child = fleet
    ? spawn(process.execPath, [fleet], {
        cwd: path.dirname(fleet),
        stdio: "ignore",
        detached: false,
        windowsHide: true,
        env: {
          ...process.env,
          FREEPI_SESSIONS: [process.env.ROUTERMOD_FREEPI_DB_SESSIONS, process.env.FREEPI_SESSIONS]
            .filter(Boolean)
            .join(","),
          FREEPI_BRIDGE_BIN: cfg.binary,
          FREEPI_BRIDGE_PORT: process.env.FREEPI_BRIDGE_PORT || "8787",
        },
      })
    : spawn(cfg.binary, ["start", "--port", process.env.FREEPI_BRIDGE_PORT || "8787"], {
        cwd: path.dirname(cfg.binary),
        stdio: "ignore",
        detached: false,
        windowsHide: true,
        env: { ...process.env, FREEPI_TOKEN: freepiFirstToken() || "" },
      });
  freepiBridgeChild = child;
  freepiBridgeLastState = "starting";
  console.log(fleet
    ? `[FreePiBridge] starting session fleet via ${fleet} (pid ${child.pid || "?"})`
    : `[FreePiBridge] starting ${cfg.binary} (pid ${child.pid || "?"})`);
  child.on("error", (err) => console.error("[FreePiBridge] spawn failed:", err.message));
  child.on("exit", (code) => {
    if (freepiBridgeChild !== child || freepiBridgeStopping) return;
    freepiBridgeChild = null;
    freepiBridgeLastState = "stopped";
    console.warn(`[FreePiBridge] exited (code ${code}) — restarting in 10s`);
    clearTimeout(freepiBridgeRestartTimer);
    freepiBridgeRestartTimer = setTimeout(() => {
      freepiBridgeRestartTimer = null;
      startFreepiBridgeSupervisor();
    }, 10000);
    if (freepiBridgeRestartTimer.unref) freepiBridgeRestartTimer.unref();
  });
}

function freepiHasToken() {
  return Boolean(
    process.env.FREEPI_TOKEN
    || process.env.ROUTERMOD_FREEPI_DB_SESSIONS
    || String(process.env.FREEPI_SESSIONS || "").split(",").some((entry) => {
      const value = entry.slice(entry.indexOf("=") + 1).trim();
      return value && !value.toLowerCase().endsWith(".json");
    })
  );
}

// The fleet only discovers sessions at boot, so watch the database-derived
// environment value and restart it when accounts are added or removed.
function freepiSessionsFingerprint() {
  const sessions = [
    process.env.ROUTERMOD_FREEPI_DB_SESSIONS || "",
    process.env.FREEPI_SESSIONS || "",
    process.env.FREEPI_TOKEN || "",
  ].join("#");
  return crypto.createHash("sha256").update(sessions).digest("hex");
}

function restartFreepiBridgeForSessionChange() {
  const child = freepiBridgeChild;
  freepiBridgeChild = null;
  freepiBridgeLastState = "stopped";
  clearTimeout(freepiBridgeRestartTimer);
  freepiBridgeRestartTimer = null;
  if (child && child.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
  }
}

let freepiSessionFingerprintLast = null;

async function startFreepiBridgeSupervisor() {
  if (freepiBridgeStopping || process.env.DISABLE_FREEPI_BRIDGE) return;
  const cfg = freepiBridgeConfig();

  const fingerprint = freepiSessionsFingerprint();
  if (freepiSessionFingerprintLast === null) freepiSessionFingerprintLast = fingerprint;
  else if (fingerprint !== freepiSessionFingerprintLast) {
    freepiSessionFingerprintLast = fingerprint;
    console.log("[FreePiBridge] FreePi accounts changed — reloading session fleet");
    restartFreepiBridgeForSessionChange();
    return;
  }
  // Never stack a second fleet while one is already spawned (the health probe
  // briefly fails while bridges boot).
  if (freepiBridgeChild) return;
  if (await isBridgeHealthy(cfg.healthUrl)) {
    if (freepiBridgeLastState !== "healthy") {
      console.log("[FreePiBridge] healthy — bridge running");
      freepiBridgeLastState = "healthy";
    }
    return;
  }
  if (!freepiHasToken()) {
    if (freepiBridgeLastState !== "waiting-auth") {
      console.log("[FreePiBridge] waiting for FreePi sign-in from the Providers page");
      freepiBridgeLastState = "waiting-auth";
    }
    return;
  }
  await spawnFreepiBridge();
}

function stopFreepiBridgeSupervisor() {
  freepiBridgeStopping = true;
  clearInterval(freepiBridgePollTimer);
  clearTimeout(freepiBridgeRestartTimer);
  const child = freepiBridgeChild;
  freepiBridgeChild = null;
  if (child && child.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
  }
}

function startInitializeAppFromCustomServer() {
  if (global.__appBootstrapped) return;
  global.__appBootstrapped = true;
  const modPath = path.join(__dirname, "src", "shared", "services", "initializeApp.js");
  import(pathToFileURL(modPath).href)
    .then((m) => {
      try {
        (m.default || m.initializeApp || m)();
      } catch (e) {
        console.error("[InitApp] start failed:", e && e.message ? e.message : e);
      }
    })
    .catch((e) => {
      console.error("[InitApp] import failed:", e && e.message ? e.message : e);
    });
}

http.createServer = (...args) => {
  const handler = args.find((a) => typeof a === "function");
  const rest = args.filter((a) => typeof a !== "function");
  if (!handler) return origCreate(...args);
  const wrapped = (req, res) => {
    const socketIp = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "";
    const xff = req.headers["x-forwarded-for"];
    const xRealIp = req.headers["x-real-ip"];
    const viaProxy = !!(xff || xRealIp);
    const isLoopbackProxy = socketIp === "127.0.0.1" || socketIp === "::1" || socketIp === "::ffff:127.0.0.1";
    const cfIp = req.headers["cf-connecting-ip"] ? String(req.headers["cf-connecting-ip"]).trim() : "";
    let tunnelIp = "";
    if (isLoopbackProxy && cfIp) {
      tunnelIp = cfIp;
      const hops = xff ? String(xff).split(",").map((s) => s.trim()).filter(Boolean) : [];
      if (req.headers["cf-worker"] && hops.length >= 2 && hops[hops.length - 1] === cfIp) {
        tunnelIp = hops[hops.length - 2];
      }
    }
    const proxyIp = tunnelIp || xRealIp || (xff ? String(xff).split(",")[0].trim() : "");
    const ip = isLoopbackProxy && proxyIp ? proxyIp : socketIp;
    delete req.headers["x-9r-real-ip"];
    delete req.headers["x-forwarded-for"];
    delete req.headers["x-9r-via-proxy"];
    delete req.headers["x-9r-peer-token"];
    req.headers["x-9r-real-ip"] = ip;
    req.headers["x-9r-peer-token"] = PEER_TOKEN;
    if (viaProxy) req.headers["x-9r-via-proxy"] = "1";
    return handler(req, res);
  };
  const server = origCreate(...rest, wrapped);
  registerServer(server);
  server.once("listening", () => {
    startBackgroundTokenRefreshFromCustomServer();
    startBackgroundConnectionHealthFromCustomServer();
    startBackgroundCookieRefreshFromCustomServer();
    startBackupSchedulerFromCustomServer();
    startInitializeAppFromCustomServer();
    startSolanaBridgeSupervisor();
    startFreepiBridgeSupervisor();
    freepiBridgePollTimer = setInterval(() => { startFreepiBridgeSupervisor(); }, 10000);
    if (freepiBridgePollTimer.unref) freepiBridgePollTimer.unref();
    const stopBridges = () => { stopSolanaBridgeSupervisor(); stopFreepiBridgeSupervisor(); };
    // Bridges stay alive until the last in-flight response finishes so a
    // restart does not break an active stream that still needs the bridge.
    registerShutdownTask(stopBridges);
    process.once("exit", stopBridges);
  });
  const origEmit = server.emit;
  server.emit = function (event, ...eventArgs) {
    const [req, socket, head] = eventArgs;
    if (event !== "upgrade" || String(req.headers.upgrade || "").toLowerCase() !== "h2c") {
      return origEmit.call(this, event, ...eventArgs);
    }

    const contentLength = Number(req.headers["content-length"] || 0);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
      socket.destroy();
      return true;
    }
    const chunks = [head];
    let received = head.length;
    const serve = () => {
      const replay = new http.IncomingMessage(socket);
      Object.assign(replay, { method: req.method, url: req.url, headers: req.headers, complete: true });
      if (received) replay.push(Buffer.concat(chunks, received).subarray(0, contentLength));
      replay.push(null);
      const res = new http.ServerResponse(replay);
      res.shouldKeepAlive = false;
      res.assignSocket(socket);
      res.once("finish", () => socket.end());
      Promise.resolve().then(() => wrapped(replay, res)).catch((error) => {
        console.error("Failed to downgrade h2c request", error);
        socket.destroy();
      });
    };
    if (received >= contentLength) serve();
    else {
      socket.on("data", function readBody(chunk) {
        chunks.push(chunk);
        received += chunk.length;
        if (received < contentLength) return;
        socket.off("data", readBody);
        serve();
      });
      socket.resume();
    }
    delete req.headers.upgrade;
    delete req.headers["http2-settings"];
    req.headers.connection = "close";
    return true;
  };
  return server;
};

if (require.main === module) {
  // Running from a standalone bundle: server.js sits beside this wrapper and
  // already embeds the build's own dist directory (which may be .next-green
  // for a blue/green slot). Load it directly so no `next start` lookup of a
  // hard-coded .next directory can fail.
  const bundledServer = path.join(__dirname, "server.js");
  if (fs.existsSync(bundledServer) && fs.existsSync(path.join(__dirname, "node_modules", "next"))) {
    process.env.NODE_ENV = process.env.NODE_ENV || "production";
    require(bundledServer);
    return;
  }
  const distDir = process.env.NEXT_DIST_DIR || ".next";
  const standaloneCustom = path.join(__dirname, distDir, "standalone", "custom-server.js");
  if (fs.existsSync(standaloneCustom)) {
    const { spawn } = require("child_process");
    const child = spawn(process.execPath, [standaloneCustom, ...process.argv.slice(2)], {
      stdio: "inherit",
      env: { ...process.env, PORT: APP_PORT, HOSTNAME: APP_HOSTNAME, ROUTERMOD_APP_PORT: APP_PORT },
      cwd: __dirname,
      windowsHide: true,
    });
    // Keep the wrapper alive until the real server finishes draining.
    const forward = (signal) => {
      try { child.kill(signal); } catch {}
    };
    process.once("SIGTERM", () => forward("SIGTERM"));
    process.once("SIGINT", () => forward("SIGINT"));
    child.on("exit", (code) => process.exit(code ?? 0));
    return;
  }
  const nextBin = require.resolve("next/dist/bin/next");
  process.argv = [process.argv[0], nextBin, "start", ...process.argv.slice(2)];
  require(nextBin);
}
