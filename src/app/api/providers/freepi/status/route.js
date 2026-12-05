import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";

import { listFreePiSessions, syncFreePiConnections } from "@/lib/freepiConnection";

export const dynamic = "force-dynamic";

function bridgeBin() {
  const candidates = [
    process.env.FREEPI_BRIDGE_BIN,
    path.join(process.cwd(), ".bin", "freepi-bridge"),
    path.resolve(process.cwd(), "..", "..", ".bin", "freepi-bridge"),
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

  // Signing in (browser or free-pi CLI) leaves one credential file per account
  // on disk, so mirror every session into its own connection here; otherwise
  // the provider page and the gateway keep saying "no connection".
  const sessions = listFreePiSessions();
  const connections = await syncFreePiConnections().catch(() => []);
  const hasToken = sessions.length > 0;
  const [health, models, fleet] = await Promise.all([
    probe(healthUrl),
    probe(baseUrl.replace(/\/chat\/completions\/?$/, "/models")),
    probe(healthUrl.replace(/\/health$/, "/fleet/status")),
  ]);

  return NextResponse.json({
    hasToken,
    tokenSource: process.env.FREEPI_TOKEN ? "env" : (hasToken ? "cli" : null),
    connectionId: connections[0]?.id || null,
    connectionName: connections[0]?.name || null,
    sessions: sessions.length,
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
