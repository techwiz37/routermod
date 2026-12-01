import { getAdapter } from "./driver.js";

export async function cleanupExpiredKeys() {
  try {
    const db = await getAdapter();
    const now = new Date().toISOString();
    
    const expiredKeys = db.all(
      `SELECT id, name, key FROM apiKeys WHERE expiresAt IS NOT NULL AND expiresAt < ? AND (plan IS NULL OR plan <> 'payg')`,
      [now]
    );
    
    if (!expiredKeys || expiredKeys.length === 0) {
      return 0;
    }
    
    let deletedCount = 0;
    for (const key of expiredKeys) {
      db.run(`DELETE FROM apiKeys WHERE id = ?`, [key.id]);
      deletedCount++;
      const keyShort = key.key?.substring(0, 20) || 'N/A';
      console.log(`[Cleanup] Deleted expired key: ${key.name} (${keyShort}...)`);
    }
    
    console.log(`[Cleanup] Total expired keys deleted: ${deletedCount}`);
    return deletedCount;
  } catch (error) {
    console.error(`[Cleanup] Error deleting expired keys:`, error);
    return 0;
  }
}

export function startExpiredKeysCleanup() {
  cleanupExpiredKeys().catch(console.error);
  
  const INTERVAL_MS = 60 * 60 * 1000;
  setInterval(() => {
    cleanupExpiredKeys().catch(console.error);
  }, INTERVAL_MS);
  
  console.log('[Cleanup] Expired keys auto-cleanup started (runs every hour)');
}
