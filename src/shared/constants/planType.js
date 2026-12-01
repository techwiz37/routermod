export const PLAN_TYPES = {
  standard: "standard",
  payg: "payg",
};

export function normalizePlanType(value) {
  return value === PLAN_TYPES.payg ? PLAN_TYPES.payg : PLAN_TYPES.standard;
}

export function isPaygPlan(plan) {
  return plan?.planType === PLAN_TYPES.payg;
}
