import { NextResponse } from "next/server";
import { listPlans } from "@/lib/db/repos/plansRepo.js";
import { isReferralPlan } from "@/lib/referral/plans.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const plans = await listPlans({ activeOnly: true });
    const publicPlans = plans.filter((plan) => !isReferralPlan(plan));
    return NextResponse.json({ plans: publicPlans }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || "Failed to load packages." },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }
}
