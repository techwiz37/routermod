import { randomUUID } from "node:crypto";
import { getAdapter } from "../driver.js";
import { normalizePlanType } from "@/shared/constants/planType.js";

const MAX_TOKENS = 1_000_000_000_000;
const MAX_PRICE = 1_000_000_000;
const MAX_LABEL = 40;
const DEFAULT_VALIDITY_DAYS = 30;
const MAX_VALIDITY_DAYS = 3650;
const MAX_BALANCE_USD = 1_000_000;

function isoNow() {
  return new Date().toISOString();
}

function toBool(value, fallback = true) {
  if (value === undefined) return fallback;
  return value === true || value === 1 || value === "1" || value === "true";
}

function normalizeInput(body = {}, { partial = false } = {}) {
  const input = {};

  if (!partial || body.planType !== undefined) {
    input.planType = normalizePlanType(body.planType);
  }
  const payg = input.planType === "payg";

  if (!partial || body.label !== undefined) {
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label) return { error: "Package label is required" };
    if (label.length > MAX_LABEL) return { error: `Package label must be ${MAX_LABEL} characters or fewer` };
    input.label = label;
  }

  if (!partial || body.tokens !== undefined) {
    const tokens = Math.floor(Number(body.tokens ?? 0));
    if (!Number.isFinite(tokens) || tokens < 0) return { error: "Token amount cannot be negative" };
    if (tokens > MAX_TOKENS) return { error: "Token amount is too large" };
    input.tokens = tokens;
  }

  if (!partial || body.price !== undefined) {
    const price = Math.floor(Number(body.price));
    if (!Number.isFinite(price) || price <= 0) return { error: "Price must be greater than zero" };
    if (price > MAX_PRICE) return { error: "Price is too large" };
    input.price = price;
  }

  if (body.sortOrder !== undefined) {
    const sortOrder = Math.floor(Number(body.sortOrder));
    if (!Number.isFinite(sortOrder)) return { error: "Sort order must be a number" };
    input.sortOrder = Math.max(-9999, Math.min(9999, sortOrder));
  } else if (!partial) {
    input.sortOrder = 0;
  }

  if (!partial || body.validityDays !== undefined) {
    const validityDays = Math.floor(Number(body.validityDays ?? DEFAULT_VALIDITY_DAYS));
    if (!Number.isFinite(validityDays) || validityDays < 1) return { error: "Token validity must be at least 1 day" };
    if (validityDays > MAX_VALIDITY_DAYS) return { error: "Token validity is too long" };
    input.validityDays = validityDays;
  }

  // Pay As You Go packages credit a USD balance — tokens and validity do not apply.
  if (payg) {
    input.tokens = 0;
    input.validityDays = 0;
  }

  if (!partial || body.balanceUsd !== undefined) {
    const balanceUsd = Math.round(Number(body.balanceUsd ?? 0) * 10000) / 10000;
    if (!Number.isFinite(balanceUsd) || balanceUsd < 0) return { error: "Balance cannot be negative" };
    if (balanceUsd > MAX_BALANCE_USD) return { error: "Balance is too large" };
    input.balanceUsd = balanceUsd;
  }
  if (payg && !partial && !(input.balanceUsd > 0)) {
    return { error: "Pay As You Go packages need a balance greater than zero" };
  }

  if (body.isActive !== undefined) input.isActive = toBool(body.isActive, true);
  if (body.isReferral !== undefined) input.isReferral = toBool(body.isReferral, false);
  return input;
}

export function rowToPlan(row) {
  if (!row) return null;
  const payg = row.planType === "payg";
  return {
    id: row.id,
    label: row.label || "",
    tokens: Number(row.tokens) || 0,
    price: Number(row.price) || 0,
    sortOrder: Number(row.sortOrder) || 0,
    validityDays: payg ? 0 : Math.max(1, Number(row.validityDays) || DEFAULT_VALIDITY_DAYS),
    planType: payg ? "payg" : "standard",
    balanceUsd: Number(row.balanceUsd) || 0,
    isActive: row.isActive === 1 || row.isActive === true,
    isReferral: row.isReferral === 1 || row.isReferral === true,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
  };
}

export async function listPlans({ activeOnly = false } = {}) {
  const db = await getAdapter();
  const rows = activeOnly
    ? db.all(`SELECT * FROM plans WHERE isActive = 1 ORDER BY sortOrder ASC, price ASC, createdAt ASC`)
    : db.all(`SELECT * FROM plans ORDER BY sortOrder ASC, price ASC, createdAt ASC`);
  return rows.map(rowToPlan);
}

export async function getPlan(id) {
  const db = await getAdapter();
  return rowToPlan(db.get(`SELECT * FROM plans WHERE id = ?`, [id]));
}

export async function findActivePlan(id) {
  if (!id) return null;
  const db = await getAdapter();
  return rowToPlan(db.get(`SELECT * FROM plans WHERE id = ? AND isActive = 1`, [id]));
}

export async function createPlan(body = {}) {
  const input = normalizeInput(body);
  if (input.error) return { error: input.error };

  const db = await getAdapter();
  const now = isoNow();
  const id = randomUUID();
  db.run(
    `INSERT INTO plans(id, label, tokens, price, sortOrder, validityDays, isActive, isReferral, planType, balanceUsd, createdAt, updatedAt)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, input.label, input.tokens, input.price, input.sortOrder, input.validityDays, input.isActive === false ? 0 : 1, input.isReferral === true ? 1 : 0, input.planType === "payg" ? "payg" : "standard", input.balanceUsd || 0, now, now]
  );
  return { plan: await getPlan(id) };
}

export async function updatePlan(id, body = {}) {
  const existing = await getPlan(id);
  if (!existing) return { notFound: true, error: "Package not found" };

  const input = normalizeInput(body, { partial: true });
  if (input.error) return { error: input.error };

  const next = {
    label: input.label ?? existing.label,
    tokens: input.tokens ?? existing.tokens,
    price: input.price ?? existing.price,
    sortOrder: input.sortOrder ?? existing.sortOrder,
    validityDays: input.validityDays ?? existing.validityDays,
    isActive: input.isActive ?? existing.isActive,
    isReferral: input.isReferral ?? existing.isReferral,
    planType: input.planType ?? existing.planType,
    balanceUsd: input.balanceUsd ?? existing.balanceUsd,
  };
  const db = await getAdapter();
  db.run(
    `UPDATE plans SET label = ?, tokens = ?, price = ?, sortOrder = ?, validityDays = ?, isActive = ?, isReferral = ?, planType = ?, balanceUsd = ?, updatedAt = ? WHERE id = ?`,
    [next.label, next.tokens, next.price, next.sortOrder, next.validityDays, next.isActive ? 1 : 0, next.isReferral ? 1 : 0, next.planType === "payg" ? "payg" : "standard", next.balanceUsd || 0, isoNow(), id]
  );
  return { plan: await getPlan(id) };
}

export async function deletePlan(id) {
  const db = await getAdapter();
  db.run(`DELETE FROM plans WHERE id = ?`, [id]);
  return { ok: true };
}
