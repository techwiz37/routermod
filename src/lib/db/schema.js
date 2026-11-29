export const SCHEMA_VERSION = 8;

export const PRAGMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA mmap_size = 30000000;
PRAGMA cache_size = -64000;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
`;

export const TABLES = {
  _meta: {
    columns: {
      key: "TEXT PRIMARY KEY",
      value: "TEXT NOT NULL",
    },
  },
  settings: {
    columns: {
      id: "INTEGER PRIMARY KEY CHECK (id = 1)",
      data: "TEXT NOT NULL",
    },
  },
  providerConnections: {
    columns: {
      id: "TEXT PRIMARY KEY",
      provider: "TEXT NOT NULL",
      authType: "TEXT NOT NULL",
      name: "TEXT",
      email: "TEXT",
      priority: "INTEGER",
      isActive: "INTEGER DEFAULT 1",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pc_provider ON providerConnections(provider)",
      "CREATE INDEX IF NOT EXISTS idx_pc_provider_active ON providerConnections(provider, isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pc_priority ON providerConnections(provider, priority)",
    ],
  },
  providerNodes: {
    columns: {
      id: "TEXT PRIMARY KEY",
      type: "TEXT",
      name: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_pn_type ON providerNodes(type)"],
  },
  proxyPools: {
    columns: {
      id: "TEXT PRIMARY KEY",
      isActive: "INTEGER DEFAULT 1",
      testStatus: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pp_active ON proxyPools(isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pp_status ON proxyPools(testStatus)",
    ],
  },
  apiKeys: {
    columns: {
      id: "TEXT PRIMARY KEY",
      key: "TEXT UNIQUE NOT NULL",
      name: "TEXT",
      machineId: "TEXT",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      accessRestricted: "INTEGER DEFAULT 0",
      accessAllow: "TEXT",
      dailyLimit: "INTEGER DEFAULT 0",
      minuteLimit: "INTEGER DEFAULT 0",
      hourLimit: "INTEGER DEFAULT 0",
      monthLimit: "INTEGER DEFAULT 0",
      tokenLimit: "INTEGER DEFAULT 0",
      tokenLimitWindow: "TEXT DEFAULT '24h'",
      tokenResetEnabled: "INTEGER DEFAULT 1",
      tokenCycleStart: "TEXT",
      spendLimit: "REAL DEFAULT 0",
      tokensPerMinuteLimit: "INTEGER DEFAULT 0",
      maxConcurrentLimit: "INTEGER DEFAULT 0",
      maintenanceEnabled: "INTEGER DEFAULT 0",
      maintenanceMessage: "TEXT",
      changeKeyEnabled: "INTEGER DEFAULT 1",
      manageIpEnabled: "INTEGER DEFAULT 1",
      expiresAt: "TEXT",
      ipBlacklist: "TEXT",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_ak_key ON apiKeys(key)"],
  },
  combos: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT UNIQUE NOT NULL",
      kind: "TEXT",
      models: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_combo_name ON combos(name)"],
  },
  kv: {
    columns: {
      scope: "TEXT NOT NULL",
      key: "TEXT NOT NULL",
      value: "TEXT NOT NULL",
    },
    primaryKey: "PRIMARY KEY (scope, key)",
    indexes: ["CREATE INDEX IF NOT EXISTS idx_kv_scope ON kv(scope)"],
  },
  usageHistory: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      apiKey: "TEXT",
      endpoint: "TEXT",
      promptTokens: "INTEGER DEFAULT 0",
      completionTokens: "INTEGER DEFAULT 0",
      cost: "REAL DEFAULT 0",
      status: "TEXT",
      tokens: "TEXT",
      meta: "TEXT",
      duration: "INTEGER DEFAULT 0",
      clientIp: "TEXT",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_uh_ts ON usageHistory(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_uh_provider ON usageHistory(provider)",
      "CREATE INDEX IF NOT EXISTS idx_uh_model ON usageHistory(model)",
      "CREATE INDEX IF NOT EXISTS idx_uh_conn ON usageHistory(connectionId)",
    ],
  },
  usageDaily: {
    columns: {
      dateKey: "TEXT PRIMARY KEY",
      data: "TEXT NOT NULL",
    },
  },
  requestDetails: {
    columns: {
      id: "TEXT PRIMARY KEY",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      status: "TEXT",
      data: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rd_ts ON requestDetails(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_rd_provider ON requestDetails(provider)",
      "CREATE INDEX IF NOT EXISTS idx_rd_model ON requestDetails(model)",
      "CREATE INDEX IF NOT EXISTS idx_rd_conn ON requestDetails(connectionId)",
    ],
  },
  automateConfig: {
    columns: {
      id: "INTEGER PRIMARY KEY CHECK (id = 1)",
      enabled: "INTEGER DEFAULT 0",
      failureThreshold: "INTEGER DEFAULT 4",
      timeWindowHours: "INTEGER DEFAULT 1",
      telegramBotToken: "TEXT",
      telegramChatId: "TEXT",
      whatsappRecipient: "TEXT",
      data: "TEXT NOT NULL",
    },
  },
  automateFailures: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      provider: "TEXT NOT NULL",
      model: "TEXT NOT NULL",
      connectionId: "TEXT",
      timestamp: "TEXT NOT NULL",
      error: "TEXT",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_af_ts ON automateFailures(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_af_provider_model ON automateFailures(provider, model)",
    ],
  },
  informations: {
    columns: {
      id: "TEXT PRIMARY KEY",
      title: "TEXT NOT NULL",
      body: "TEXT NOT NULL",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_informations_active ON informations(isActive, createdAt DESC)",
    ],
  },
  informationReads: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      informationId: "TEXT NOT NULL",
      keyId: "TEXT NOT NULL",
      readAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_information_reads_unique ON informationReads(informationId, keyId)",
      "CREATE INDEX IF NOT EXISTS idx_information_reads_key ON informationReads(keyId)",
    ],
  },
  promos: {
    columns: {
      id: "TEXT PRIMARY KEY",
      code: "TEXT NOT NULL",
      tokens: "INTEGER NOT NULL",
      expiresAt: "TEXT NOT NULL",
      isActive: "INTEGER DEFAULT 1",
      maxClaims: "INTEGER NOT NULL DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_promos_code ON promos(code)",
      "CREATE INDEX IF NOT EXISTS idx_promos_active ON promos(isActive, expiresAt)",
    ],
  },
  plans: {
    columns: {
      id: "TEXT PRIMARY KEY",
      label: "TEXT NOT NULL",
      tokens: "INTEGER NOT NULL",
      price: "INTEGER NOT NULL",
      sortOrder: "INTEGER NOT NULL DEFAULT 0",
      validityDays: "INTEGER NOT NULL DEFAULT 30",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_plans_active ON plans(isActive, sortOrder, price)",
    ],
  },
  promoClaims: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      promoId: "TEXT NOT NULL",
      keyId: "TEXT NOT NULL",
      code: "TEXT",
      tokens: "INTEGER NOT NULL",
      promoExpiresAt: "TEXT",
      claimedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_claims_unique ON promoClaims(promoId, keyId)",
      "CREATE INDEX IF NOT EXISTS idx_promo_claims_key ON promoClaims(keyId)",
    ],
  },
};

export function buildCreateTableSql(name, def) {
  const cols = Object.entries(def.columns).map(([k, v]) => `${k} ${v}`);
  if (def.primaryKey) cols.push(def.primaryKey);
  return `CREATE TABLE IF NOT EXISTS ${name} (${cols.join(", ")})`;
}
