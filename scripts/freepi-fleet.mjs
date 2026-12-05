#!/usr/bin/env node
/**
 * freepi-fleet — session pool + supervisor for the FreePi bridge.
 *
 * Problem: the routermod "freepi" provider is a single no-auth endpoint
 * (127.0.0.1:8787). Every request lands on one bridge bound to one FreePi
 * account, so the whole provider dies when that single session is rate limited
 * ("hourly_ceiling") or its bridge process crashes.
 *
 * This process owns the port routermod already points at (FREEPI_BRIDGE_PORT,
 * default 8787) and fans requests out over N bridge instances, one per FreePi
 * session, each on its own port with its own state dir:
 *
 *   8787  -> fleet balancer (what routermod talks to)
 *   8790+ -> freepi-bridge instances, one per session
 *
 * Rotation: least-busy first, skip sessions in cooldown, retry the next session
 * on 429/5xx. Responses are streamed through untouched (SSE safe).
 *
 * Session discovery (first match wins, duplicates removed):
 *   1. FREEPI_SESSIONS="label=/path/creds.json,label2=<jwt>"
 *   2. ~/.freepi-bridge/sessions/*.json      (drop extra accounts here)
 *   3. ~/.free-pi/agent/credentials.json     (default CLI account)
 *   4. /home/<user>/.free-pi/agent/credentials.json
 *
 * Env:
 *   FREEPI_BRIDGE_PORT        balancer port (default 8787)
 *   FREEPI_SESSION_PORT_START first bridge port (default 8790)
 *   FREEPI_FLEET_MAX_ATTEMPTS sessions tried per request (default 3)
 *   FREEPI_FLEET_COOLDOWN_429_MS / _5XX_MS
 *   FREEPI_BRIDGE_BIN         bridge binary path override
 *   FREEPI_AUTO_UPDATE        passed to sessions (default off here)
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync, spawnSync } from "node:child_process";

const HOME = os.homedir();
const BRIDGE_DIR = process.env.FREEPI_BRIDGE_DIR || path.join(HOME, ".freepi-bridge");
const SESSIONS_DIR = path.join(BRIDGE_DIR, "sessions");
const STATE_ROOT = path.join(BRIDGE_DIR, "fleet");
const FLEET_PORT = Number(process.env.FREEPI_FLEET_PORT || process.env.FREEPI_BRIDGE_PORT || 8787);
const FIRST_PORT = Number(process.env.FREEPI_SESSION_PORT_START || 8790);
const MAX_ATTEMPTS = Number(process.env.FREEPI_FLEET_MAX_ATTEMPTS || 3);
const COOLDOWN_429_MS = Number(process.env.FREEPI_FLEET_COOLDOWN_429_MS || 45000);
const COOLDOWN_5XX_MS = Number(process.env.FREEPI_FLEET_COOLDOWN_5XX_MS || 10000);
const HEALTH_INTERVAL_MS = 8000;
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const STARTED_AT = Date.now();

function log(...args) {
  console.log(`[fleet ${new Date().toISOString().slice(11, 19)}]`, ...args);
}

// A fleet restart leaves the previous generation's bridge processes behind.
// They keep holding their ports (health checks then pass against a stale
// bridge with dead credentials, so requests to them fail until cooldown and
// retry — the "sometimes slow" symptom). Before binding a port, evict any
// freepi-bridge process that is not our own child from it.
function evictStaleBridgeOnPort(port, { tries = 8 } = {}) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    let out = "";
    try {
      out = execFileSync("ss", ["-tlnpH"], { encoding: "utf8", timeout: 5000 });
    } catch {
      return; // ss unavailable — nothing we can safely detect
    }
    let pid = null;
    for (const line of out.split("\n")) {
      if (!line.includes(`:${port} `) && !line.includes(`:${port}\t`)) continue;
      const match = line.match(/pid=(\d+)/);
      if (match) { pid = Number(match[1]); break; }
    }
    if (!pid) return; // port free
    let cmdline = "";
    try { cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"); } catch { return; }
    if (!cmdline.includes("freepi-bridge")) return; // foreign listener — leave it alone
    log(`port ${port} held by stale freepi-bridge pid ${pid} — evicting`);
    try { process.kill(pid, "SIGTERM"); } catch {}
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch { break; }
      if (!alive) break;
      spawnSync("sleep", ["0.1"]);
    }
    try { process.kill(pid, 0); process.kill(pid, "SIGKILL"); } catch {}
    spawnSync("sleep", ["0.2"]);
  }
}

function findBridgeBinary() {
  const candidates = [
    process.env.FREEPI_BRIDGE_BIN,
    path.join(process.cwd(), ".bin", "freepi-bridge"),
    path.resolve(process.cwd(), "..", ".bin", "freepi-bridge"),
    path.resolve(process.cwd(), "..", "..", ".bin", "freepi-bridge"),
    path.join(HOME, ".freepi-bridge", "bin", "freepi-bridge"),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function safeLabel(value, fallback) {
  const label = String(value || "")
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return label || fallback;
}

/** Collect every FreePi session we can find without reading token contents. */
function discoverSessions() {
  const sessions = new Map();

  const addFile = (label, file, source) => {
    let real;
    try {
      real = fs.realpathSync(file);
      if (!fs.statSync(real).isFile() || fs.statSync(real).size === 0) return;
    } catch {
      return;
    }
    if (sessions.has(real)) return;
    sessions.set(real, { id: real, kind: "file", file: real, label: safeLabel(label, path.basename(path.dirname(path.dirname(real)))), source });
  };

  const addToken = (label, token, source) => {
    const digest = Buffer.from(token).toString("base64").slice(0, 12);
    const id = `token:${digest}`;
    if (sessions.has(id)) return;
    sessions.set(id, { id, kind: "token", token, label: safeLabel(label, `env-${digest}`), source });
  };

  for (const raw of String(process.env.FREEPI_SESSIONS || "").split(",")) {
    const item = raw.trim();
    if (!item) continue;
    const eq = item.indexOf("=");
    const label = eq > 0 ? item.slice(0, eq).trim() : "";
    const value = eq > 0 ? item.slice(eq + 1).trim() : item;
    if (!value) continue;
    if (value.endsWith(".json")) addFile(label, value, "env");
    else addToken(label, value, "env");
  }

  try {
    for (const entry of fs.readdirSync(SESSIONS_DIR)) {
      if (!entry.endsWith(".json") || entry.startsWith(".")) continue;
      addFile(entry.replace(/\.json$/i, ""), path.join(SESSIONS_DIR, entry), "sessions-dir");
    }
  } catch {}

  addFile("cli", path.join(HOME, ".free-pi", "agent", "credentials.json"), "cli");

  try {
    for (const user of fs.readdirSync("/home")) {
      addFile(user, path.join("/home", user, ".free-pi", "agent", "credentials.json"), "home");
    }
  } catch {}

  return [...sessions.values()];
}

class Session {
  constructor(spec, index) {
    this.spec = spec;
    this.index = index;
    this.port = FIRST_PORT + index;
    this.label = spec.label;
    this.source = spec.source;
    this.proc = null;
    this.healthy = false;
    this.cooldownUntil = 0;
    this.inflight = 0;
    this.successes = 0;
    this.failures = 0;
    this.rateLimited = 0;
    this.lastError = null;
    this.lastUsedAt = 0;
    this.restarts = 0;
    this.restartTimer = null;
    this.stateDir = path.join(STATE_ROOT, `${index}-${this.label}`);
  }

  toJSON() {
    return {
      label: this.label,
      source: this.source,
      port: this.port,
      healthy: this.healthy,
      inflight: this.inflight,
      cooldownMsLeft: Math.max(0, this.cooldownUntil - Date.now()),
      successes: this.successes,
      failures: this.failures,
      rateLimited: this.rateLimited,
      restarts: this.restarts,
      lastError: this.lastError,
      lastUsedAt: this.lastUsedAt ? new Date(this.lastUsedAt).toISOString() : null,
    };
  }

  start(binary) {
    if (this.proc) return;
    fs.mkdirSync(this.stateDir, { recursive: true });
    evictStaleBridgeOnPort(this.port);
    const env = {
      ...process.env,
      FREEPI_BRIDGE_DIR: this.stateDir,
      FREEPI_AUTO_UPDATE: process.env.FREEPI_AUTO_UPDATE || "off",
      HOST: "127.0.0.1",
      PORT: String(this.port),
      TZ: process.env.TZ || "UTC",
    };
    if (this.spec.kind === "token") {
      env.FREEPI_TOKEN = this.spec.token;
      delete env.FREEPI_CREDENTIALS;
    } else {
      env.FREEPI_CREDENTIALS = this.spec.file;
      delete env.FREEPI_TOKEN;
    }
    delete env.FREEPI_SESSIONS;

    const outFd = fs.openSync(path.join(this.stateDir, "session.log"), "a");
    this.proc = spawn(binary, ["start", "--port", String(this.port), "--bind", "127.0.0.1"], {
      env,
      stdio: ["ignore", outFd, outFd],
    });
    log(`session "${this.label}" -> port ${this.port} (pid ${this.proc.pid || "?"})`);
    this.proc.on("error", (error) => {
      this.lastError = error.message;
      log(`session "${this.label}" spawn failed: ${error.message}`);
    });
    this.proc.on("exit", (code, signal) => {
      this.proc = null;
      this.healthy = false;
      this.failures += 1;
      this.lastError = `bridge exited (code ${code ?? signal})`;
      log(`session "${this.label}" exited (${code ?? signal}) — restarting in 10s`);
      clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(() => {
        this.restarts += 1;
        this.start(binary);
      }, 10000);
      if (this.restartTimer.unref) this.restartTimer.unref();
    });
  }

  stop() {
    clearTimeout(this.restartTimer);
    if (this.proc) {
      try { this.proc.kill("SIGTERM"); } catch {}
      this.proc = null;
    }
  }

  probeHealth() {
    return new Promise((resolve) => {
      const req = http.get({ host: "127.0.0.1", port: this.port, path: "/health", timeout: 2500 }, (res) => {
        res.resume();
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        this.healthy = ok;
        if (ok) this.lastError = null;
        resolve(ok);
      });
      req.on("timeout", () => { req.destroy(); this.healthy = false; resolve(false); });
      req.on("error", (error) => { this.healthy = false; this.lastError = error.message; resolve(false); });
    });
  }
}

const binary = findBridgeBinary();
if (!binary) {
  log("bridge binary not found — set FREEPI_BRIDGE_BIN");
  process.exit(1);
}

const sessions = discoverSessions().map((spec, index) => new Session(spec, index));
if (sessions.length === 0) {
  log("no FreePi session found (no credentials file and no FREEPI_SESSIONS)");
  process.exit(1);
}
log(`${sessions.length} session(s) discovered: ${sessions.map((s) => s.label).join(", ")}`);

for (const session of sessions) session.start(binary);

async function healthLoop() {
  await Promise.all(sessions.map((session) => session.probeHealth()));
}
healthLoop();
const healthTimer = setInterval(healthLoop, HEALTH_INTERVAL_MS);
if (healthTimer.unref) healthTimer.unref();

function pickSession(tried) {
  const now = Date.now();
  const pool = sessions.filter((s) => !tried.has(s.id) && s.healthy && s.cooldownUntil <= now);
  if (pool.length === 0) return null;
  pool.sort((a, b) => (a.inflight - b.inflight) || (a.lastUsedAt - b.lastUsedAt));
  return pool[0];
}

function markCooldown(session, status, text) {
  const lower = String(text || "").toLowerCase();
  const isCapacity = lower.includes("hourly_ceiling") || lower.includes("spare capacity");
  const cooldown = Number(status) === 429
    ? (isCapacity ? Math.max(COOLDOWN_429_MS, 60000) : COOLDOWN_429_MS)
    : COOLDOWN_5XX_MS;
  session.cooldownUntil = Date.now() + cooldown;
  session.lastError = text ? String(text).slice(0, 300) : `HTTP ${status}`;
  if (Number(status) === 429) session.rateLimited += 1;
  session.failures += 1;
  log(`session "${session.label}" cooled down ${Math.round(cooldown / 1000)}s (HTTP ${status})`);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function forward(session, req, body) {
  return new Promise((resolve) => {
    const headers = { ...req.headers, host: `127.0.0.1:${session.port}` };
    delete headers["accept-encoding"];
    if (body.length > 0) headers["content-length"] = String(body.length);
    const upstream = http.request(
      { host: "127.0.0.1", port: session.port, path: req.url, method: req.method, headers },
      (res) => resolve(res),
    );
    upstream.setTimeout(10 * 60 * 1000, () => upstream.destroy(new Error("upstream timeout")));
    upstream.on("error", (error) => {
      session.failures += 1;
      session.lastError = error.message;
      resolve(null);
    });
    if (body.length > 0) upstream.write(body);
    upstream.end();
  });
}

function readAll(res, limit = 8192) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    res.on("data", (chunk) => {
      if (size < limit) { chunks.push(chunk); size += chunk.length; }
    });
    res.on("end", () => resolve(Buffer.concat(chunks).subarray(0, limit).toString("utf8")));
    res.on("error", () => resolve(""));
  });
}

async function statusPayload() {
  return {
    ok: sessions.some((s) => s.healthy),
    port: FLEET_PORT,
    attempts: MAX_ATTEMPTS,
    uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
    sessions: sessions.map((s) => s.toJSON()),
    binary,
    updatedAt: new Date().toISOString(),
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body), "cache-control": "no-store" });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = String(req.url || "/");
  if (url === "/health" || url.startsWith("/health?")) {
    const healthy = sessions.filter((s) => s.healthy).length;
    sendJson(res, healthy > 0 ? 200 : 503, {
      ok: healthy > 0,
      role: "freepi-fleet",
      sessions: sessions.length,
      healthy,
      version: "fleet",
    });
    return;
  }
  if (url === "/fleet/status" || url.startsWith("/fleet/status?")) {
    sendJson(res, 200, await statusPayload());
    return;
  }

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    sendJson(res, 413, { error: { message: error.message, type: "invalid_request_error" } });
    return;
  }

  const tried = new Set();
  let last = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const session = pickSession(tried);
    if (!session) break;
    tried.add(session.id);
    session.inflight += 1;
    let upstream = null;
    try {
      upstream = await forward(session, req, body);
    } finally {
      session.inflight = Math.max(0, session.inflight - 1);
    }
    if (!upstream) continue;

    const retryable = upstream.statusCode === 429 || upstream.statusCode >= 500;
    const hasAlternative = sessions.some((s) => !tried.has(s.id) && s.healthy && s.cooldownUntil <= Date.now());
    if (retryable && hasAlternative) {
      const text = await readAll(upstream, 4096);
      markCooldown(session, upstream.statusCode, text);
      last = { status: upstream.statusCode, headers: upstream.headers, body: text };
      continue;
    }

    session.lastUsedAt = Date.now();
    if (retryable) markCooldown(session, upstream.statusCode, "");
    else session.successes += 1;

    const headers = { ...upstream.headers };
    delete headers["connection"];
    delete headers["keep-alive"];
    res.writeHead(upstream.statusCode, headers);
    upstream.pipe(res);
    upstream.on("error", () => res.destroy());
    return;
  }

  if (last) {
    const headers = { ...last.headers, "content-length": Buffer.byteLength(last.body) };
    delete headers["transfer-encoding"];
    delete headers["connection"];
    res.writeHead(last.status, headers);
    res.end(last.body);
    return;
  }
  sendJson(res, 503, {
    error: {
      message: "No FreePi session is available right now. Try again in a little while.",
      type: "server_error",
      code: "service_unavailable",
    },
  });
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;

let listenAttempts = 0;
function listen() {
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE" && listenAttempts < 30) {
      listenAttempts += 1;
      log(`port ${FLEET_PORT} busy (attempt ${listenAttempts}) — retrying in 1s`);
      setTimeout(listen, 1000).unref();
      return;
    }
    log(`fatal: ${error.message}`);
    process.exit(1);
  });
  server.listen(FLEET_PORT, "127.0.0.1", () => {
    log(`balancer listening on 127.0.0.1:${FLEET_PORT} -> ${sessions.length} session(s)`);
  });
}
listen();

function shutdown(signal) {
  log(`shutting down (${signal})`);
  clearInterval(healthTimer);
  for (const session of sessions) session.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
