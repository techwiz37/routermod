#!/usr/bin/env node
/**
 * deploy — build in the idle slot and switch traffic without dropping clients.
 *
 * Layout:
 *   routermod-gateway : owns the public port (default 1337), never replaced
 *   routermod-a       : slot A, port 1338, build dir .next
 *   routermod-b       : slot B, port 1339, build dir .next-green
 *
 * The script stops the idle slot, builds fresh code into its dist directory,
 * starts it, waits for /api/health, then updates the gateway state file. The
 * active slot keeps serving (including streams) until the new slot is healthy;
 * it is retired afterwards so in-flight requests can drain.
 *
 * Usage: node scripts/deploy.mjs [--skip-build]
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATEWAY_PORT = Number(process.env.ROUTERMOD_GATEWAY_PORT || 1337);
const STATE_FILE = process.env.ROUTERMOD_GATEWAY_STATE || path.join(ROOT, ".routermod-gateway.json");
const CONFIG_DIR = path.join(ROOT, ".routermod-deploy");
const SHUTDOWN_GRACE_MS = Number(process.env.ROUTERMOD_SHUTDOWN_GRACE_MS || 900000);
const SKIP_BUILD = process.argv.includes("--skip-build");

const SLOTS = {
  a: { key: "a", name: "routermod-a", port: 1338, dist: ".next" },
  b: { key: "b", name: "routermod-b", port: 1339, dist: ".next-green" },
};

function log(...args) {
  console.log(`[deploy]`, ...args);
}

function fail(message) {
  console.error(`[deploy] ERROR: ${message}`);
  process.exit(1);
}

function readState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    const slot = parsed?.activeSlot;
    return {
      activeSlot: slot === "a" || slot === "b" ? slot : null,
      activePort: Number(parsed?.activePort) || null,
    };
  } catch {
    return { activeSlot: null, activePort: null };
  }
}

function writeState(slot, extra = {}) {
  const payload = {
    activeSlot: slot.key,
    activePort: slot.port,
    gatewayPort: GATEWAY_PORT,
    updatedAt: new Date().toISOString(),
    ...extra,
  };
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
  fs.renameSync(tmp, STATE_FILE);
}

function quoteArg(part) {
  return /[\s"]/.test(part) ? `"${part.replace(/"/g, '""')}"` : part;
}

// Windows needs a shell for npm.cmd/pm2.cmd. Passing args together with
// shell: true triggers DEP0190, so build the command line ourselves and run it
// through cmd.exe instead.
function runCommand(command, args, options = {}) {
  if (process.platform === "win32") {
    const line = [command, ...args].map(quoteArg).join(" ");
    return spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", line], {
      cwd: ROOT,
      shell: false,
      ...options,
    });
  }
  return spawnSync(command, args, { cwd: ROOT, shell: false, ...options });
}

function pm2(args, { quiet = false, allowMissing = false } = {}) {
  const result = runCommand("pm2", args, { encoding: "utf8" });
  const status = result.status ?? 1;
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  // Deleting/stopping an app that is already gone is expected during a
  // blue/green switch, not an error worth printing.
  const alreadyGone = /Process or Namespace .* not found/i.test(output);
  if (!quiet || (status !== 0 && !(allowMissing && alreadyGone))) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  return status;
}

function gatewayIsUp() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port: GATEWAY_PORT, path: "/__gateway/health", timeout: 1500 },
      (res) => {
        let body = "";
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => {
          try {
            const data = JSON.parse(body);
            resolve(data?.role === "routermod-gateway" ? data : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.on("error", () => resolve(null));
  });
}

function health(port) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port, path: "/api/health", timeout: 3000 },
      (res) => {
        res.resume();
        resolve((res.statusCode || 0) >= 200 && (res.statusCode || 0) < 400);
      },
    );
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The solana provider is served by a local Python bridge. Provision its
// runtime before the build so a fresh machine is ready after the deploy. This
// is idempotent and never blocks the deploy.
function ensureSolanaBridge() {
  if (process.env.SKIP_SOLANA_SETUP === "1" || process.env.DISABLE_SOLANA_BRIDGE === "1") return;
  log("checking the Solana bridge runtime");
  const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "setup-solana-bridge.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
  });
  if ((result.status ?? 1) !== 0) {
    log("Solana bridge is not ready; the solana provider will answer 503 until it is");
  }
}

async function waitFor(check, { timeoutMs = 180000, intervalMs = 1000, label = "service" } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await sleep(intervalMs);
  }
  log(`timed out waiting for ${label}`);
  return false;
}

function writeConfig(fileName, app) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const file = path.join(CONFIG_DIR, fileName);
  fs.writeFileSync(file, `module.exports = ${JSON.stringify({ apps: [app] }, null, 2)};\n`);
  return file;
}

function buildSlot(slot) {
  // Stop the idle slot first. Its dist directory (and the bundled bridge
  // executable) must not be in use while Next.js writes the new build.
  pm2(["delete", slot.name], { quiet: true, allowMissing: true });
  log(`building into ${slot.dist} (this can take a few minutes)`);
  const result = runCommand("npm", ["run", "build"], {
    env: { ...process.env, NEXT_DIST_DIR: slot.dist },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout || ""}\n${result.stderr || ""}`;
  if ((result.status ?? 1) !== 0) {
    process.stdout.write(output);
    fail(`build for ${slot.dist} failed; the active slot is still serving`);
  }

  // Print the milestones, not the whole Turbopack warning dump and route table.
  for (const line of output.split(/\r?\n/)) {
    if (/^(▲|✓|> @|> next)/.test(line)
      || /Compiled successfully|Generating static pages|Finalizing page optimization/.test(line)) {
      console.log(`  ${line.trimEnd()}`);
    }
  }
  const warnings = output.match(/Turbopack build encountered (\d+) warnings/);
  if (warnings) {
    console.log(`  ⚠ ${warnings[1]} Turbopack warnings suppressed (run "npm run build" to see them)`);
  }
  log(`build for ${slot.dist} completed`);
}

function startSlot(slot) {
  const standaloneDir = path.join(ROOT, slot.dist, "standalone");
  if (!fs.existsSync(path.join(standaloneDir, "custom-server.js"))) {
    fail(`build for slot ${slot.key} is missing at ${standaloneDir}`);
  }
  // Keep the runtime wrapper in sync even for --skip-build deploys.
  const wrapperSource = path.join(ROOT, "custom-server.js");
  if (fs.existsSync(wrapperSource)) {
    fs.copyFileSync(wrapperSource, path.join(standaloneDir, "custom-server.js"));
  }
  const config = writeConfig(`slot-${slot.key}.config.cjs`, {
    name: slot.name,
    cwd: standaloneDir,
    script: "custom-server.js",
    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    watch: false,
    restart_delay: 3000,
    kill_timeout: SHUTDOWN_GRACE_MS + 30000,
    max_restarts: 50,
    env: {
      NODE_ENV: "production",
      NEXT_DIST_DIR: slot.dist,
      PORT: String(slot.port),
      ROUTERMOD_APP_PORT: String(slot.port),
      ROUTERMOD_SHUTDOWN_GRACE_MS: String(SHUTDOWN_GRACE_MS),
      FETCH_CONNECT_TIMEOUT_MS: process.env.FETCH_CONNECT_TIMEOUT_MS || "300000",
      STREAM_FIRST_CHUNK_TIMEOUT_MS: process.env.STREAM_FIRST_CHUNK_TIMEOUT_MS || "300000",
      STREAM_STALL_TIMEOUT_MS: process.env.STREAM_STALL_TIMEOUT_MS || "360000",
    },
  });
  pm2(["delete", slot.name], { quiet: true, allowMissing: true });
  log(`starting ${slot.name} on port ${slot.port}`);
  if (pm2(["start", config, "--only", slot.name, "--update-env"], { quiet: true }) !== 0) {
    fail(`could not start ${slot.name}`);
  }
}

function startGateway(fallbackPort) {
  const config = writeConfig("gateway.config.cjs", {
    name: "routermod-gateway",
    cwd: ROOT,
    script: path.join("scripts", "routermod-gateway.mjs"),
    interpreter: "node",
    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    watch: false,
    restart_delay: 1000,
    kill_timeout: 10000,
    env: {
      NODE_ENV: "production",
      ROUTERMOD_GATEWAY_PORT: String(GATEWAY_PORT),
      ROUTERMOD_GATEWAY_STATE: STATE_FILE,
      ROUTERMOD_GATEWAY_FALLBACK_PORT: String(fallbackPort),
    },
  });
  pm2(["delete", "routermod-gateway"], { quiet: true, allowMissing: true });
  log(`starting routermod-gateway on port ${GATEWAY_PORT}`);
  if (pm2(["start", config, "--only", "routermod-gateway", "--update-env"], { quiet: true }) !== 0) {
    fail("could not start routermod-gateway");
  }
}

function stopOtherSlots(target) {
  for (const slot of Object.values(SLOTS)) {
    if (slot.name !== target.name) pm2(["stop", slot.name], { quiet: true, allowMissing: true });
  }
}

async function main() {
  const state = readState();
  const activeSlot = state.activeSlot ? SLOTS[state.activeSlot] : null;
  // With no recorded slot, assume the legacy app is serving from .next, so the
  // first build must go to the spare directory and never touch the live one.
  const target = activeSlot ? (activeSlot.key === "a" ? SLOTS.b : SLOTS.a) : SLOTS.b;
  if (activeSlot && activeSlot.name === target.name) {
    fail("refusing to deploy over the slot that is currently serving traffic");
  }

  log(`active slot: ${activeSlot ? `${activeSlot.name} (${activeSlot.port})` : "unknown/legacy"}`);
  log(`target slot: ${target.name} (${target.port}, ${target.dist})`);

  if (SKIP_BUILD) {
    log("skipping build (--skip-build)");
  } else {
    ensureSolanaBridge();
    buildSlot(target);
  }

  startSlot(target);
  const ok = await waitFor(() => health(target.port), { label: `${target.name} health` });
  if (!ok) {
    pm2(["delete", target.name], { quiet: true, allowMissing: true });
    fail(`${target.name} did not become healthy; the previous build is still serving`);
  }
  log(`${target.name} is healthy`);

  let previousPort = activeSlot?.port ?? state.activePort ?? null;
  let gateway = await gatewayIsUp();
  if (!gateway) {
    // First migration: release the public port from the legacy app, then let
    // the gateway own it. The new slot is already healthy at this point.
    pm2(["stop", "routermod"], { quiet: true, allowMissing: true });
    stopOtherSlots(target);
    writeState(target, { previousPort });
    startGateway(target.port);
    const started = await waitFor(() => gatewayIsUp(), { timeoutMs: 30000, intervalMs: 500, label: "gateway" });
    if (!started) {
      log("gateway failed to start — restoring the legacy service");
      pm2(["restart", "routermod"], { quiet: true });
      fail("gateway did not start; public port restored to legacy service");
    }
    gateway = await gatewayIsUp();
  } else {
    const reported = Number(gateway.activePort);
    if (Number.isInteger(reported) && reported > 0) previousPort = reported;
    writeState(target, { previousPort });
  }

  const switched = await waitFor(async () => {
    const current = await gatewayIsUp();
    return current?.activePort === target.port ? current : null;
  }, { timeoutMs: 15000, intervalMs: 500, label: "gateway switch" });

  if (!switched) {
    fail(`gateway did not switch to ${target.port}; state written for manual recovery`);
  }
  log(`traffic switched to ${target.name} on port ${target.port}`);

  if (activeSlot && activeSlot.name !== target.name) {
    log(`retiring ${activeSlot.name} after in-flight requests drain`);
    await sleep(15000);
    pm2(["delete", activeSlot.name], { quiet: true, allowMissing: true });
    log(`${activeSlot.name} retired`);
  }
  // The legacy app is no longer needed once the gateway owns the public port.
  pm2(["delete", "routermod"], { quiet: true, allowMissing: true });
  pm2(["save"], { quiet: true });

  log("done — public port stayed up during the deploy");
  log(`gateway: http://127.0.0.1:${GATEWAY_PORT}/__gateway/status`);
}

main().catch((error) => fail(error?.stack || error?.message || String(error)));
