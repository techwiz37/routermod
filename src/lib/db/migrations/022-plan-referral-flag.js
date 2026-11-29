export default {
  version: 22,
  name: "plan-referral-flag",
  up(adapter) {
    const cols = adapter.all(`PRAGMA table_info(plans)`).map((c) => c.name);
    if (!cols.includes("isReferral")) {
      adapter.exec(`ALTER TABLE plans ADD COLUMN isReferral INTEGER DEFAULT 0`);
    }
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_plans_referral
        ON plans(isReferral, isActive)
    `);
  },
};
