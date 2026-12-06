import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ensureDirs, DATA_FILE } from "./paths.js";
import { stripNullBytes } from "./helpers/nullBytes.js";
import { startBackupScheduler } from "./backupScheduler.js";

// Next.js runs this module inside every page-data worker during a build. Backup
// jobs there would copy the live DB several times in parallel, so only start
// them in a real serving process.
const BUILD_PHASES = new Set(["phase-production-build", "phase-export", "phase-static"]);
const isBuildPhase = BUILD_PHASES.has(process.env.NEXT_PHASE);

if (!global._dbAdapter) global._dbAdapter = { instance: null, initPromise: null, logged: false, replacing: null };
const state = global._dbAdapter;
if (!("replacing" in state)) state.replacing = null;

async function tryBunSqlite() {
  if (!process.versions.bun) return null;
  try {
    const { createBunSqliteAdapter } = await import("./adapters/bunSqliteAdapter.js");
    return await createBunSqliteAdapter(DATA_FILE);
  } catch (e) {
    console.warn(`[DB] bun:sqlite unavailable: ${e.message}`);
    return null;
  }
}

async function tryBetterSqlite() {
  if (process.versions.bun) return null;
  const [nodeMajor] = process.versions.node.split(".").map(Number);
  if (nodeMajor >= 24) return null;
  try {
    const { createBetterSqliteAdapter } = await import("./adapters/betterSqliteAdapter.js");
    return createBetterSqliteAdapter(DATA_FILE);
  } catch (e) {
    console.warn(`[DB] better-sqlite3 unavailable: ${e.message}`);
    return null;
  }
}

async function tryNodeSqlite() {
  if (process.versions.bun) return null;
  const [maj, min] = process.versions.node.split(".").map(Number);
  if (maj < 22 || (maj === 22 && min < 5)) return null;
  try {
    const { createNodeSqliteAdapter } = await import("./adapters/nodeSqliteAdapter.js");
    return await createNodeSqliteAdapter(DATA_FILE);
  } catch (e) {
    console.warn(`[DB] node:sqlite unavailable: ${e.message}`);
    return null;
  }
}

async function trySqlJs() {
  try {
    const { createSqlJsAdapter } = await import("./adapters/sqljsAdapter.js");
    return await createSqlJsAdapter(DATA_FILE);
  } catch (e) {
    console.warn(`[DB] sql.js unavailable: ${e.message}`);
    return null;
  }
}

function withNullByteSafeParams(adapter) {
  const clean = (params) => (Array.isArray(params) ? params.map(stripNullBytes) : params);
  return {
    ...adapter,
    run: (sql, params = []) => adapter.run(sql, clean(params)),
    get: (sql, params = []) => adapter.get(sql, clean(params)),
    all: (sql, params = []) => adapter.all(sql, clean(params)),
  };
}

async function initAdapter() {
  ensureDirs();
  let adapter = await tryBunSqlite();
  if (!adapter) adapter = await tryBetterSqlite();
  if (!adapter) adapter = await tryNodeSqlite();
  if (!adapter) adapter = await trySqlJs();
  if (!adapter) throw new Error("[DB] No SQLite driver available (bun/better/node/sql.js all failed)");

  adapter = withNullByteSafeParams(adapter);

  if (!state.logged && !isBuildPhase) {
    console.log(`[DB] Driver: ${adapter.driver} | file: ${DATA_FILE}`);
    state.logged = true;
  }

  try {
    const { runMigrationOnce } = await import("./migrate.js");
    await runMigrationOnce(adapter);
    if (!isBuildPhase) startBackupScheduler();
    return adapter;
  } catch (error) {
    try {
      await adapter.close?.();
    } catch (closeError) {
      console.error("[DB] Failed to close adapter after initialization error:", closeError);
    }
    throw error;
  }
}

function initializeAdapter() {
  if (state.instance) return state.instance;
  if (!state.initPromise) {
    state.initPromise = initAdapter()
      .then((a) => { state.instance = a; return a; })
      .catch((error) => {
        state.initPromise = null;
        throw error;
      });
  }
  return state.initPromise;
}

async function snapshotAdapter(adapter) {
  if (adapter.driver === "sql.js") return Buffer.from(adapter.raw.export());

  const snapshotPath = `${DATA_FILE}.snapshot-${randomUUID()}`;
  const escaped = snapshotPath.replace(/'/g, "''");
  try {
    adapter.checkpoint?.();
    adapter.exec(`VACUUM INTO '${escaped}'`);
    return fs.readFileSync(snapshotPath);
  } finally {
    fs.rmSync(snapshotPath, { force: true });
  }
}

export async function exportDatabaseBuffer() {
  ensureDirs();
  const adapter = await getAdapter();
  return snapshotAdapter(adapter);
}

export async function replaceDatabaseFromBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) {
    throw new TypeError("SQLite backup must be a byte buffer");
  }

  if (state.replacing) await state.replacing;

  const operation = (async () => {
    ensureDirs();
    const token = randomUUID();
    const stagedPath = `${DATA_FILE}.incoming-${token}`;
    const backupPath = path.join(path.dirname(DATA_FILE), "backups", `before-import-${Date.now()}-${token.slice(0, 8)}.sqlite`);
    let adapter;
    let closed = false;
    let backupCreated = false;

    try {
      fs.writeFileSync(stagedPath, buffer, { flag: "wx", mode: 0o600 });
      adapter = await initializeAdapter();
      const previousDatabase = await snapshotAdapter(adapter);
      fs.writeFileSync(backupPath, previousDatabase, { flag: "wx", mode: 0o600 });
      backupCreated = true;

      try {
        await adapter.close?.();
      } finally {
        closed = true;
        state.instance = null;
        state.initPromise = null;
      }

      for (const suffix of ["-wal", "-shm"]) fs.rmSync(`${DATA_FILE}${suffix}`, { force: true });
      fs.rmSync(DATA_FILE, { force: true });
      fs.renameSync(stagedPath, DATA_FILE);
      await initializeAdapter();
      console.info(`[DB] SQLite backup imported; previous database saved to ${backupPath}`);
      return { backupPath };
    } catch (error) {
      if (closed && backupCreated) {
        state.instance = null;
        state.initPromise = null;
        fs.rmSync(DATA_FILE, { force: true });
        for (const suffix of ["-wal", "-shm"]) fs.rmSync(`${DATA_FILE}${suffix}`, { force: true });
        fs.copyFileSync(backupPath, DATA_FILE);
        try {
          await initializeAdapter();
        } catch (restoreError) {
          throw new AggregateError([error, restoreError], "SQLite import failed and the previous database could not be reopened");
        }
      }
      throw error;
    } finally {
      fs.rmSync(stagedPath, { force: true });
    }
  })();

  state.replacing = operation;
  try {
    return await operation;
  } finally {
    if (state.replacing === operation) state.replacing = null;
  }
}

export async function getAdapter() {
  if (state.replacing) await state.replacing;
  return initializeAdapter();
}

export function getAdapterSync() {
  if (!state.instance) throw new Error("[DB] adapter not initialized — await getAdapter() first");
  return state.instance;
}
