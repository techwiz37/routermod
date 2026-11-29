import { randomUUID } from "node:crypto";
import { getAdapter } from "../driver.js";

const CODE_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 8;
const MAX_REWARD_PERCENT = 100;

function isoNow() {
  return new Date().toISOString();
}

function toBool(value, fallback = true) {
  if (value === undefined) return fallback;
  return value === true || value === 1 || value === "1" || value === "true";
}

export function generateReferralCode() {
  const bytes = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return out;
}

export function rowToReferral(row) {
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    ownerKeyId: row.ownerKeyId,
    ownerKey: row.ownerKey,
    ownerName: row.ownerName || "",
    planId: row.planId,
    rewardPercent: Number(row.rewardPercent) || 0,
    isActive: row.isActive === 1 || row.isActive === true,
    note: row.note || "",
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  };
}

export function rowToClaim(row) {
  if (!row) return null;
  return {
    id: row.id,
    referralId: row.referralId,
    referralCode: row.referralCode,
    githubId: row.githubId,
    githubLogin: row.githubLogin || "",
    githubName: row.githubName || "",
    githubAvatar: row.githubAvatar || "",
    invoiceId: row.invoiceId || null,
    buyerKeyId: row.buyerKeyId || null,
    buyerKey: row.buyerKey || null,
    buyerTokens: Number(row.buyerTokens) || 0,
    ownerKeyId: row.ownerKeyId || null,
    ownerTokens: Number(row.ownerTokens) || 0,
    rewardPercent: Number(row.rewardPercent) || 0,
    status: row.status || "pending",
    createdAt: row.createdAt || null,
    completedAt: row.completedAt || null,
  };
}

function normalizeRewardPercent(value, fallback = 50) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(MAX_REWARD_PERCENT, n));
}

export async function listReferralsByOwner(ownerKeyId) {
  const db = await getAdapter();
  const rows = db.all(
    `SELECT * FROM referrals WHERE ownerKeyId = ? ORDER BY createdAt DESC`,
    [ownerKeyId],
  );
  return rows.map(rowToReferral);
}

export async function listAllReferrals() {
  const db = await getAdapter();
  return db.all(`SELECT * FROM referrals ORDER BY createdAt DESC`).map(rowToReferral);
}

export async function getReferralByCode(code) {
  if (!code) return null;
  const db = await getAdapter();
  return rowToReferral(
    db.get(`SELECT * FROM referrals WHERE code = ?`, [String(code).trim().toLowerCase()]),
  );
}

export async function getReferralById(id) {
  if (!id) return null;
  const db = await getAdapter();
  return rowToReferral(db.get(`SELECT * FROM referrals WHERE id = ?`, [id]));
}

export async function createReferral({ ownerKeyId, ownerKey, ownerName, planId, rewardPercent, note }) {
  const db = await getAdapter();
  const now = isoNow();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateReferralCode();
    const existing = db.get(`SELECT id FROM referrals WHERE code = ?`, [code]);
    if (existing) continue;
    const referral = {
      id: randomUUID(),
      code,
      ownerKeyId,
      ownerKey,
      ownerName: ownerName || "",
      planId,
      rewardPercent: normalizeRewardPercent(rewardPercent),
      isActive: true,
      note: note || "",
      createdAt: now,
      updatedAt: now,
    };
    db.run(
      `INSERT INTO referrals(id, code, ownerKeyId, ownerKey, ownerName, planId, rewardPercent, isActive, note, createdAt, updatedAt)
       VALUES(?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [
        referral.id, referral.code, referral.ownerKeyId, referral.ownerKey,
        referral.ownerName, referral.planId, referral.rewardPercent,
        referral.note, referral.createdAt, referral.updatedAt,
      ],
    );
    return referral;
  }
  throw new Error("Could not allocate a referral code");
}

export async function updateReferral(id, patch = {}) {
  const db = await getAdapter();
  const current = await getReferralById(id);
  if (!current) return null;
  const next = {
    planId: patch.planId !== undefined ? patch.planId : current.planId,
    rewardPercent: patch.rewardPercent !== undefined
      ? normalizeRewardPercent(patch.rewardPercent, current.rewardPercent)
      : current.rewardPercent,
    isActive: patch.isActive !== undefined ? toBool(patch.isActive, current.isActive) : current.isActive,
    note: patch.note !== undefined ? String(patch.note || "") : current.note,
    updatedAt: isoNow(),
  };
  db.run(
    `UPDATE referrals SET planId = ?, rewardPercent = ?, isActive = ?, note = ?, updatedAt = ? WHERE id = ?`,
    [next.planId, next.rewardPercent, next.isActive ? 1 : 0, next.note, next.updatedAt, id],
  );
  return getReferralById(id);
}

export async function deleteReferral(id) {
  const db = await getAdapter();
  const current = await getReferralById(id);
  if (!current) return null;
  db.run(`DELETE FROM referrals WHERE id = ?`, [id]);
  return current;
}

export async function listClaimsByReferral(referralId) {
  const db = await getAdapter();
  return db.all(
    `SELECT * FROM referralClaims WHERE referralId = ? ORDER BY createdAt DESC`,
    [referralId],
  ).map(rowToClaim);
}

export async function listClaimsByOwner(ownerKeyId) {
  const db = await getAdapter();
  return db.all(
    `SELECT * FROM referralClaims WHERE ownerKeyId = ? ORDER BY createdAt DESC`,
    [ownerKeyId],
  ).map(rowToClaim);
}

export async function getClaimByGithubId(githubId) {
  if (!githubId) return null;
  const db = await getAdapter();
  return rowToClaim(
    db.get(`SELECT * FROM referralClaims WHERE githubId = ?`, [String(githubId)]),
  );
}

export async function getClaimByInvoice(invoiceId) {
  if (!invoiceId) return null;
  const db = await getAdapter();
  return rowToClaim(
    db.get(`SELECT * FROM referralClaims WHERE invoiceId = ?`, [invoiceId]),
  );
}

export async function reserveReferralClaim({ referral, github, invoiceId }) {
  const db = await getAdapter();
  const now = isoNow();
  const existing = db.get(`SELECT * FROM referralClaims WHERE githubId = ?`, [String(github.id)]);
  if (existing) {
    return {
      error: "This GitHub account has already used a referral.",
      code: "github_already_used",
      claim: rowToClaim(existing),
    };
  }
  const claim = {
    id: randomUUID(),
    referralId: referral.id,
    referralCode: referral.code,
    githubId: String(github.id),
    githubLogin: github.login || "",
    githubName: github.name || "",
    githubAvatar: github.avatar || "",
    invoiceId: invoiceId || null,
    ownerKeyId: referral.ownerKeyId,
    rewardPercent: referral.rewardPercent,
    status: "pending",
    createdAt: now,
  };
  try {
    db.run(
      `INSERT INTO referralClaims(
         id, referralId, referralCode, githubId, githubLogin, githubName, githubAvatar,
         invoiceId, ownerKeyId, rewardPercent, status, createdAt
       ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [
        claim.id, claim.referralId, claim.referralCode, claim.githubId,
        claim.githubLogin, claim.githubName, claim.githubAvatar,
        claim.invoiceId, claim.ownerKeyId, claim.rewardPercent, claim.createdAt,
      ],
    );
  } catch {
    return {
      error: "This GitHub account has already used a referral.",
      code: "github_already_used",
      claim: null,
    };
  }
  return { claim: rowToClaim(db.get(`SELECT * FROM referralClaims WHERE id = ?`, [claim.id])) };
}

export async function completeReferralClaim({ claimId, invoiceId, buyerKeyId, buyerKey, buyerTokens, ownerTokens }) {
  const db = await getAdapter();
  const now = isoNow();
  const current = db.get(`SELECT * FROM referralClaims WHERE id = ?`, [claimId]);
  if (!current) return null;
  if (current.status === "completed") return rowToClaim(current);
  db.run(
    `UPDATE referralClaims
        SET status = 'completed', invoiceId = ?, buyerKeyId = ?, buyerKey = ?,
            buyerTokens = ?, ownerTokens = ?, completedAt = ?
      WHERE id = ? AND status <> 'completed'`,
    [
      invoiceId || current.invoiceId, buyerKeyId || null, buyerKey || null,
      Number(buyerTokens) || 0, Number(ownerTokens) || 0, now, claimId,
    ],
  );
  return rowToClaim(db.get(`SELECT * FROM referralClaims WHERE id = ?`, [claimId]));
}

export async function cancelReferralClaim(claimId) {
  const db = await getAdapter();
  db.run(`DELETE FROM referralClaims WHERE id = ? AND status = 'pending'`, [claimId]);
}

export async function getReferralStats(referralId) {
  const db = await getAdapter();
  const row = db.get(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
       SUM(CASE WHEN status = 'completed' THEN ownerTokens ELSE 0 END) AS ownerTokens
    FROM referralClaims WHERE referralId = ?`,
    [referralId],
  );
  return {
    total: Number(row?.total) || 0,
    completed: Number(row?.completed) || 0,
    ownerTokens: Number(row?.ownerTokens) || 0,
  };
}
