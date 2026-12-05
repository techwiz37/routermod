import initSqlJs from "sql.js";

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "binary");
const REQUIRED_TABLES = ["settings", "providerConnections", "apiKeys", "kv"];

export async function validateSqliteBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) {
    throw new Error("SQLite backup must be a binary file");
  }
  const bytes = Buffer.isBuffer(buffer)
    ? buffer
    : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (bytes.byteLength < 100 || !bytes.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)) {
    throw new Error("Invalid SQLite backup file");
  }

  const SQL = await initSqlJs();
  const db = new SQL.Database(bytes);
  try {
    const integrity = db.exec("PRAGMA integrity_check");
    if (integrity[0]?.values?.[0]?.[0] !== "ok") {
      throw new Error("SQLite backup failed its integrity check");
    }

    const rows = db.exec("SELECT name FROM sqlite_master WHERE type = 'table'");
    const tables = new Set((rows[0]?.values || []).map(([name]) => name));
    const missing = REQUIRED_TABLES.filter((name) => !tables.has(name));
    if (missing.length) {
      throw new Error(`SQLite backup is missing required tables: ${missing.join(", ")}`);
    }
  } finally {
    db.close();
  }
}
