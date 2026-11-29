export default {
  version: 21,
  name: "referrals",
  up(adapter) {
    adapter.exec(`
      CREATE TABLE IF NOT EXISTS referrals (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        ownerKeyId TEXT NOT NULL,
        ownerKey TEXT NOT NULL,
        ownerName TEXT,
        planId TEXT NOT NULL,
        rewardPercent INTEGER NOT NULL DEFAULT 50,
        isActive INTEGER DEFAULT 1,
        note TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      )
    `);
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_referrals_owner
        ON referrals(ownerKeyId, createdAt)
    `);
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_referrals_code
        ON referrals(code)
    `);

    adapter.exec(`
      CREATE TABLE IF NOT EXISTS referralClaims (
        id TEXT PRIMARY KEY,
        referralId TEXT NOT NULL,
        referralCode TEXT NOT NULL,
        githubId TEXT NOT NULL UNIQUE,
        githubLogin TEXT,
        githubName TEXT,
        githubAvatar TEXT,
        invoiceId TEXT,
        buyerKeyId TEXT,
        buyerKey TEXT,
        buyerTokens INTEGER NOT NULL DEFAULT 0,
        ownerKeyId TEXT,
        ownerTokens INTEGER NOT NULL DEFAULT 0,
        rewardPercent INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        createdAt TEXT NOT NULL,
        completedAt TEXT
      )
    `);
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_referral_claims_referral
        ON referralClaims(referralId, createdAt)
    `);
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_referral_claims_owner
        ON referralClaims(ownerKeyId, createdAt)
    `);
  },
};
