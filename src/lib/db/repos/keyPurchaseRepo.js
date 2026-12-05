import { randomUUID } from "node:crypto";
import { getAdapter } from "../driver.js";
import { INVOICE_TTL_MS } from "@/shared/constants/tokenPackages.js";
import { generateApiKeyWithMachine } from "@/shared/utils/apiKey";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import { claimSettlement, matchMutations } from "./topupRepo.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const PAYG_KEY_VALIDITY_DAYS = 3;
const NAME_MAX_LENGTH = 60;

function iso(ms) {
  return new Date(ms).toISOString();
}

function parseMs(value) {
  const ms = typeof value === "number" ? value : Date.parse(value || "");
  return Number.isFinite(ms) ? ms : null;
}

export function sanitizeKeyName(value) {
  return String(value || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, NAME_MAX_LENGTH);
}

export function rowToKeyPurchaseInvoice(row, { includeKey = false } = {}) {
  if (!row) return null;
  const paid = row.status === "paid";
  return {
    id: row.id,
    code: `KEY-${String(row.id).replace(/-/g, "").slice(0, 8).toUpperCase()}`,
    amount: Number(row.amount) || 0,
    tokens: Number(row.packageTokens) || 0,
    validityDays: Math.max(1, Number(row.validityDays) || 30),
    planType: row.planType === "payg" ? "payg" : "standard",
    balanceUsd: Number(row.balanceUsd) || 0,
    packageId: row.packageId || "",
    name: row.name || "",
    status: row.status || "pending",
    mutationId: row.mutationId || null,
    createdAt: row.createdAt || null,
    expiresAt: row.expiresAt || null,
    paidAt: row.paidAt || null,
    deliveredAt: row.deliveredAt || null,
    apiKey: includeKey && paid && row.apiKey ? row.apiKey : null,
  };
}

async function expireStaleInvoices(db) {
  db.run(
    `UPDATE keyPurchaseInvoices SET status = 'expired' WHERE status = 'pending' AND expiresAt <= ?`,
    [iso(Date.now())]
  );
}

export async function createKeyPurchaseInvoice({ sessionId, pkg, name }) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  const now = Date.now();

  const existing = db.get(
    `SELECT * FROM keyPurchaseInvoices
      WHERE sessionId = ? AND amount = ? AND status = 'pending' AND expiresAt > ?
      ORDER BY createdAt ASC LIMIT 1`,
    [sessionId, pkg.price, iso(now)]
  );
  if (existing) return { invoice: rowToKeyPurchaseInvoice(existing), reused: true };

  const displayName = sanitizeKeyName(name) || `${pkg.label} Key`;
  const isPayg = pkg.planType === "payg";
  const row = {
    id: randomUUID(),
    sessionId,
    packageId: pkg.id,
    packageTokens: isPayg ? 0 : pkg.tokens,
    validityDays: isPayg ? 0 : Math.max(1, Number(pkg.validityDays) || 30),
    planType: isPayg ? "payg" : "standard",
    balanceUsd: isPayg ? (Number(pkg.balanceUsd) || 0) : 0,
    amount: pkg.price,
    name: displayName,
    status: "pending",
    createdAt: iso(now),
    expiresAt: iso(now + INVOICE_TTL_MS),
  };
  db.run(
    `INSERT INTO keyPurchaseInvoices(id, sessionId, packageId, packageTokens, validityDays, amount, name, status, createdAt, expiresAt, planType, balanceUsd)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.sessionId, row.packageId, row.packageTokens, row.validityDays, row.amount, row.name, row.status, row.createdAt, row.expiresAt, row.planType, row.balanceUsd]
  );
  return { invoice: rowToKeyPurchaseInvoice(row), reused: false };
}

export async function listKeyPurchaseInvoices(sessionId, { includeKeys = true, limit = 12 } = {}) {
  if (!sessionId) return [];
  const db = await getAdapter();
  await expireStaleInvoices(db);
  const rows = db.all(
    `SELECT * FROM keyPurchaseInvoices WHERE sessionId = ? ORDER BY createdAt DESC LIMIT ?`,
    [sessionId, Math.max(1, Math.min(50, Number(limit) || 12))]
  );
  return rows.map((row) => rowToKeyPurchaseInvoice(row, { includeKey: includeKeys }));
}

export async function getPendingKeyPurchaseInvoice(sessionId) {
  if (!sessionId) return null;
  const db = await getAdapter();
  await expireStaleInvoices(db);
  return rowToKeyPurchaseInvoice(db.get(
    `SELECT * FROM keyPurchaseInvoices
      WHERE sessionId = ? AND status = 'pending' AND expiresAt > ?
      ORDER BY createdAt DESC LIMIT 1`,
    [sessionId, iso(Date.now())]
  ));
}

export async function cancelKeyPurchaseInvoice(id, sessionId) {
  if (!id || !sessionId) return false;
  const db = await getAdapter();
  const result = db.run(
    `UPDATE keyPurchaseInvoices SET status = 'cancelled'
      WHERE id = ? AND sessionId = ? AND status = 'pending'`,
    [id, sessionId]
  );
  return (result?.changes ?? 0) > 0;
}

export async function getKeyPurchaseInvoiceById(id, sessionId) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  const row = db.get(
    `SELECT * FROM keyPurchaseInvoices WHERE id = ? AND sessionId = ?`,
    [id, sessionId]
  );
  return rowToKeyPurchaseInvoice(row);
}

function createPurchasedKey(db, invoice, machineId, nowMs) {
  const keyId = randomUUID();
  const { key } = generateApiKeyWithMachine(machineId);
  const createdAt = iso(nowMs);
  const isPayg = invoice.planType === "payg";
  const name = sanitizeKeyName(invoice.name) || "Purchased Key";

  // Pay As You Go credit is denominated in USD, while the purchased key itself
  // remains valid for three days.
  const plan = isPayg ? "payg" : "standard";
  const balance = isPayg ? Math.max(0, Number(invoice.balanceUsd) || 0) : 0;
  const tokenLimit = isPayg ? 0 : invoice.packageTokens;
  const expiresAt = iso(nowMs + (isPayg
    ? PAYG_KEY_VALIDITY_DAYS
    : Math.max(1, Number(invoice.validityDays) || 30)) * DAY_MS);

  db.run(
    `INSERT INTO apiKeys(
       id, key, name, machineId, isActive, createdAt,
       accessRestricted, accessAllow,
       tokenLimit, tokenLimitWindow, tokenResetEnabled, tokenCycleStart, expiresAt, plan, balance,
       minuteLimit, hourLimit, dailyLimit
     ) VALUES(?, ?, ?, ?, 1, ?, 0, NULL, ?, '30d', 0, ?, ?, ?, ?, 0, 0, 1000)`,
    [keyId, key, name, machineId, createdAt, tokenLimit, createdAt, expiresAt, plan, balance]
  );
  return { keyId, key, name, expiresAt, plan, balance };
}

export async function settleKeyPurchaseInvoices(mutations, { nowMs = Date.now() } = {}) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  const pendingRows = db.all(
    `SELECT * FROM keyPurchaseInvoices WHERE status = 'pending' AND expiresAt > ? ORDER BY createdAt ASC`,
    [iso(nowMs)]
  );
  if (!pendingRows.length) return [];
  const machineId = await getConsistentMachineId();
  const matches = matchMutations(mutations, pendingRows.map((row) => rowToKeyPurchaseInvoice(row)));
  const settled = [];

  for (const match of matches) {
    let outcome = null;
    try {
      outcome = db.transaction(() => {
        const current = db.get(`SELECT * FROM keyPurchaseInvoices WHERE id = ?`, [match.invoice.id]);
        if (!current || current.status !== "pending") return null;
        if (parseMs(current.expiresAt) <= nowMs) {
          db.run(`UPDATE keyPurchaseInvoices SET status = 'expired' WHERE id = ?`, [current.id]);
          return null;
        }
        const alreadySettled = db.get(
          `SELECT mutationId FROM paymentSettlements WHERE mutationId = ?`,
          [String(match.mutation.id_trx)],
        );
        if (alreadySettled) return null;
        const claim = db.run(
          `UPDATE keyPurchaseInvoices
              SET status = 'paid', mutationId = ?, paidAt = ?, deliveredAt = ?
            WHERE id = ? AND status = 'pending' AND mutationId IS NULL`,
          [String(match.mutation.id_trx), iso(nowMs), iso(nowMs), current.id]
        );
        if (!claim.changes) return null;
        claimSettlement(db, {
          mutationId: match.mutation.id_trx,
          kind: "key",
          invoiceId: current.id,
          amount: current.amount,
          nowMs,
        });
        const created = createPurchasedKey(db, current, machineId, nowMs);
        db.run(
          `UPDATE keyPurchaseInvoices SET keyId = ?, apiKey = ?, name = ? WHERE id = ?`,
          [created.keyId, created.key, created.name, current.id]
        );
        const claimRow = db.get(
          `SELECT * FROM referralClaims WHERE invoiceId = ? AND status = 'pending'`,
          [current.id],
        );
        if (claimRow) {
          const buyerTokens = Number(current.packageTokens) || 0;
          const ownerTokens = Math.floor((buyerTokens * (Number(claimRow.rewardPercent) || 0)) / 100);
          db.run(
            `UPDATE referralClaims
                SET status = 'completed', buyerKeyId = ?, buyerKey = ?,
                    buyerTokens = ?, ownerTokens = ?, completedAt = ?
              WHERE id = ? AND status = 'pending'`,
            [created.keyId, created.key, buyerTokens, ownerTokens, iso(nowMs), claimRow.id],
          );
          if (ownerTokens > 0 && claimRow.ownerKeyId) {
            const ownerRow = db.get(`SELECT key FROM apiKeys WHERE id = ?`, [claimRow.ownerKeyId]);
            if (ownerRow?.key) {
              const ownerKeyRow = db.get(
                `SELECT topupTokens, topupExpiresAt FROM apiKeys WHERE key = ?`,
                [ownerRow.key],
              );
              const currentExpiry = parseMs(ownerKeyRow?.topupExpiresAt) ?? 0;
              const stillActive = currentExpiry > nowMs;
              const baseTokens = stillActive ? Math.max(0, Number(ownerKeyRow?.topupTokens) || 0) : 0;
              const nextExpiry = iso(Math.max(currentExpiry, nowMs) + 30 * DAY_MS);
              db.run(
                `UPDATE apiKeys SET topupTokens = ?, topupExpiresAt = ? WHERE key = ?`,
                [baseTokens + ownerTokens, nextExpiry, ownerRow.key],
              );
            }
          }
        }

        return {
          invoiceId: current.id,
          mutationId: String(match.mutation.id_trx),
          sessionId: current.sessionId,
          apiKey: created.key,
          keyId: created.keyId,
          name: created.name,
          tokens: Number(current.packageTokens) || 0,
          keyExpiresAt: created.expiresAt,
          planType: created.plan === "payg" ? "payg" : "standard",
          balanceUsd: created.balance || 0,
        };
      });
    } catch {
      outcome = null;
    }
    if (outcome) settled.push(outcome);
  }

  return settled;
}
