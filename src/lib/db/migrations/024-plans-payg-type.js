export default {
  version: 24,
  name: "plans-payg-type",
  up(adapter) {
    for (const sql of [
      "ALTER TABLE plans ADD COLUMN planType TEXT NOT NULL DEFAULT 'standard'",
      "ALTER TABLE plans ADD COLUMN balanceUsd REAL NOT NULL DEFAULT 0",
      "ALTER TABLE topupInvoices ADD COLUMN planType TEXT",
      "ALTER TABLE topupInvoices ADD COLUMN balanceUsd REAL DEFAULT 0",
      "ALTER TABLE keyPurchaseInvoices ADD COLUMN planType TEXT",
      "ALTER TABLE keyPurchaseInvoices ADD COLUMN balanceUsd REAL DEFAULT 0",
    ]) {
      try {
        adapter.exec(sql);
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
      }
    }
  },
};
