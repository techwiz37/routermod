import { getApiKeyByKey } from "@/lib/localDb";

const LOCKED_KEY_NAMES = new Set(["publik"]);

export function isLockedKeyName(name) {
  return LOCKED_KEY_NAMES.has(String(name || "").trim().toLowerCase());
}

export function isReferralOwnerLocked(ownerKeyRecord) {
  return isLockedKeyName(ownerKeyRecord?.name);
}

export async function resolveReferralOwner(referral) {
  const record = await getApiKeyByKey(referral?.ownerKey);
  return {
    record,
    locked: !record || isReferralOwnerLocked(record),
  };
}
