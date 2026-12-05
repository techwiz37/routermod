import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { register } from "node:module";
import initSqlJs from "sql.js";

register("./alias-resolver.mjs", import.meta.url);

const originalDataDir = process.env.DATA_DIR;
const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "routermod-sqlite-test-"));
process.env.DATA_DIR = testDataDir;

const SQL = await initSqlJs();
const sourceDb = new SQL.Database();
const { TABLES, SCHEMA_VERSION, buildCreateTableSql } = await import("../src/lib/db/schema.js");
for (const [name, definition] of Object.entries(TABLES)) {
  sourceDb.exec(buildCreateTableSql(name, definition));
  for (const index of definition.indexes || []) sourceDb.exec(index);
}
sourceDb.exec(`
  INSERT INTO _meta VALUES ('schemaVersion', '${SCHEMA_VERSION}');
  INSERT INTO _meta VALUES ('backupSchemaVersion', '${SCHEMA_VERSION}');
  INSERT INTO settings VALUES (1, '{"theme":"dark"}');
  INSERT INTO providerConnections VALUES ('connection-1', 'test', 'oauth', NULL, NULL, NULL, 1, '{"token":"kept"}', 'created', 'updated');
  INSERT INTO apiKeys (id, key, createdAt) VALUES ('key-1', 'secret-key', 'created');
  INSERT INTO kv VALUES ('customModels', 'provider|model', '{"context":123}');
  INSERT INTO requestDetails (id, timestamp, data) VALUES ('request-1', 'now', '{"detail":"kept"}');
  PRAGMA user_version = 17;
`);
global._dbAdapter = {
  instance: { driver: "sql.js", raw: sourceDb },
  initPromise: null,
  logged: true,
};

const { exportDatabaseBuffer, getAdapter, replaceDatabaseFromBuffer } = await import("../src/lib/db/driver.js");
const { validateSqliteBuffer } = await import("../src/lib/db/sqliteFile.js");
const { stopBackupScheduler } = await import("../src/lib/db/backupScheduler.js");

after(() => {
  stopBackupScheduler();
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  sourceDb.close();
  delete global._dbAdapter;
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

test("SQLite export preserves every table and database metadata", async () => {
  const buffer = await exportDatabaseBuffer();
  await validateSqliteBuffer(buffer);

  const restored = new SQL.Database(new Uint8Array(buffer));
  try {
    const request = restored.exec("SELECT data FROM requestDetails WHERE id = 'request-1'");
    const userVersion = restored.exec("PRAGMA user_version");
    assert.equal(request[0].values[0][0], '{"detail":"kept"}');
    assert.equal(userVersion[0].values[0][0], 17);
  } finally {
    restored.close();
  }
});

test("SQLite validation rejects corrupt and unrelated database files", async () => {
  await assert.rejects(validateSqliteBuffer(Buffer.from("not sqlite")), /Invalid SQLite backup file/);

  const unrelated = new SQL.Database();
  unrelated.exec("CREATE TABLE unrelated (id INTEGER)");
  try {
    await assert.rejects(
      validateSqliteBuffer(Buffer.from(unrelated.export())),
      /missing required tables/
    );
  } finally {
    unrelated.close();
  }
});

test("SQLite import restores the complete database and keeps a pre-import backup", async () => {
  const backup = await exportDatabaseBuffer();
  const { backupPath } = await replaceDatabaseFromBuffer(backup);
  const adapter = await getAdapter();

  assert.equal(adapter.get("SELECT data FROM requestDetails WHERE id = 'request-1'").data, '{"detail":"kept"}');
  assert.equal(adapter.get("PRAGMA user_version").user_version, 17);
  assert.equal(fs.existsSync(backupPath), true);

  stopBackupScheduler();
  await new Promise((resolve) => setTimeout(resolve, 100));
});
