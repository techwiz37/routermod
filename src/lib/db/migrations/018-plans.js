export default {
  version: 18,
  name: "plans",
  up(adapter) {
    adapter.exec(`
      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        tokens INTEGER NOT NULL,
        price INTEGER NOT NULL,
        sortOrder INTEGER NOT NULL DEFAULT 0,
        isActive INTEGER DEFAULT 1,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      )
    `);
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_plans_active
        ON plans(isActive, sortOrder, price)
    `);

    const now = new Date().toISOString();
    const seed = [
      ["t5m", "5M", 5_000_000, 5_000, 10],
      ["t15m", "15M", 15_000_000, 10_000, 20],
      ["t50m", "50M", 50_000_000, 15_000, 30],
      ["t100m", "100M", 100_000_000, 25_000, 40],
    ];
    for (const [id, label, tokens, price, sortOrder] of seed) {
      adapter.run(
        `INSERT OR IGNORE INTO plans(id, label, tokens, price, sortOrder, isActive, createdAt, updatedAt)
         VALUES(?, ?, ?, ?, ?, 1, ?, ?)`,
        [id, label, tokens, price, sortOrder, now, now]
      );
    }
  },
};
