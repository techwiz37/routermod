import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { register } from "node:module";

register("./alias-resolver.mjs", import.meta.url);

const originalEnv = {
  dataDir: process.env.DATA_DIR,
  sessionsDir: process.env.FREEPI_SESSIONS_DIR,
  dbSessions: process.env.ROUTERMOD_FREEPI_DB_SESSIONS,
};
const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "routermod-freepi-db-test-"));
const legacySessionsDir = path.join(testDataDir, "legacy-sessions");
process.env.DATA_DIR = testDataDir;
process.env.FREEPI_SESSIONS_DIR = legacySessionsDir;

const { exportDatabaseBuffer, getAdapter, replaceDatabaseFromBuffer } = await import("../src/lib/db/driver.js");
const { deleteProviderConnection, getProviderConnections, updateProviderConnection } = await import("../src/lib/localDb.js");
const { stopBackupScheduler } = await import("../src/lib/db/backupScheduler.js");
const {
  listFreePiSessions,
  refreshFreePiSessionEnvironment,
  saveFreePiConnection,
} = await import("../src/lib/freepiConnection.js");

after(async () => {
  stopBackupScheduler();
  try { await (await getAdapter()).close?.(); } catch {}
  delete global._dbAdapter;
  for (const [key, value] of [
    ["DATA_DIR", originalEnv.dataDir],
    ["FREEPI_SESSIONS_DIR", originalEnv.sessionsDir],
    ["ROUTERMOD_FREEPI_DB_SESSIONS", originalEnv.dbSessions],
  ]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

test("FreePi sessions persist in SQLite and return after a database backup restore", async () => {
  const token = "test.jwt.value";
  const connection = await saveFreePiConnection(token, {
    label: "FreePi Test",
    email: "freepi-test@example.com",
  });

  assert.equal(connection.provider, "freepi");
  assert.equal(fs.existsSync(legacySessionsDir), false);
  await updateProviderConnection(connection.id, {
    providerSpecificData: {
      ...connection.providerSpecificData,
      sessionFile: path.join(os.tmpdir(), "old-freepi-profile", "session.json"),
      sessionKey: "file:old-profile",
    },
  });
  assert.deepEqual((await listFreePiSessions()).map((session) => session.token), [token]);
  assert.equal(process.env.ROUTERMOD_FREEPI_DB_SESSIONS, `freepi-test=${token}`);

  const cleaned = await getProviderConnections({ provider: "freepi" });
  assert.equal(Object.hasOwn(cleaned[0].providerSpecificData, "sessionFile"), false);
  assert.equal(Object.hasOwn(cleaned[0].providerSpecificData, "sessionKey"), false);

  const backup = await exportDatabaseBuffer();
  await deleteProviderConnection(connection.id);
  assert.equal((await listFreePiSessions()).length, 0);

  await replaceDatabaseFromBuffer(backup);
  await refreshFreePiSessionEnvironment();

  const restored = await getProviderConnections({ provider: "freepi" });
  assert.equal(restored.length, 1);
  assert.equal(restored[0].accessToken, token);
  assert.equal(Object.hasOwn(restored[0].providerSpecificData || {}, "sessionFile"), false);
  assert.equal((await listFreePiSessions())[0].token, token);
  assert.equal(process.env.ROUTERMOD_FREEPI_DB_SESSIONS, `freepi-test=${token}`);
});
