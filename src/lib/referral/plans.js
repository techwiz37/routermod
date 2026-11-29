import { listPlans } from "@/lib/db/repos/plansRepo.js";

const REFERRAL_NAME_RE = /(^|[^a-z])(reff|referral|referal|ref)([^a-z]|$)/i;

export function isReferralPlanName(plan) {
  if (!plan) return false;
  const label = String(plan.label || "");
  const id = String(plan.id || "");
  return REFERRAL_NAME_RE.test(label) || REFERRAL_NAME_RE.test(id);
}

export function isReferralPlan(plan) {
  if (!plan) return false;
  return plan.isReferral === true || isReferralPlanName(plan);
}

export async function listReferralPlans() {
  const plans = await listPlans({ activeOnly: true });
  return plans.filter(isReferralPlan);
}

export async function isReferralProgrammeOpen() {
  const plans = await listReferralPlans();
  return plans.length > 0;
}
