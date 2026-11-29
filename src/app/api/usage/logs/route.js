import { NextResponse } from "next/server";
import { getRecentLogs } from "@/lib/usageDb";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request) {
  try {
    const requested = Number(new URL(request.url).searchParams.get("limit"));
    const limit = Number.isFinite(requested) ? Math.min(200, Math.max(1, Math.trunc(requested))) : 200;
    const logs = await getRecentLogs(limit);
    return NextResponse.json(logs);
  } catch (error) {
    console.error("Error fetching logs:", error);
    return NextResponse.json({ error: "Failed to fetch logs" }, { status: 500 });
  }
}
