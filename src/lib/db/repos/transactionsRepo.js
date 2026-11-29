import { getAdapter } from "../driver.js";

const STATUSES = new Set(["pending", "paid", "expired", "cancelled"]);
const KINDS = new Set(["topup", "key"]);

function isoNow() {
  return new Date().toISOString();
}

const UNION_SQL = `
  SELECT id, 'topup' AS kind,
         'INV-' || upper(substr(replace(id, '-', ''), 1, 8)) AS code,
         apiKey AS reference, '' AS customerName, packageId,
         packageTokens AS tokens, amount, status, mutationId,
         createdAt, expiresAt, paidAt, validityDays
    FROM topupInvoices
  UNION ALL
  SELECT id, 'key' AS kind,
         'KEY-' || upper(substr(replace(id, '-', ''), 1, 8)) AS code,
         sessionId AS reference, COALESCE(name, '') AS customerName, packageId,
         packageTokens AS tokens, amount, status, mutationId,
         createdAt, expiresAt, paidAt, validityDays
    FROM keyPurchaseInvoices
`;

export function rowToTransaction(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    code: row.code || "",
    reference: row.reference || "",
    customerName: row.customerName || "",
    packageId: row.packageId || "",
    tokens: Number(row.tokens) || 0,
    amount: Number(row.amount) || 0,
    status: row.status || "pending",
    mutationId: row.mutationId || null,
    createdAt: row.createdAt || null,
    expiresAt: row.expiresAt || null,
    paidAt: row.paidAt || null,
    validityDays: Number(row.validityDays) || 30,
  };
}

export async function getTransaction(kind, id) {
  if (!KINDS.has(kind) || !id) return null;
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM (${UNION_SQL}) WHERE kind = ? AND id = ?`, [kind, id]);
  return rowToTransaction(row);
}

export async function listTransactions({ page = 1, limit = 10, status = "", kind = "", q = "" } = {}) {
  const db = await getAdapter();
  const pageNumber = Math.max(1, Math.floor(Number(page)) || 1);
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(limit)) || 10));
  const clauses = [];
  const params = [];

  if (KINDS.has(kind)) { clauses.push("kind = ?"); params.push(kind); }
  if (STATUSES.has(status)) { clauses.push("status = ?"); params.push(status); }
  const search = String(q || "").trim();
  if (search) {
    const like = `%${search}%`;
    clauses.push(`(code LIKE ? OR id LIKE ? OR reference LIKE ? OR customerName LIKE ? OR mutationId LIKE ?)`);
    params.push(like, like, like, like, like);
  }
  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";

  const total = Number(db.get(`SELECT COUNT(*) AS n FROM (${UNION_SQL})${where}`, params)?.n) || 0;
  const rows = db.all(
    `SELECT * FROM (${UNION_SQL})${where}
      ORDER BY createdAt DESC, id DESC
      LIMIT ? OFFSET ?`,
    [...params, pageSize, (pageNumber - 1) * pageSize]
  );
  return {
    rows: rows.map(rowToTransaction),
    total,
    page: pageNumber,
    limit: pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function updateTransactionStatus(kind, id, status) {
  if (!KINDS.has(kind)) return { error: "Invalid transaction kind", statusCode: 400 };
  if (!STATUSES.has(status)) return { error: "Invalid transaction status", statusCode: 400 };
  const db = await getAdapter();
  const table = kind === "topup" ? "topupInvoices" : "keyPurchaseInvoices";
  const existing = db.get(`SELECT id, paidAt FROM ${table} WHERE id = ?`, [id]);
  if (!existing) return { error: "Transaction not found", statusCode: 404, notFound: true };

  db.run(
    `UPDATE ${table} SET status = ?, paidAt = ? WHERE id = ?`,
    [status, status === "paid" ? (existing.paidAt || isoNow()) : existing.paidAt, id]
  );
  return { transaction: await getTransaction(kind, id) };
}
