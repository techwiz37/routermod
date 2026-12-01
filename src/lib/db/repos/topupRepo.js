import { randomUUID } from "node:crypto";
import { getAdapter } from "../driver.js";
import { INVOICE_TTL_MS } from "@/shared/constants/tokenPackages.js";
import { keyExpiryAt } from "@/shared/constants/keyQuota.js";
const PAID_STATUSES = new Set(["settlement", "capture"]);
const DAY_MS = 24 * 60 * 60 * 1000;

function iso(ms) {
  return new Date(ms).toISOString();
}

function parseMs(value) {
  const ms = typeof value === "number" ? value : Date.parse(value || "");
  return Number.isFinite(ms) ? ms : null;
}

export function rowToInvoice(row) {
  if (!row) return null;
  return {
    id: row.id,
    code: `INV-${String(row.id).replace(/-/g, "").slice(0, 8).toUpperCase()}`,
    amount: Number(row.amount) || 0,
    tokens: Number(row.packageTokens) || 0,
    validityDays: Math.max(1, Number(row.validityDays) || 30),
    planType: row.planType === "payg" ? "payg" : "standard",
    balanceUsd: Number(row.balanceUsd) || 0,
    packageId: row.packageId || "",
    status: row.status || "pending",
    mutationId: row.mutationId || null,
    createdAt: row.createdAt || null,
    expiresAt: row.expiresAt || null,
    paidAt: row.paidAt || null,
  };
}

export async function expireStaleInvoices(db) {
  const adapter = db || (await getAdapter());
  adapter.run(
    `UPDATE topupInvoices SET status = 'expired' WHERE status = 'pending' AND expiresAt <= ?`,
    [iso(Date.now())]
  );
}

export async function createTopupInvoice({ apiKey, keyId, pkg }) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  const now = Date.now();

  const existing = db.get(
    `SELECT * FROM topupInvoices
      WHERE apiKey = ? AND amount = ? AND status = 'pending' AND expiresAt > ?
      ORDER BY createdAt ASC LIMIT 1`,
    [apiKey, pkg.price, iso(now)]
  );
  if (existing) return { invoice: rowToInvoice(existing), reused: true };

  const isPayg = pkg.planType === "payg";
  const row = {
    id: randomUUID(),
    apiKey,
    keyId: keyId || null,
    packageId: pkg.id,
    packageTokens: isPayg ? 0 : pkg.tokens,
    validityDays: isPayg ? 0 : Math.max(1, Number(pkg.validityDays) || 30),
    planType: isPayg ? "payg" : "standard",
    balanceUsd: isPayg ? (Number(pkg.balanceUsd) || 0) : 0,
    amount: pkg.price,
    status: "pending",
    createdAt: iso(now),
    expiresAt: iso(now + INVOICE_TTL_MS),
  };
  db.run(
    `INSERT INTO topupInvoices(id, apiKey, keyId, packageId, packageTokens, validityDays, amount, status, createdAt, expiresAt, planType, balanceUsd)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.apiKey, row.keyId, row.packageId, row.packageTokens, row.validityDays, row.amount, row.status, row.createdAt, row.expiresAt, row.planType, row.balanceUsd]
  );
  return { invoice: rowToInvoice(row), reused: false };
}

export async function listInvoicesForKey(apiKey, limit = 12) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  const rows = db.all(
    `SELECT * FROM topupInvoices WHERE apiKey = ? ORDER BY createdAt DESC LIMIT ?`,
    [apiKey, Math.max(1, Math.min(50, Number(limit) || 12))]
  );
  return rows.map(rowToInvoice);
}

export async function getPendingInvoiceForKey(apiKey) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  return rowToInvoice(db.get(
    `SELECT * FROM topupInvoices
      WHERE apiKey = ? AND status = 'pending' AND expiresAt > ?
      ORDER BY createdAt DESC LIMIT 1`,
    [apiKey, iso(Date.now())]
  ));
}

export async function cancelTopupInvoice(id, apiKey) {
  const db = await getAdapter();
  const result = db.run(
    `UPDATE topupInvoices SET status = 'cancelled'
      WHERE id = ? AND apiKey = ? AND status = 'pending'`,
    [id, apiKey]
  );
  return (result?.changes ?? 0) > 0;
}

export async function getInvoiceById(id) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  return rowToInvoice(db.get(`SELECT * FROM topupInvoices WHERE id = ?`, [id]));
}

export function matchMutations(mutations, invoices) {
  const pending = (invoices || [])
    .filter((invoice) => invoice && invoice.status === "pending")
    .map((invoice) => ({
      invoice,
      createdAtMs: parseMs(invoice.createdAt),
      expiresAtMs: parseMs(invoice.expiresAt),
    }))
    .filter((entry) => entry.createdAtMs != null && entry.expiresAtMs != null)
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  const used = new Set();
  const matches = [];
  const ordered = [...(mutations || [])].sort((a, b) => (parseMs(a?.timestamp) ?? 0) - (parseMs(b?.timestamp) ?? 0));

  for (const mutation of ordered) {
    const status = String(mutation?.status_key || mutation?.status || "").toLowerCase();
    if (!PAID_STATUSES.has(status)) continue;
    const amount = Math.round(Number(mutation?.jumlah));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const at = parseMs(mutation?.timestamp);
    if (at == null) continue;

    const entry = pending.find((candidate) => (
      !used.has(candidate.invoice.id)
      && Number(candidate.invoice.amount) === amount
      && candidate.createdAtMs <= at
      && candidate.expiresAtMs > at
    ));
    if (!entry) continue;
    used.add(entry.invoice.id);
    matches.push({ invoice: entry.invoice, mutation });
  }
  return matches;
}

// Credit a Pay As You Go topup: convert the key to the PAYG plan and add USD
// balance instead of tokens. Clears the token quota/expiry so only the balance
// governs usage from then on.
function creditPaygBalance(db, apiKey, balanceUsd) {
  const keyRow = db.get(`SELECT id FROM apiKeys WHERE key = ?`, [apiKey]);
  if (!keyRow) return null;
  const amount = Math.max(0, Number(balanceUsd) || 0);
  db.run(
    `UPDATE apiKeys SET plan = 'payg', balance = balance + ?, expiresAt = NULL, tokenLimit = 0, topupTokens = 0, topupExpiresAt = NULL WHERE key = ?`,
    [amount, apiKey]
  );
  const updated = db.get(`SELECT balance FROM apiKeys WHERE key = ?`, [apiKey]);
  return { plan: "payg", balanceUsd: Number(updated?.balance) || amount, keyExtendedTo: null };
}

function creditTopup(db, apiKey, tokens, validityDays, nowMs) {
  const validityMs = Math.max(1, Number(validityDays) || 30) * DAY_MS;
  const keyRow = db.get(
    `SELECT topupTokens, topupExpiresAt, expiresAt, tokenResetEnabled, tokenLimit,
            spendLimit, tokenCycleStart, createdAt, tokenLimitWindow
       FROM apiKeys WHERE key = ?`,
    [apiKey]
  );
  if (!keyRow) return null;
  const currentExpiry = parseMs(keyRow.topupExpiresAt) ?? 0;
  const stillActive = currentExpiry > nowMs;
  const baseTokens = stillActive ? Math.max(0, Number(keyRow.topupTokens) || 0) : 0;
  const unlimited = Number(tokens) === 0;
  const nextTokens = baseTokens + Math.max(0, Number(tokens) || 0);
  const nextExpiry = iso(Math.max(currentExpiry, nowMs) + validityMs);
  const limitSql = unlimited ? ", tokenLimit = 0" : "";

  const keyExpiryMs = parseMs(keyExpiryAt(keyRow));
  const extendKey = keyExpiryMs != null && keyExpiryMs > nowMs;
  const keyExtendedTo = extendKey ? iso(keyExpiryMs + validityMs) : null;

  if (keyExtendedTo) {
    db.run(
      `UPDATE apiKeys SET topupTokens = ?, topupExpiresAt = ?${limitSql}, expiresAt = ? WHERE key = ?`,
      [nextTokens, nextExpiry, keyExtendedTo, apiKey]
    );
  } else {
    db.run(
      `UPDATE apiKeys SET topupTokens = ?, topupExpiresAt = ?${limitSql} WHERE key = ?`,
      [nextTokens, nextExpiry, apiKey]
    );
  }
  return { tokens: nextTokens, expiresAt: nextExpiry, keyExtendedTo };
}

export function claimSettlement(db, { mutationId, kind, invoiceId, amount, nowMs }) {
  const claim = db.run(
    `INSERT INTO paymentSettlements(mutationId, kind, invoiceId, amount, settledAt)
     VALUES(?, ?, ?, ?, ?)`,
    [String(mutationId), kind, invoiceId, Number(amount) || 0, iso(nowMs)]
  );
  return !!claim.changes;
}

export async function settleTopupInvoices(mutations, { nowMs = Date.now() } = {}) {
  const db = await getAdapter();
  await expireStaleInvoices(db);
  const pendingRows = db.all(
    `SELECT * FROM topupInvoices WHERE status = 'pending' AND expiresAt > ? ORDER BY createdAt ASC`,
    [iso(nowMs)]
  );
  const matches = matchMutations(mutations, pendingRows.map(rowToInvoice));
  const settled = [];

  for (const match of matches) {
    let outcome = null;
    try {
      outcome = db.transaction(() => {
        const current = db.get(`SELECT * FROM topupInvoices WHERE id = ?`, [match.invoice.id]);
        if (!current || current.status !== "pending") return null;
        if (parseMs(current.expiresAt) <= nowMs) {
          db.run(`UPDATE topupInvoices SET status = 'expired' WHERE id = ?`, [current.id]);
          return null;
        }
        const claim = db.run(
          `UPDATE topupInvoices
              SET status = 'paid', mutationId = ?, paidAt = ?, creditedAt = ?
            WHERE id = ? AND status = 'pending' AND mutationId IS NULL`,
          [String(match.mutation.id_trx), iso(nowMs), iso(nowMs), current.id]
        );
        if (!claim.changes) return null;
        claimSettlement(db, {
          mutationId: match.mutation.id_trx,
          kind: "topup",
          invoiceId: current.id,
          amount: current.amount,
          nowMs,
        });
        const isPaygInvoice = current.planType === "payg";
        const credit = isPaygInvoice
          ? creditPaygBalance(db, current.apiKey, current.balanceUsd)
          : creditTopup(db, current.apiKey, current.packageTokens, current.validityDays, nowMs);
        return {
          invoiceId: current.id,
          mutationId: String(match.mutation.id_trx),
          apiKey: current.apiKey,
          tokens: isPaygInvoice ? 0 : (Number(current.packageTokens) || 0),
          planType: isPaygInvoice ? "payg" : "standard",
          paygBalance: isPaygInvoice ? (credit?.balanceUsd || 0) : null,
          topupExpiresAt: isPaygInvoice ? null : (credit?.expiresAt || null),
          keyExtendedTo: isPaygInvoice ? null : (credit?.keyExtendedTo || null),
        };
      });
    } catch {
      outcome = null;
    }
    if (outcome) settled.push(outcome);
  }

  return settled;
}
