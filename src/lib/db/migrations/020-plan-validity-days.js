export default {
  version: 20,
  name: "plan-validity-days",
  up(adapter) {
    for (const table of ["plans", "topupInvoices", "keyPurchaseInvoices"]) {
      const columns = new Set(adapter.all(`PRAGMA table_info(${table})`).map((row) => row.name));
      if (!columns.has("validityDays")) {
        adapter.exec(`ALTER TABLE ${table} ADD COLUMN validityDays INTEGER NOT NULL DEFAULT 30`);
      }
      adapter.exec(`UPDATE ${table} SET validityDays = 30 WHERE validityDays IS NULL OR validityDays < 1`);
    }
  },
};
