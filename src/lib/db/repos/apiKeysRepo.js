import { v4 as uuidv4 } from "uuid";
import { getAdapter } from "../driver.js";
import { keyAccessFromColumns, keyAccessToColumns } from "@/shared/utils/keyAccess.js";
import { KEY_ACCESS_UNRESTRICTED } from "@/shared/constants/keyAccess.js";
import { TOKEN_WINDOWS, keyExpiryAt } from "@/shared/constants/keyQuota.js";

function topupSnapshot(row, nowMs = Date.now()) {
  const expiresAt = row.topupExpiresAt || null;
  const expiresMs = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  const active = Number.isFinite(expiresMs) && expiresMs > nowMs;
  const tokens = active ? Math.max(0, Number(row.topupTokens) || 0) : 0;
  return { tokens, expiresAt: active ? expiresAt : null };
}

function rowToKey(row) {
  if (!row) return null;
  const baseTokenLimit = Math.max(0, Number(row.tokenLimit) || 0);
  const topup = topupSnapshot(row);
  const isPayg = row.plan === "payg";
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    machineId: row.machineId,
    isActive: row.isActive === 1 || row.isActive === true,
    createdAt: row.createdAt,
    access: keyAccessFromColumns(row.accessRestricted, row.accessAllow),
    plan: isPayg ? "payg" : "standard",
    balance: Number(row.balance) || 0,
    dailyLimit: Math.max(0, Number(row.dailyLimit) || 0),
    minuteLimit: Math.max(0, Number(row.minuteLimit) || 0),
    hourLimit: Math.max(0, Number(row.hourLimit) || 0),
    monthLimit: Math.max(0, Number(row.monthLimit) || 0),
    tokenLimit: baseTokenLimit,
    topupTokens: topup.tokens,
    topupExpiresAt: topup.expiresAt,
    effectiveTokenLimit: baseTokenLimit > 0 ? baseTokenLimit + topup.tokens : baseTokenLimit,
    tokenLimitWindow: TOKEN_WINDOWS[row.tokenLimitWindow] ? row.tokenLimitWindow : "24h",
    tokenResetEnabled: row.tokenResetEnabled === undefined || row.tokenResetEnabled === null
      ? true
      : row.tokenResetEnabled === 1 || row.tokenResetEnabled === true,
    tokenCycleStart: row.tokenCycleStart || row.createdAt || null,
    spendLimit: Math.max(0, Number(row.spendLimit) || 0),
    tokensPerMinuteLimit: Math.max(0, Number(row.tokensPerMinuteLimit) || 0),
    maxConcurrentLimit: Math.max(0, Number(row.maxConcurrentLimit) || 0),
    maintenanceEnabled: row.maintenanceEnabled === 1 || row.maintenanceEnabled === true,
    maintenanceMessage: row.maintenanceMessage || "",
    changeKeyEnabled: row.changeKeyEnabled === undefined || row.changeKeyEnabled === null
      ? true
      : row.changeKeyEnabled === 1 || row.changeKeyEnabled === true,
    manageIpEnabled: row.manageIpEnabled === undefined || row.manageIpEnabled === null
      ? true
      : row.manageIpEnabled === 1 || row.manageIpEnabled === true,
    expiresAt: isPayg ? null : (row.expiresAt || null),
    effectiveExpiresAt: isPayg ? null : keyExpiryAt(row),
    ipBlacklist: parseIpBlacklist(row.ipBlacklist),
  };
}

function parseIpBlacklist(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((ip) => typeof ip === "string" && ip) : [];
  } catch {
    return [];
  }
}

export async function getApiKeys() {
  const db = await getAdapter();
  const rows = db.all(`SELECT * FROM apiKeys ORDER BY createdAt ASC`);
  const now = Date.now();
  for (const row of rows) {
    if (row.plan === "payg") continue; // Pay As You Go keys never expire
    const expiry = keyExpiryAt(row);
    if (row.isActive && expiry && Date.parse(expiry) <= now) {
      db.run(`UPDATE apiKeys SET isActive = 0 WHERE id = ?`, [row.id]);
      row.isActive = 0;
    }
  }
  return rows.map(rowToKey);
}

export async function getFirstApiKeyId() {
  const db = await getAdapter();
  const row = db.get(`SELECT id FROM apiKeys ORDER BY createdAt ASC LIMIT 1`);
  return row?.id || null;
}

export async function getApiKeyById(id) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]);
  const expiry = row?.plan === "payg" ? null : keyExpiryAt(row);
  if (row?.isActive && expiry && Date.parse(expiry) <= Date.now()) {
    db.run(`UPDATE apiKeys SET isActive = 0 WHERE id = ?`, [id]);
    row.isActive = 0;
  }
  return rowToKey(row);
}

export async function getApiKeyByKey(key) {
  if (!key) return null;
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM apiKeys WHERE key = ?`, [key]);
  return rowToKey(row);
}

export async function createApiKey(name, machineId) {
  if (!machineId) throw new Error("machineId is required");
  const db = await getAdapter();
  const { generateApiKeyWithMachine } = await import("@/shared/utils/apiKey");
  const result = generateApiKeyWithMachine(machineId);
  const apiKey = {
    id: uuidv4(),
    name,
    key: result.key,
    machineId,
    isActive: true,
    createdAt: new Date().toISOString(),
    access: { restricted: false, allow: [] },
  };
  const cols = keyAccessToColumns(KEY_ACCESS_UNRESTRICTED);
  db.run(
    `INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt, accessRestricted, accessAllow) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
    [apiKey.id, apiKey.key, apiKey.name, apiKey.machineId, 1, apiKey.createdAt, cols.accessRestricted, cols.accessAllow]
  );
  return apiKey;
}

export async function updateApiKey(id, data) {
  const db = await getAdapter();
  let result = null;
  db.transaction(() => {
    const row = db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]);
    if (!row) return;
    const merged = { ...rowToKey(row), ...data };
    const cols = keyAccessToColumns(merged.access);
    // Pay As You Go keys never expire — clear any expiry when the plan is PAYG.
    const paygExpiresAt = merged.plan === "payg" ? null : (merged.expiresAt || null);
    db.run(
      `UPDATE apiKeys SET key = ?, name = ?, machineId = ?, isActive = ?, accessRestricted = ?, accessAllow = ?, dailyLimit = ?, minuteLimit = ?, hourLimit = ?, monthLimit = ?, tokenLimit = ?, tokenLimitWindow = ?, tokenResetEnabled = ?, tokenCycleStart = ?, spendLimit = ?, tokensPerMinuteLimit = ?, maxConcurrentLimit = ?, maintenanceEnabled = ?, maintenanceMessage = ?, changeKeyEnabled = ?, manageIpEnabled = ?, expiresAt = ?, ipBlacklist = ?, plan = ?, balance = ? WHERE id = ?`,
      [merged.key, merged.name, merged.machineId, merged.isActive ? 1 : 0, cols.accessRestricted, cols.accessAllow, Math.max(0, Number(merged.dailyLimit) || 0), Math.max(0, Number(merged.minuteLimit) || 0), Math.max(0, Number(merged.hourLimit) || 0), Math.max(0, Number(merged.monthLimit) || 0), Math.max(0, Number(merged.tokenLimit) || 0), TOKEN_WINDOWS[merged.tokenLimitWindow] ? merged.tokenLimitWindow : "24h", merged.tokenResetEnabled === false ? 0 : 1, merged.tokenCycleStart || new Date().toISOString(), Math.max(0, Number(merged.spendLimit) || 0), Math.max(0, Number(merged.tokensPerMinuteLimit) || 0), Math.max(0, Number(merged.maxConcurrentLimit) || 0), merged.maintenanceEnabled ? 1 : 0, merged.maintenanceMessage || null, merged.changeKeyEnabled === false ? 0 : 1, merged.manageIpEnabled === false ? 0 : 1, paygExpiresAt, JSON.stringify(Array.isArray(merged.ipBlacklist) ? merged.ipBlacklist : []), merged.plan === "payg" ? "payg" : "standard", Number(merged.balance) || 0, id]
    );
    result = rowToKey(db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]));
  });
  return result;
}

export async function deleteApiKey(id) {
  const db = await getAdapter();
  const res = db.run(`DELETE FROM apiKeys WHERE id = ?`, [id]);
  return (res?.changes ?? 0) > 0;
}

export async function validateApiKey(key) {
  const db = await getAdapter();
  const row = db.get(
    `SELECT isActive, expiresAt, plan, tokenLimit, spendLimit, tokenResetEnabled, tokenLimitWindow, tokenCycleStart, createdAt FROM apiKeys WHERE key = ?`,
    [key]
  );
  if (!row) return false;
  if (row.plan !== "payg") {
    const expiry = keyExpiryAt(row);
    if (expiry && Date.parse(expiry) <= Date.now()) {
      return true;
    }
  }
  return row.isActive === 1 || row.isActive === true;
}
