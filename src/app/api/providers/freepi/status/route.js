import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";

import {
  listFreePiConnections,
  refreshFreePiSessionEnvironment,
} from "@/lib/freepiConnection";

export const dynamic = "force-dynamic";

function bridgeBin() {
  const binaryName = process.platform === "win32" ? "freepi-bridge.exe" : "freepi-bridge";
  const candidates = [
    process.env.FREEPI_BRIDGE_BIN,
    path.join(process.cwd(), ".bin", binaryName),
    path.resolve(process.cwd(), "..", "..", ".bin", binaryName),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

async function probe(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: true, data };
    }
    return { ok: false, status: res.status };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export async function GET() {
  const baseUrl = process.env.FREEPI_BRIDGE_BASE_URL || "http://127.0.0.1:8787/v1/chat/completions";
  let healthUrl = baseUrl;
  try {
    const u = new URL(baseUrl);
    u.pathname = "/health";
    u.search = "";
    healthUrl = u.toString();
  } catch {}

  const sessions = await refreshFreePiSessionEnvironment();
  const connections = await listFreePiConnections();
  const hasExternalToken = String(process.env.FREEPI_SESSIONS || "").split(",").some((entry) => {
    const value = entry.slice(entry.indexOf("=") + 1).trim();
    return value && !value.toLowerCase().endsWith(".json");
  });
  const hasToken = sessions.length > 0 || Boolean(process.env.FREEPI_TOKEN) || hasExternalToken;
  const [health, models, fleet] = await Promise.all([
    probe(healthUrl),
    probe(baseUrl.replace(/\/chat\/completions\/?$/, "/models")),
    probe(healthUrl.replace(/\/health$/, "/fleet/status")),
  ]);

  return NextResponse.json({
    hasToken,
    tokenSource: sessions.length > 0 ? "database" : (hasToken ? "env" : null),
    connectionId: connections[0]?.id || null,
    connectionName: connections[0]?.name || null,
    databaseSessionCount: sessions.length,
    accounts: connections.map((c) => ({ id: c.id, name: c.name, email: c.email })),
    bridgeInstalled: !!bridgeBin(),
    bridgeRunning: health.ok,
    bridgeHealth: health,
    sessions: fleet.ok ? (fleet.data?.sessions || []) : [],
    sessionCount: fleet.ok ? (fleet.data?.sessions || []).length : 0,
    models: models.ok ? (models.data?.data || []).map((m) => m.id) : [],
    authCommand: null,
  });
}
