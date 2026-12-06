import { findWarpCli, warpStatus, warpProxyReachable } from "./warpRotator";
import { getSettings, updateSettings } from "../db/repos/settingsRepo";
import { createProxyPool, getProxyPools } from "@/models";

const POOL_NAME = "RouterMod WARP (auto)";
let started = false;
let lastTickState = null;
let installAttempted = false;

async function installWarpCli() {
  if (installAttempted) return false;
  installAttempted = true;
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const path = await import("node:path");
    const fs = await import("node:fs");
    const { pathToFileURL } = await import("node:url");
    const roots = [process.env.ROUTERMOD_ROOT, process.cwd(), path.resolve(process.cwd(), "..", "..")]
      .filter(Boolean);
    const scriptPath = roots
      .map((root) => path.join(root, "scripts", "install-warp.mjs"))
      .find((candidate) => fs.existsSync(candidate));
    if (!scriptPath) {
      console.warn("[WarpAutoStart] install script not found; set ROUTERMOD_ROOT or install WARP manually");
      return false;
    }
    const script = pathToFileURL(scriptPath).href;
    await promisify(execFile)(process.execPath, [script], { timeout: 360000, windowsHide: true });
    return !!findWarpCli();
  } catch (error) {
    console.warn("[WarpAutoStart] auto-install failed:", error?.message || error);
    return false;
  }
}

async function ensureTunnel(bin, port) {
  const run = async (args) => {
    try {
      const { execFile } = await import("node:child_process");
      const { promisify } = await import("node:util");
      const exec = promisify(execFile);
      for (const argv of [["--accept-tos", ...args], args]) {
        try { await exec(bin, argv, { timeout: 15000, windowsHide: true }); return true; }
        catch {  }
      }
    } catch {  }
    return false;
  };
  const status = await warpStatus().catch(() => ({ connected: false, raw: "" }));
  if (status.connected && await warpProxyReachable()) return true;
  if (status.connected) await run(["disconnect"]);
  if (/registration missing|not registered/i.test(status.raw || "")) await run(["registration", "new"]);
  await run(["mode", "proxy"]);
  await run(["proxy", "port", String(port)]);
  await run(["connect"]);
  for (let i = 0; i < 12; i += 1) {
    await new Promise((r) => setTimeout(r, 2500));
    const s = await warpStatus().catch(() => ({ connected: false }));
    if (s.connected) return true;
  }
  return false;
}

async function ensureProviderWiring(port) {
  try {
    const pools = await getProxyPools({});
    let pool = (pools || []).find(
      (p) => p.name === POOL_NAME || p.proxyUrl === `http://127.0.0.1:${port}`,
    );
    if (!pool) {
      pool = await createProxyPool({
        name: POOL_NAME,
        type: "http",
        proxyUrl: `http://127.0.0.1:${port}`,
        isActive: true,
        strictProxy: true,
      });
    }
    const settings = await getSettings();
    const strategies = { ...(settings?.providerStrategies || {}) };
    const current = strategies.opencode || {};
    if (!current.proxyPoolId) {
      strategies.opencode = { ...current, proxyPoolId: pool.id, rotateStrategy: "none" };
      await updateSettings({ providerStrategies: strategies });
    }
    return true;
  } catch (error) {
    console.error("[WarpAutoStart] wiring failed:", error?.message || error);
    return false;
  }
}

export function startWarpAutoStart() {
  if (started) return;
  started = true;
  const port = Number(process.env.ROUTERMOD_WARP_PORT || 40000);

  const tick = async () => {
    if (process.env.ROUTERMOD_WARP_DISABLE === "1") return;
    // A userspace tunnel (wireproxy/warp-plus) already owns the proxy port, so
    // there is nothing to install or supervise here.
    if (await warpProxyReachable()) {
      if (lastTickState !== "userspace") {
        lastTickState = "userspace";
        console.log("[WarpAutoStart] ready · userspace WARP proxy is listening on 127.0.0.1:40000");
      }
      return;
    }
    let bin = findWarpCli();
    if (!bin) {
      const installed = await installWarpCli();
      if (!installed) {
        if (lastTickState !== "no-cli") {
          lastTickState = "no-cli";
          console.warn("[WarpAutoStart] degraded · warp-cli unavailable (WARP is not installed)");
        }
        return;
      }
      bin = findWarpCli();
      if (!bin) return;
      console.log("[WarpAutoStart] warp-cli installed automatically");
    }
    const ok = await ensureTunnel(bin, port);
    const proxyOk = await warpProxyReachable();
    const tickState = `${ok}:${proxyOk}`;
    if (tickState !== lastTickState) {
      lastTickState = tickState;
      const healthy = ok && proxyOk;
      const write = healthy ? console.log : console.warn;
      write(`[WarpAutoStart] ${healthy ? "ready" : "degraded"} · WARP ${ok ? "connected" : "disconnected"} · proxy ${proxyOk ? "reachable" : "unreachable"}`);
    }
    if (ok) await ensureProviderWiring(port);
  };

  const initial = setTimeout(tick, 6_000);
  initial.unref?.();
  const timer = setInterval(tick, 20_000);
  timer.unref?.();
}
