import { NextResponse } from "next/server";
import { getApiKeyByKey, validateApiKey } from "@/lib/localDb";
import { KEY_SESSION_COOKIE } from "@/lib/auth/keySession.js";
import { getPlan } from "@/lib/db/repos/plansRepo.js";
import { listReferralPlans } from "@/lib/referral/plans.js";
import { getSettings } from "@/lib/db/repos/settingsRepo.js";
import { isLockedKeyName } from "@/lib/referral/owner.js";
import {
  createReferral,
  getReferralStats,
  listClaimsByOwner,
  listReferralsByOwner,
  updateReferral,
} from "@/lib/db/repos/referralRepo.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });
}

async function activeKey(key) {
  if (!key || !(await validateApiKey(key))) return null;
  const record = await getApiKeyByKey(key);
  if (!record?.isActive) return null;
  const expiry = record.effectiveExpiresAt || record.expiresAt;
  if (expiry && Date.parse(expiry) <= Date.now()) return null;
  return record;
}

function clampReward(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 50;
  return Math.min(100, Math.max(0, Math.round(number)));
}

export async function GET(request) {
  try {
    const key = request.cookies.get(KEY_SESSION_COOKIE)?.value;
    const record = await activeKey(key);
    if (!record) return json({ error: "The key session is invalid. Enter your API key again." }, 401);

    if (isLockedKeyName(record.name)) {
      return json({ open: false, locked: true, rewardPercent: 0, referral: null, claims: [], plans: [], owner: { keyId: record.id, name: record.name || "" } });
    }

    const plans = await listReferralPlans();
    const settings = await getSettings();
    const rewardPercent = clampReward(settings.referralDefaultRewardPercent);

    const programmeOpen = plans.length > 0;

    let referrals = await listReferralsByOwner(record.id);
    let primary = referrals.find((entry) => entry.isActive) || null;

    if (programmeOpen) {
      const plan = plans[0];
      if (!primary) {
        primary = await createReferral({
          ownerKeyId: record.id,
          ownerKey: record.key,
          ownerName: record.name || "",
          planId: plan.id,
          rewardPercent,
          note: "",
        });
        referrals = [primary, ...referrals];
      } else if (primary.planId !== plan.id || clampReward(primary.rewardPercent) !== rewardPercent) {
        primary = await updateReferral(primary.id, {
          planId: primary.planId !== plan.id ? plan.id : undefined,
          rewardPercent: clampReward(primary.rewardPercent) !== rewardPercent ? rewardPercent : undefined,
        });
        referrals = referrals.map((entry) => (entry.id === primary.id ? primary : entry));
      }

      for (const extra of referrals) {
        if (extra.id !== primary.id && extra.isActive) {
          await updateReferral(extra.id, { isActive: false });
        }
      }
      referrals = referrals.map((entry) => (entry.id === primary.id ? entry : { ...entry, isActive: false }));
    }

    const claims = await listClaimsByOwner(record.id);
    const primaryPlan = primary ? await getPlan(primary.planId) : null;

    if (!programmeOpen) {
      return json({ open: false, rewardPercent, referral: null, claims, plans: [], owner: { keyId: record.id, name: record.name || "" } });
    }

    return json({
      open: true,
      rewardPercent,
      referral: primary
        ? {
          ...primary,
          rewardPercent,
          planLabel: primaryPlan?.label || "",
          planTokens: primaryPlan?.tokens || 0,
          planPrice: primaryPlan?.price || 0,
          stats: await getReferralStats(primary.id),
        }
        : null,
      claims,
      plans: plans.map((plan) => ({
        id: plan.id,
        label: plan.label,
        tokens: plan.tokens,
        price: plan.price,
        validityDays: plan.validityDays,
      })),
      owner: { keyId: record.id, name: record.name || "" },
    });
  } catch (error) {
    return json({ error: error.message || "Failed to load referrals." }, 500);
  }
}
