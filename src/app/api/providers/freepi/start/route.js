import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { refreshFreePiSessionEnvironment } from "@/lib/freepiConnection";

export const dynamic = "force-dynamic";

function bridgeBin() {
  const binaryName = process.platform === "win32" ? "freepi-bridge.exe" : "freepi-bridge";
  return [process.env.FREEPI_BRIDGE_BIN, path.join(process.cwd(), ".bin", binaryName), path.resolve(process.cwd(), "..", "..", ".bin", binaryName)]
    .find((p) => p && fs.existsSync(p)) || null;
}

function fleetScript() {
  return [
    process.env.FREEPI_FLEET_SCRIPT,
    path.join(process.cwd(), "scripts", "freepi-fleet.mjs"),
    path.resolve(process.cwd(), "..", "..", "scripts", "freepi-fleet.mjs"),
  ].find((p) => p && fs.existsSync(p)) || null;
}

export async function POST() {
  const bin = bridgeBin();
  if (!bin) return NextResponse.json({ error: "Bridge binary not installed" }, { status: 400 });
  const sessions = await refreshFreePiSessionEnvironment();
  const externalSessions = String(process.env.FREEPI_SESSIONS || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => {
      const value = entry.slice(entry.indexOf("=") + 1).trim();
      return value && !value.toLowerCase().endsWith(".json");
    });
  const configuredSessions = [process.env.ROUTERMOD_FREEPI_DB_SESSIONS, ...externalSessions]
    .filter(Boolean)
    .join(",");
  if (!sessions.length && !process.env.FREEPI_TOKEN && externalSessions.length === 0) {
    return NextResponse.json({ error: "FreePi token belum ada — login dulu dari halaman provider" }, { status: 400 });
  }

  if (process.env.NINEROUTER_PEER_TOKEN && !process.env.DISABLE_FREEPI_BRIDGE) {
    return NextResponse.json({ success: true, managed: true, sessionCount: sessions.length });
  }

  const port = process.env.FREEPI_BRIDGE_PORT || "8787";
  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    if (health.ok) return NextResponse.json({ success: true, alreadyRunning: true, sessionCount: sessions.length });
  } catch {}

  try {
    const fleet = fleetScript();
    const fleetEnv = {
      ...process.env,
      FREEPI_SESSIONS: configuredSessions,
      FREEPI_BRIDGE_BIN: bin,
      FREEPI_BRIDGE_PORT: port,
    };
    const child = fleet
      ? spawn(process.execPath, [fleet], {
          cwd: path.dirname(fleet),
          stdio: "ignore",
          detached: true,
          env: fleetEnv,
        })
      : spawn(bin, ["start", "--port", process.env.FREEPI_BRIDGE_PORT || "8787"], {
      cwd: path.dirname(bin),
      stdio: "ignore",
      detached: true,
      env: { ...fleetEnv, FREEPI_TOKEN: sessions[0]?.token || process.env.FREEPI_TOKEN },
    });
    child.unref();
    return NextResponse.json({ success: true, pid: child.pid });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
