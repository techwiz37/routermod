import { NextResponse } from "next/server";
import { createPlan, listPlans } from "@/lib/db/repos/plansRepo.js";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const plans = await listPlans();
    return NextResponse.json({ plans });
  } catch (error) {
    console.log("Error fetching plans:", error);
    return NextResponse.json({ error: "Failed to fetch packages" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const result = await createPlan(body);
    if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ plan: result.plan }, { status: 201 });
  } catch (error) {
    console.log("Error creating plan:", error);
    return NextResponse.json({ error: "Failed to create package" }, { status: 500 });
  }
}
