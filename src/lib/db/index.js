import { getAdapter } from "./driver.js";
import { stringifyJson, parseJson } from "./helpers/jsonCol.js";
import { keyAccessFromColumns, keyAccessToColumns, validateKeyAccessInput } from "@/shared/utils/keyAccess.js";
import { KEY_ACCESS_UNRESTRICTED } from "@/shared/constants/keyAccess.js";
import { validateDatabaseImportPayload } from "./importSafety.js";

export {
  getSettings, updateSettings, isCloudEnabled, getCloudUrl, exportSettings,
} from "./repos/settingsRepo.js";

export {
  getProviderConnections, getProviderConnectionById,
  createProviderConnection, updateProviderConnection,
  deleteProviderConnection, deleteProviderConnectionsByProvider, deleteProviderConnectionById,
  deleteProviderConnectionsByIds,
  reorderProviderConnections, cleanupProviderConnections,
} from "./repos/connectionsRepo.js";

export {
  getBackupList, restoreBackup,
} from "./backupScheduler.js";

export {
  getProviderNodes, getProviderNodeById,
  createProviderNode, updateProviderNode, deleteProviderNode,
} from "./repos/nodesRepo.js";

export {
  getProxyPools, getProxyPoolById,
  createProxyPool, updateProxyPool, deleteProxyPool,
} from "./repos/proxyPoolsRepo.js";

export {
  getApiKeys, getApiKeyById, getApiKeyByKey, createApiKey, updateApiKey, deleteApiKey, validateApiKey,
} from "./repos/apiKeysRepo.js";

export {
  getCombos, getComboById, getComboByName,
  createCombo, updateCombo, deleteCombo,
} from "./repos/combosRepo.js";

export {
  getModelAliases, setModelAlias, deleteModelAlias,
  getModelNames, setModelName, deleteModelName,
  getCustomModels, addCustomModel, deleteCustomModel,
  getMitmAlias, setMitmAliasAll,
} from "./repos/aliasRepo.js";

export {
  getPricing, getPricingForModel, updatePricing, resetPricing, resetAllPricing,
} from "./repos/pricingRepo.js";

export {
  getDisabledModels, getDisabledByProvider, disableModels, enableModels,
} from "./repos/disabledModelsRepo.js";

export {
  getDeletedModels, markModelsDeleted, clearDeletedModels,
} from "./repos/deletedModelsRepo.js";

export {
  getSyncedModelIds, setSyncedModelIds,
} from "./repos/solanaModelSyncRepo.js";

export {
  statsEmitter, trackPendingRequest, getActiveRequests,
  saveRequestUsage, getUsageHistory, getUsageStats, getChartData,
  appendRequestLog, getRecentLogs, getRequestIpStats,
} from "./repos/usageRepo.js";

export {
  trackKeyInFlight, getKeyInFlight, getKeyLiveStats, getKeysLiveStats,
} from "./repos/keyUsageRepo.js";

export {
  saveRequestDetail, getRequestDetails, getRequestDetailById, getDistinctProviders,
} from "./repos/requestDetailsRepo.js";

export async function exportDb() {
  const db = await getAdapter();
  const { exportSettings } = await import("./repos/settingsRepo.js");

  const out = {
    settings: await exportSettings(),
    providerConnections: db.all(`SELECT * FROM providerConnections`).map((r) => ({ ...parseJson(r.data, {}), id: r.id, provider: r.provider, authType: r.authType, name: r.name, email: r.email, priority: r.priority, isActive: r.isActive === 1, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    providerNodes: db.all(`SELECT * FROM providerNodes`).map((r) => ({ ...parseJson(r.data, {}), id: r.id, type: r.type, name: r.name, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    proxyPools: db.all(`SELECT * FROM proxyPools`).map((r) => ({ ...parseJson(r.data, {}), id: r.id, isActive: r.isActive === 1, testStatus: r.testStatus, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    apiKeys: db.all(`SELECT * FROM apiKeys`).map((r) => ({ id: r.id, key: r.key, name: r.name, machineId: r.machineId, isActive: r.isActive === 1, createdAt: r.createdAt, access: keyAccessFromColumns(r.accessRestricted, r.accessAllow) })),
    combos: db.all(`SELECT * FROM combos`).map((r) => ({ id: r.id, name: r.name, kind: r.kind, models: parseJson(r.models, []), createdAt: r.createdAt, updatedAt: r.updatedAt })),
    modelAliases: {},
    customModels: [],
    mitmAlias: {},
    pricing: {},
    // Payment system data - CRITICAL for business continuity
    plans: db.all(`SELECT * FROM plans`).map((r) => ({ id: r.id, label: r.label, tokens: r.tokens, price: r.price, sortOrder: r.sortOrder, validityDays: r.validityDays, isActive: r.isActive === 1, isReferral: r.isReferral === 1, planType: r.planType || "standard", balanceUsd: r.balanceUsd || 0, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    topupInvoices: db.all(`SELECT * FROM topupInvoices`).map((r) => ({ id: r.id, apiKey: r.apiKey, keyId: r.keyId, packageId: r.packageId, packageTokens: r.packageTokens, validityDays: r.validityDays, amount: r.amount, status: r.status, mutationId: r.mutationId, planType: r.planType, balanceUsd: r.balanceUsd, createdAt: r.createdAt, expiresAt: r.expiresAt, paidAt: r.paidAt, creditedAt: r.creditedAt })),
    keyPurchaseInvoices: db.all(`SELECT * FROM keyPurchaseInvoices`).map((r) => ({ id: r.id, sessionId: r.sessionId, packageId: r.packageId, packageTokens: r.packageTokens, validityDays: r.validityDays, amount: r.amount, name: r.name, status: r.status, mutationId: r.mutationId, keyId: r.keyId, apiKey: r.apiKey, planType: r.planType, balanceUsd: r.balanceUsd, createdAt: r.createdAt, expiresAt: r.expiresAt, paidAt: r.paidAt, deliveredAt: r.deliveredAt })),
    paymentSettlements: db.all(`SELECT * FROM paymentSettlements`).map((r) => ({ mutationId: r.mutationId, kind: r.kind, invoiceId: r.invoiceId, amount: r.amount, settledAt: r.settledAt })),
  };

  for (const r of db.all(`SELECT key, value FROM kv WHERE scope = 'modelAliases'`)) out.modelAliases[r.key] = parseJson(r.value);
  for (const r of db.all(`SELECT key, value FROM kv WHERE scope = 'customModels'`)) out.customModels.push(parseJson(r.value));
  for (const r of db.all(`SELECT key, value FROM kv WHERE scope = 'mitmAlias'`)) out.mitmAlias[r.key] = parseJson(r.value);
  for (const r of db.all(`SELECT key, value FROM kv WHERE scope = 'pricing'`)) out.pricing[r.key] = parseJson(r.value);

  return out;
}

export async function importDb(payload) {
  validateDatabaseImportPayload(payload);
  const db = await getAdapter();

  db.transaction(() => {
    db.run(`DELETE FROM settings`);
    db.run(`DELETE FROM providerConnections`);
    db.run(`DELETE FROM providerNodes`);
    db.run(`DELETE FROM proxyPools`);
    db.run(`DELETE FROM apiKeys`);
    db.run(`DELETE FROM combos`);
    db.run(`DELETE FROM kv WHERE scope IN ('modelAliases', 'customModels', 'mitmAlias', 'pricing')`);
    // Clear payment data for clean import
    db.run(`DELETE FROM plans`);
    db.run(`DELETE FROM topupInvoices`);
    db.run(`DELETE FROM keyPurchaseInvoices`);
    db.run(`DELETE FROM paymentSettlements`);

    if (payload.settings) {
      db.run(`INSERT INTO settings(id, data) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`, [stringifyJson(payload.settings)]);
    }

    for (const c of payload.providerConnections || []) {
      const { id, provider, authType, name, email, priority, isActive, createdAt, updatedAt, ...rest } = c;
      db.run(
        `INSERT OR REPLACE INTO providerConnections(id, provider, authType, name, email, priority, isActive, data, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, provider, authType || "oauth", name || null, email || null, priority || null, isActive === false ? 0 : 1, stringifyJson(rest), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
      );
    }
    for (const n of payload.providerNodes || []) {
      const { id, type, name, createdAt, updatedAt, ...rest } = n;
      db.run(
        `INSERT OR REPLACE INTO providerNodes(id, type, name, data, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?)`,
        [id, type || null, name || null, stringifyJson(rest), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
      );
    }
    for (const p of payload.proxyPools || []) {
      const { id, isActive, testStatus, createdAt, updatedAt, ...rest } = p;
      db.run(
        `INSERT OR REPLACE INTO proxyPools(id, isActive, testStatus, data, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?)`,
        [id, isActive === false ? 0 : 1, testStatus || "unknown", stringifyJson(rest), createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
      );
    }
    for (const k of payload.apiKeys || []) {
      let access = KEY_ACCESS_UNRESTRICTED;
      if (k.access !== undefined) {
        const checked = validateKeyAccessInput(k.access);
        if (!checked.ok) throw new Error(`apiKeys ${k.id}: ${checked.error}`);
        access = checked.value;
      }
      const cols = keyAccessToColumns(access);
      db.run(
        `INSERT OR REPLACE INTO apiKeys(id, key, name, machineId, isActive, createdAt, accessRestricted, accessAllow) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
        [k.id, k.key, k.name || null, k.machineId || null, k.isActive === false ? 0 : 1, k.createdAt || new Date().toISOString(), cols.accessRestricted, cols.accessAllow]
      );
    }
    for (const c of payload.combos || []) {
      db.run(
        `INSERT OR REPLACE INTO combos(id, name, kind, models, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?)`,
        [c.id, c.name, c.kind || null, stringifyJson(c.models || []), c.createdAt || new Date().toISOString(), c.updatedAt || new Date().toISOString()]
      );
    }
    
    // Import payment data - CRITICAL
    for (const p of payload.plans || []) {
      const { id, label, tokens, price, sortOrder, validityDays, isActive, isReferral, planType, balanceUsd, createdAt, updatedAt } = p;
      db.run(
        `INSERT OR REPLACE INTO plans(id, label, tokens, price, sortOrder, validityDays, isActive, isReferral, planType, balanceUsd, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, label, tokens || 0, price || 0, sortOrder || 0, validityDays || 30, isActive === false ? 0 : 1, isReferral === true ? 1 : 0, planType || "standard", balanceUsd || 0, createdAt || new Date().toISOString(), updatedAt || new Date().toISOString()]
      );
    }
    for (const inv of payload.topupInvoices || []) {
      const { id, apiKey, keyId, packageId, packageTokens, validityDays, amount, status, mutationId, planType, balanceUsd, createdAt, expiresAt, paidAt, creditedAt } = inv;
      db.run(
        `INSERT OR REPLACE INTO topupInvoices(id, apiKey, keyId, packageId, packageTokens, validityDays, amount, status, mutationId, planType, balanceUsd, createdAt, expiresAt, paidAt, creditedAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, apiKey, keyId || null, packageId, packageTokens || 0, validityDays || 30, amount || 0, status || "pending", mutationId || null, planType || "standard", balanceUsd || 0, createdAt || new Date().toISOString(), expiresAt || null, paidAt || null, creditedAt || null]
      );
    }
    for (const inv of payload.keyPurchaseInvoices || []) {
      const { id, sessionId, packageId, packageTokens, validityDays, amount, name, status, mutationId, keyId, apiKey, planType, balanceUsd, createdAt, expiresAt, paidAt, deliveredAt } = inv;
      db.run(
        `INSERT OR REPLACE INTO keyPurchaseInvoices(id, sessionId, packageId, packageTokens, validityDays, amount, name, status, mutationId, keyId, apiKey, planType, balanceUsd, createdAt, expiresAt, paidAt, deliveredAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, sessionId, packageId, packageTokens || 0, validityDays || 30, amount || 0, name || null, status || "pending", mutationId || null, keyId || null, apiKey || null, planType || "standard", balanceUsd || 0, createdAt || new Date().toISOString(), expiresAt || null, paidAt || null, deliveredAt || null]
      );
    }
    for (const settlement of payload.paymentSettlements || []) {
      const { mutationId, kind, invoiceId, amount, settledAt } = settlement;
      db.run(
        `INSERT OR REPLACE INTO paymentSettlements(mutationId, kind, invoiceId, amount, settledAt) VALUES(?, ?, ?, ?, ?)`,
        [mutationId, kind || "topup", invoiceId || null, amount || 0, settledAt || new Date().toISOString()]
      );
    }
    
    for (const [a, m] of Object.entries(payload.modelAliases || {})) {
      db.run(`INSERT OR REPLACE INTO kv(scope, key, value) VALUES('modelAliases', ?, ?)`, [a, stringifyJson(m)]);
    }
    for (const m of payload.customModels || []) {
      const k = `${m.providerAlias}|${m.id}|${m.type || "llm"}`;
      db.run(`INSERT OR REPLACE INTO kv(scope, key, value) VALUES('customModels', ?, ?)`, [k, stringifyJson(m)]);
    }
    for (const [tool, mappings] of Object.entries(payload.mitmAlias || {})) {
      db.run(`INSERT OR REPLACE INTO kv(scope, key, value) VALUES('mitmAlias', ?, ?)`, [tool, stringifyJson(mappings || {})]);
    }
    for (const [provider, models] of Object.entries(payload.pricing || {})) {
      db.run(`INSERT OR REPLACE INTO kv(scope, key, value) VALUES('pricing', ?, ?)`, [provider, stringifyJson(models || {})]);
    }
  });

  return await exportDb();
}

export async function initDb() {
  await getAdapter();
}
