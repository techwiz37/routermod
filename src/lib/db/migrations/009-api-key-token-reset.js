export default {
  version: 9,
  name: "api-key-token-reset",
  up(adapter) {
    for (const sql of [
      "ALTER TABLE apiKeys ADD COLUMN tokenResetEnabled INTEGER DEFAULT 1",
      "ALTER TABLE apiKeys ADD COLUMN tokenCycleStart TEXT",
    ]) {
      try {
        adapter.exec(sql);
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
      }
    }
    try {
      adapter.exec("UPDATE apiKeys SET tokenCycleStart = createdAt WHERE tokenCycleStart IS NULL");
    } catch {}
  },
};
