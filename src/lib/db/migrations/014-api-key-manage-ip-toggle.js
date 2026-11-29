export default {
  version: 14,
  name: "api-key-manage-ip-toggle",
  up(adapter) {
    try {
      adapter.exec("ALTER TABLE apiKeys ADD COLUMN manageIpEnabled INTEGER DEFAULT 1");
    } catch (error) {
      if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
    }
    adapter.exec("UPDATE apiKeys SET manageIpEnabled = 1 WHERE manageIpEnabled IS NULL");
  },
};
