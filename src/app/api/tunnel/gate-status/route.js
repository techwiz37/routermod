import { NextResponse } from "next/server";
import { loadState } from "@/lib/tunnel/shared/state";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = loadState();
    return NextResponse.json({
      active: !!(state?.tunnelUrl && state?.shortId),
      tunnelUrl: state?.tunnelUrl || "",
      publicUrl: state?.publicUrl || "",
    });
  } catch {
    return NextResponse.json({ active: true });
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}
