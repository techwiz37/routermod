export default {
  version: 19,
  name: "promo-max-claims",
  up(adapter) {
    const columns = new Set(adapter.all("PRAGMA table_info(promos)").map((row) => row.name));
    if (!columns.has("maxClaims")) {
      adapter.exec("ALTER TABLE promos ADD COLUMN maxClaims INTEGER NOT NULL DEFAULT 1");
    }
    adapter.exec(`
      UPDATE promos SET maxClaims = 1 WHERE maxClaims IS NULL OR maxClaims < 1
    `);
  },
};
