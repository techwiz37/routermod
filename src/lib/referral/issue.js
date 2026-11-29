import { randomUUID } from "node:crypto";
import { getAdapter } from "@/lib/db/driver.js";
import { generateApiKeyWithMachine } from "@/shared/utils/apiKey";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import { getPlan } from "@/lib/db/repos/plansRepo.js";
import { isReferralPlan } from "./plans.js";
import { isLockedKeyName } from "./owner.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NAME_MAX_LENGTH = 60;

function iso(ms) {
  return new Date(ms).toISOString();
}

function parseMs(value) {
  const ms = typeof value === "number" ? value : Date.parse(value || "");
  return Number.isFinite(ms) ? ms : null;
}

function keyNameFor(github) {
  const login = String(github?.login || "").trim();
  const name = login ? `Referral ${login}` : "Referral Key";
  return name.slice(0, NAME_MAX_LENGTH);
}

export async function issueReferralKey({ referral, github, followVerified }) {
  if (followVerified !== true || !github?.id) return { error: "follow_required" };
  const plan = await getPlan(referral?.planId);
  if (!plan || plan.isActive !== true || !isReferralPlan(plan)) {
    return { error: "referral_closed" };
  }

  const db = await getAdapter();
  const owner = db.get(`SELECT id, key, name, isActive FROM apiKeys WHERE id = ?`, [referral.ownerKeyId]);
  if (owner && isLockedKeyName(owner.name)) return { error: "referral_locked" };

  const tokens = Math.max(0, Number(plan.tokens) || 0);
  const rewardPercent = Math.min(100, Math.max(0, Number(referral.rewardPercent) || 0));
  const ownerTokens = Math.floor((tokens * rewardPercent) / 100);
  const validityDays = Math.max(1, Number(plan.validityDays) || 30);
  const machineId = await getConsistentMachineId();
  const { key } = generateApiKeyWithMachine(machineId);

  const nowMs = Date.now();
  const createdAt = iso(nowMs);
  const expiresAt = iso(nowMs + validityDays * DAY_MS);
  const keyId = randomUUID();
  const claimId = randomUUID();

  try {
    const delivery = db.transaction(() => {
      db.run(
        `INSERT INTO referralClaims(
           id, referralId, referralCode, githubId, githubLogin, githubName, githubAvatar,
           invoiceId, ownerKeyId, rewardPercent, status, createdAt
         ) VALUES(?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'pending', ?)`,
        [
          claimId, referral.id, referral.code, String(github.id), github.login || "",
          github.name || "", github.avatar || "", referral.ownerKeyId, rewardPercent, createdAt,
        ],
      );

      db.run(
        `INSERT INTO apiKeys(
           id, key, name, machineId, isActive, createdAt,
           accessRestricted, accessAllow,
           tokenLimit, tokenLimitWindow, tokenResetEnabled, tokenCycleStart, expiresAt
         ) VALUES(?, ?, ?, ?, 1, ?, 0, NULL, ?, '30d', 0, ?, ?)`,
        [keyId, key, keyNameFor(github), machineId, createdAt, tokens, createdAt, expiresAt],
      );

      db.run(
        `UPDATE referralClaims
            SET status = 'completed', buyerKeyId = ?, buyerKey = ?, buyerTokens = ?,
                ownerTokens = ?, completedAt = ?
          WHERE id = ? AND status = 'pending'`,
        [keyId, key, tokens, ownerTokens, iso(nowMs), claimId],
      );

      if (ownerTokens > 0) {
        const ownerRow = db.get(`SELECT topupTokens, topupExpiresAt FROM apiKeys WHERE id = ?`, [referral.ownerKeyId]);
        if (ownerRow) {
          const currentExpiry = parseMs(ownerRow.topupExpiresAt) ?? 0;
          const stillActive = currentExpiry > nowMs;
          const baseTokens = stillActive ? Math.max(0, Number(ownerRow.topupTokens) || 0) : 0;
          const nextExpiry = iso(Math.max(currentExpiry, nowMs) + 30 * DAY_MS);
          db.run(
            `UPDATE apiKeys SET topupTokens = ?, topupExpiresAt = ? WHERE id = ?`,
            [baseTokens + ownerTokens, nextExpiry, referral.ownerKeyId],
          );
        }
      }

      return {
        claimId,
        keyId,
        key,
        tokens,
        ownerTokens,
        expiresAt,
        planLabel: plan.label || "",
        validityDays,
      };
    });

    return { delivery };
  } catch {
    const existing = db.get(`SELECT id FROM referralClaims WHERE githubId = ?`, [String(github.id)]);
    if (existing) return { error: "github_already_used" };
    return { error: "referral_failed" };
  }
}
