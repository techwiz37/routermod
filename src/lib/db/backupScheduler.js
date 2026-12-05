import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKUPS_DIR, DATA_FILE, ensureDirs } from "./paths.js";
import { getAdapter } from "./driver.js";
import { notifyBackup } from "../telegramBackupNotify.js";

const BACKUP_INTERVAL_MS = 10 * 60 * 1000;
const MAX_BACKUPS = 1;
const MIN_VALID_SIZE = 1024;
const BACKUP_PREFIX = "auto-backup";

let backupTimer = null;
let isBackupInProgress = false;

function getAutoBackupDir() {
  ensureDirs();
  return path.join(BACKUPS_DIR, "auto");
}

function getAutoBackups() {
  const autoDir = getAutoBackupDir();
  if (!fs.existsSync(autoDir)) return [];

  return fs
    .readdirSync(autoDir)
    .filter((f) => f.startsWith(BACKUP_PREFIX) && f.endsWith(".sqlite"))
    .map((f) => {
      const full = path.join(autoDir, f);
      let size = 0;
      let time = 0;
      try {
        size = fs.statSync(full).size;
        time = parseInt(f.match(/(\d+)\.sqlite$/)?.[1] || "0");
      } catch {}
      return { name: f, path: full, size, time };
    })
    .sort((a, b) => b.time - a.time);
}

function getAutoExports() {
  const autoDir = getAutoBackupDir();
  if (!fs.existsSync(autoDir)) return [];

  return fs
    .readdirSync(autoDir)
    .filter((f) => f.startsWith(BACKUP_PREFIX) && f.endsWith(".json"))
    .map((f) => {
      const full = path.join(autoDir, f);
      let size = 0;
      let time = 0;
      try {
        size = fs.statSync(full).size;
        time = parseInt(f.match(/(\d+)\.json$/)?.[1] || "0");
      } catch {}
      return { name: f, path: full, size, time };
    })
    .sort((a, b) => b.time - a.time);
}

function deleteBackup(backup) {
  try {
    fs.unlinkSync(backup.path);
  } catch (err) {
    console.error(`[BackupScheduler] Failed to delete ${backup.name}:`, err.message);
  }
}

function isIntegrityOk(filePath) {
  try {
    const db = new DatabaseSync(filePath, { readOnly: true });
    try {
      const row = db.prepare("PRAGMA integrity_check").get();
      return row?.integrity_check === "ok";
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

function pruneAutoBackups() {
  const all = getAutoBackups();
  const good = [];

  for (const b of all) {
    if (b.size < MIN_VALID_SIZE || !isIntegrityOk(b.path)) deleteBackup(b);
    else good.push(b);
  }

  for (const old of good.slice(MAX_BACKUPS)) deleteBackup(old);

  for (const old of getAutoExports().slice(MAX_BACKUPS)) deleteBackup(old);
}

async function performBackup() {
  if (isBackupInProgress) return;

  isBackupInProgress = true;

  try {
    const autoDir = getAutoBackupDir();
    fs.mkdirSync(autoDir, { recursive: true });

    const adapter = await getAdapter();
    const live = adapter.get("PRAGMA integrity_check");
    if (live?.integrity_check !== "ok") {
      console.error(`[BackupScheduler] Skipped backup: live database is corrupted (${live?.integrity_check || "unknown"})`);
      pruneAutoBackups();
      return;
    }

    pruneAutoBackups();

    const timestamp = Date.now();
    const backupName = `${BACKUP_PREFIX}-${timestamp}.sqlite`;
    const backupPath = path.join(autoDir, backupName);

    const escaped = backupPath.replace(/'/g, "''");
    adapter.exec(`VACUUM INTO '${escaped}'`);

    const size = fs.existsSync(backupPath) ? fs.statSync(backupPath).size : 0;
    if (size < MIN_VALID_SIZE || !isIntegrityOk(backupPath)) {
      deleteBackup({ name: backupName, path: backupPath });
      console.error("[BackupScheduler] Skipped invalid backup (failed integrity check)");
      return;
    }

    pruneAutoBackups();

    const count = getAutoBackups().length;
    console.log(`[BackupScheduler] Backup verified: ${backupName} (${(size / 1024 / 1024).toFixed(1)}MB, ${count}/${MAX_BACKUPS} backups)`);

    const { exportDb } = await import("./index.js");
    const exportData = await exportDb();
    
    // Verify export data before saving
    if (!isExportValid(exportData)) {
      console.error("[BackupScheduler] Export validation failed - backup skipped");
      return;
    }

    const exportName = `${BACKUP_PREFIX}-${timestamp}.json`;
    const exportPath = path.join(autoDir, exportName);
    fs.writeFileSync(exportPath, JSON.stringify(exportData), { mode: 0o600 });
    
    // Verify written file matches exported data
    try {
      const written = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
      if (!deepEqual(exportData, written)) {
        console.error("[BackupScheduler] Written file verification failed - backup skipped");
        deleteBackup({ name: exportName, path: exportPath });
        return;
      }
    } catch (err) {
      console.error("[BackupScheduler] Export file verification failed:", err.message);
      deleteBackup({ name: exportName, path: exportPath });
      return;
    }
    
    const exportSize = fs.statSync(exportPath).size;
    pruneAutoBackups();
    const exportCount = getAutoExports().length;
    console.log(`[BackupScheduler] Importable export ready: ${exportName} (${(exportSize / 1024 / 1024).toFixed(2)}MB, ${exportCount}/${MAX_BACKUPS} files)`);

    await notifyBackup({ name: exportName, size: exportSize, count: exportCount, filePath: exportPath });
  } catch (err) {
    console.error("[BackupScheduler] Backup failed:", err.message);
  } finally {
    isBackupInProgress = false;
  }
}

function isExportValid(data) {
  try {
    // Check required fields exist
    if (!Array.isArray(data.providerConnections)) return false;
    if (!Array.isArray(data.apiKeys)) return false;
    if (!Array.isArray(data.combos)) return false;
    
    // Check payment data (critical)
    if (!Array.isArray(data.plans)) return false;
    if (!Array.isArray(data.topupInvoices)) return false;
    if (!Array.isArray(data.keyPurchaseInvoices)) return false;
    if (!Array.isArray(data.paymentSettlements)) return false;
    
    // Try to serialize
    JSON.stringify(data);
    return true;
  } catch (err) {
    console.error("[BackupScheduler] Export validation error:", err.message);
    return false;
  }
}

function deepEqual(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function startBackupScheduler() {
  if (backupTimer) return;

  console.log(`[BackupScheduler] Started (interval: ${BACKUP_INTERVAL_MS / 60000} min, keep: ${MAX_BACKUPS})`);
  performBackup();

  backupTimer = setInterval(() => {
    performBackup();
  }, BACKUP_INTERVAL_MS);
}

export function stopBackupScheduler() {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
    console.log("[BackupScheduler] Stopped");
  }
}

export function getBackupList() {
  return getAutoBackups()
    .filter((b) => b.size >= MIN_VALID_SIZE && isIntegrityOk(b.path))
    .map((b) => ({
      name: b.name,
      size: b.size,
      createdAt: new Date(b.time).toISOString(),
    }));
}

export async function restoreBackup(backupName) {
  const autoDir = getAutoBackupDir();
  const backupPath = path.join(autoDir, backupName);

  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup not found: ${backupName}`);
  }
  if (!isIntegrityOk(backupPath)) {
    throw new Error(`Backup is corrupted: ${backupName}`);
  }

  try {
    const timestamp = Date.now();
    const restoreDir = path.join(BACKUPS_DIR, "restored");
    fs.mkdirSync(restoreDir, { recursive: true });

    const restoredPath = path.join(restoreDir, `restored-${timestamp}.sqlite`);
    fs.copyFileSync(DATA_FILE, restoredPath);
    fs.copyFileSync(backupPath, DATA_FILE);

    for (const suffix of ["-wal", "-shm"]) {
      try { fs.unlinkSync(`${DATA_FILE}${suffix}`); } catch {}
    }

    console.log(`[BackupScheduler] Restored from ${backupName} (previous DB: ${restoredPath})`);
    return { success: true, restored: DATA_FILE, previous: restoredPath };
  } catch (err) {
    throw new Error(`Restore failed: ${err.message}`);
  }
}
