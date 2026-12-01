export default {
  version: 23,
  name: "key-payg-plan",
  up(adapter) {
    for (const sql of [
      "ALTER TABLE apiKeys ADD COLUMN plan TEXT NOT NULL DEFAULT 'standard'",
      "ALTER TABLE apiKeys ADD COLUMN balance REAL NOT NULL DEFAULT 0",
    ]) {
      try {
        adapter.exec(sql);
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
      }
    }
  },
};
