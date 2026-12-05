#!/usr/bin/env node
/**
 * routermod-gateway — stable public listener for zero-downtime deploys.
 *
 * The Next.js server no longer binds the public port directly. This small
 * reverse proxy owns ROUTERMOD_GATEWAY_PORT (default 1337) and forwards to the
 * currently active build on a private port. Deploys start the new build on the
 * other slot, health-check it, then update the state file; existing keep-alive
 * connections stay attached to the old build until they finish.
 *
 * State file: ROUTERMOD_GATEWAY_STATE (default <repo>/.routermod-gateway.json)
 *   { "activePort": 1338, "activeSlot": "a", ... }
 */
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.ROUTERMOD_GATEWAY_PORT || process.env.PORT || 1337);
const HOST = process.env.ROUTERMOD_GATEWAY_HOST || "0.0.0.0";
const STATE_FILE = process.env.ROUTERMOD_GATEWAY_STATE || path.join(ROOT, ".routermod-gateway.json");
const FALLBACK_PORT = Number(process.env.ROUTERMOD_GATEWAY_FALLBACK_PORT || process.env.ROUTERMOD_APP_PORT || 1337);

let cached = { mtimeMs: -1, activePort: FALLBACK_PORT };

function activePort() {
  try {
    const stat = fs.statSync(STATE_FILE);
    if (stat.mtimeMs !== cached.mtimeMs) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
      const port = Number(parsed?.activePort);
      if (Number.isInteger(port) && port > 0) {
        cached = { mtimeMs: stat.mtimeMs, activePort: port };
      }
    }
  } catch {}
  return cached.activePort;
}

function log(...args) {
  console.log(`[gateway ${new Date().toISOString().slice(11, 19)}]`, ...args);
}

function clientIp(req) {
  return String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
}

function proxyHeaders(req) {
  const headers = { ...req.headers };
  const ip = clientIp(req);
  const prior = headers["x-forwarded-for"];
  headers["x-forwarded-for"] = prior ? `${prior}, ${ip}` : ip;
  if (!headers["x-forwarded-proto"]) {
    headers["x-forwarded-proto"] = req.socket?.encrypted ? "https" : "http";
  }
  if (!headers["x-forwarded-host"]) headers["x-forwarded-host"] = headers.host || "";
  return headers;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = String(req.url || "/");
  if (url === "/__gateway/health" || url.startsWith("/__gateway/health?")) {
    sendJson(res, 200, { ok: true, role: "routermod-gateway", port: PORT, activePort: activePort() });
    return;
  }
  if (url === "/__gateway/status" || url.startsWith("/__gateway/status?")) {
    sendJson(res, 200, {
      ok: true,
      role: "routermod-gateway",
      port: PORT,
      activePort: activePort(),
      stateFile: STATE_FILE,
      uptimeSec: Math.round(process.uptime()),
    });
    return;
  }

  const port = activePort();
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port,
      path: req.url,
      method: req.method,
      headers: proxyHeaders(req),
    },
    (up) => {
      const headers = { ...up.headers };
      // Let Node re-apply hop-by-hop framing for the downstream connection.
      delete headers.connection;
      delete headers["keep-alive"];
      delete headers["transfer-encoding"];
      res.writeHead(up.statusCode || 502, up.statusMessage || undefined, headers);
      if (res.socket) res.socket.setNoDelay(true);
      up.pipe(res);
      up.on("error", () => res.destroy());
      res.on("close", () => up.destroy());
    },
  );

  upstream.setTimeout(0);
  upstream.on("error", (error) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    log(`backend ${port} unavailable: ${error.message}`);
    sendJson(
      res,
      503,
      { error: { message: "RouterMod is switching builds, please retry.", type: "service_unavailable" } },
      { "retry-after": "1" },
    );
  });
  req.on("aborted", () => upstream.destroy());
  req.pipe(upstream);
});

// Preserve WebSocket/HTTP upgrade traffic (for example proxied CLI sessions).
server.on("upgrade", (req, socket, head) => {
  const port = activePort();
  const upstream = net.connect(port, "127.0.0.1", () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.listen(PORT, HOST, () => {
  log(`listening on ${HOST}:${PORT} → active backend ${activePort()} (state ${STATE_FILE})`);
});

function shutdown() {
  try {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref?.();
  } catch {
    process.exit(0);
  }
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
