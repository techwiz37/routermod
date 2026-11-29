export default {
  version: 13,
  name: "api-key-change-key-toggle",
  up(adapter) {
    try {
      adapter.exec("ALTER TABLE apiKeys ADD COLUMN changeKeyEnabled INTEGER DEFAULT 1");
    } catch (error) {
      if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
    }
    adapter.exec("UPDATE apiKeys SET changeKeyEnabled = 1 WHERE changeKeyEnabled IS NULL");
  },
};
