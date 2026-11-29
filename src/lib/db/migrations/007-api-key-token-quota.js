export default {
  version: 7,
  name: "api-key-token-quota",
  up(adapter) {
    for (const sql of [
      "ALTER TABLE apiKeys ADD COLUMN tokenLimit INTEGER DEFAULT 0",
      "ALTER TABLE apiKeys ADD COLUMN tokenLimitWindow TEXT DEFAULT '24h'",
      "ALTER TABLE apiKeys ADD COLUMN spendLimit REAL DEFAULT 0",
      "ALTER TABLE apiKeys ADD COLUMN tokensPerMinuteLimit INTEGER DEFAULT 0",
      "ALTER TABLE apiKeys ADD COLUMN maxConcurrentLimit INTEGER DEFAULT 0",
    ]) {
      try {
        adapter.exec(sql);
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
      }
    }
  },
};
