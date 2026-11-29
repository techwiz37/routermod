import { NextResponse } from "next/server";
import { loadState } from "@/lib/tunnel/shared/state";
import { TUNNEL_WORKER_URL } from "@/lib/tunnel/cloudflare/config";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Cache-Control": "no-store",
};

export async function GET() {
  const state = loadState();
  return NextResponse.json(
    {
      ok: true,
      tunnelUrl: state?.tunnelUrl || "",
      publicUrl: state?.publicUrl || "",
      shortId: state?.shortId || "",
      worker: TUNNEL_WORKER_URL,
    },
    { headers: CORS }
  );
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}
