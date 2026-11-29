export default {
  version: 11,
  name: "buy-key-invoices",
  up(adapter) {
    adapter.exec(`
      CREATE TABLE IF NOT EXISTS keyPurchaseInvoices (
        id TEXT PRIMARY KEY,
        sessionId TEXT NOT NULL,
        packageId TEXT NOT NULL,
        packageTokens INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        name TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        mutationId TEXT,
        keyId TEXT,
        apiKey TEXT,
        createdAt TEXT NOT NULL,
        expiresAt TEXT NOT NULL,
        paidAt TEXT,
        deliveredAt TEXT
      )
    `);
    adapter.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_keypurchase_mutation
        ON keyPurchaseInvoices(mutationId)
        WHERE mutationId IS NOT NULL
    `);
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_keypurchase_pending
        ON keyPurchaseInvoices(status, amount, createdAt)
    `);
    adapter.exec(`
      CREATE INDEX IF NOT EXISTS idx_keypurchase_session
        ON keyPurchaseInvoices(sessionId, createdAt DESC)
    `);

    adapter.exec(`
      CREATE TABLE IF NOT EXISTS paymentSettlements (
        mutationId TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        invoiceId TEXT NOT NULL,
        amount INTEGER,
        settledAt TEXT NOT NULL
      )
    `);

    adapter.exec(`
      INSERT OR IGNORE INTO paymentSettlements(mutationId, kind, invoiceId, amount, settledAt)
      SELECT mutationId, 'topup', id, amount, COALESCE(creditedAt, paidAt, createdAt)
        FROM topupInvoices
       WHERE mutationId IS NOT NULL
    `);
  },
};
