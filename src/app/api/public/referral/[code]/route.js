import { NextResponse } from "next/server";
import { getReferralByCode, getClaimByGithubId } from "@/lib/db/repos/referralRepo.js";
import { getPlan } from "@/lib/db/repos/plansRepo.js";
import { getReferralGithubConfig, isGithubConfigured } from "@/lib/referral/github.js";
import { isReferralPlan } from "@/lib/referral/plans.js";
import { resolveReferralOwner } from "@/lib/referral/owner.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });
}

export async function GET(request, { params }) {
  try {
    const { code } = await params;
    const referral = await getReferralByCode(code);
    if (!referral) return json({ error: "Referral not found." }, 404);
    if (!referral.isActive) return json({ error: "This referral is no longer active." }, 410);

    const plan = await getPlan(referral.planId);
    if (!plan || plan.isActive !== true) {
      return json({ error: "The referral plan is no longer available." }, 410);
    }
    if (!isReferralPlan(plan)) {
      return json({ error: "The referral programme is currently closed." }, 503);
    }

    const ownerState = await resolveReferralOwner(referral);
    if (ownerState.locked) {
      return json({ error: "This referral is not available." }, 403);
    }

    const config = await getReferralGithubConfig();

    return json({
      referral: {
        code: referral.code,
        ownerName: referral.ownerName || "",
        rewardPercent: referral.rewardPercent,
        note: referral.note || "",
      },
      plan: {
        id: plan.id,
        label: plan.label,
        tokens: plan.tokens,
        price: plan.price,
        validityDays: plan.validityDays,
      },
      github: {
        configured: isGithubConfigured(config),
        followTarget: config.followTarget,
      },
    });
  } catch (error) {
    return json({ error: error.message || "Failed to load the referral." }, 500);
  }
}
