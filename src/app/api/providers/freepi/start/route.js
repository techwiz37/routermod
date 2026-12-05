import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const dynamic = "force-dynamic";

function bridgeBin() {
  return [process.env.FREEPI_BRIDGE_BIN, path.join(process.cwd(), ".bin", "freepi-bridge"), path.resolve(process.cwd(), "..", "..", ".bin", "freepi-bridge")]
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
  const credPath = path.join(os.homedir(), ".free-pi", "agent", "credentials.json");
  if (!process.env.FREEPI_TOKEN && !fs.existsSync(credPath)) {
    return NextResponse.json({ error: "FreePi token belum ada — login dulu dari halaman provider" }, { status: 400 });
  }
  try {
    const fleet = fleetScript();
    const child = fleet
      ? spawn(process.execPath, [fleet], {
          cwd: path.dirname(fleet),
          stdio: "ignore",
          detached: true,
          env: { ...process.env, FREEPI_BRIDGE_BIN: bin, FREEPI_BRIDGE_PORT: process.env.FREEPI_BRIDGE_PORT || "8787" },
        })
      : spawn(bin, ["start", "--port", process.env.FREEPI_BRIDGE_PORT || "8787"], {
      cwd: path.dirname(bin), stdio: "ignore", detached: true,
    });
    child.unref();
    return NextResponse.json({ success: true, pid: child.pid });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
