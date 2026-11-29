import { NextResponse } from "next/server";
import { getRecentLogs } from "@/lib/usageDb";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  try {
    const logs = await getRecentLogs(200, { includeFullKey: true });
    return NextResponse.json(logs);
  } catch (error) {
    console.error("Error fetching admin logs:", error);
    return NextResponse.json({ error: "Failed to fetch logs" }, { status: 500 });
  }
}
