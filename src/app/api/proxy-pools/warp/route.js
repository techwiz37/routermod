import { NextResponse } from "next/server";
import { findWarpCli, warpStatus, warpProxyReachable, warpHop, WARP_PROXY_PORT } from "@/lib/network/warpRotator";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  const bin = findWarpCli();
  const status = await warpStatus();
  // A userspace WARP tunnel (wireproxy/warp-plus) exposes the same port without
  // warp-cli, so a reachable proxy counts as connected for UI/health purposes.
  const userspace = !bin && await warpProxyReachable();
  const connected = status.connected || userspace;
  return NextResponse.json({
    ...status,
    available: !!bin || userspace,
    connected,
    userspace,
    binary: bin || "",
    proxyUrl: connected ? `http://127.0.0.1:${WARP_PROXY_PORT}` : "",
  }, { headers });
}

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch {  }
  const action = body?.action || "hop";
  if (action !== "hop") {
    return NextResponse.json({ error: "Unknown action" }, { status: 400, headers });
  }
  const result = await warpHop();
  return NextResponse.json(result, { status: result.ok ? 200 : 502, headers });
}
