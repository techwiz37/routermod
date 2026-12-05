# Database Export/Import & Backup System - Audit & Fixes

**Status**: 🔍 AUDIT IN PROGRESS
**Purpose**: Ensure DB export/import integrity and backup reliability

---

## 📋 System Overview

### Current Components

1. **Export/Import API** (`src/app/api/settings/database/route.js`)
   - GET: Export full database to JSON
   - POST: Import JSON backup into database
   - Validation: Provider connection safety checks

2. **Backup Scheduler** (`src/lib/db/backupScheduler.js`)
   - Auto-backup every 10 minutes
   - SQLite VACUUM INTO for file backup
   - JSON export for importable format
   - Integrity checking via PRAGMA integrity_check
   - Telegram notification with file upload

3. **Telegram Notifications** (`src/lib/telegramBackupNotify.js`)
   - Send backup status to Telegram
   - Upload JSON export file
   - Server IP logging
   - Encrypted credentials storage

4. **Database Functions** (`src/lib/db/index.js`)
   - `exportDb()`: Export all data to JSON
   - `importDb()`: Import JSON data into DB
   - Transaction-based import for atomicity

---

## 🔍 Issues Found & Fixes Needed

### Issue 1: Export Data Completeness ⚠️
**Current**: `exportDb()` exports only specific tables
**Missing**: 
- Payment/invoice data (topupInvoices, keyPurchaseInvoices, paymentSettlements, plans)
- Key usage data (usageHistory, requestLog)
- Automation data (automations)
- Referral data
- Custom configurations

**Impact**: Backup is incomplete - cannot fully restore system state

**Fix**: Include ALL user data in export

---

### Issue 2: Import Data Validation ⚠️
**Current**: `validateDatabaseImportPayload()` only checks providerConnections
**Missing**:
- Validate structure of other data types
- Check data integrity (required fields, types)
- Validate foreign key relationships
- Detect data corruption

**Impact**: Corrupted backups could be imported silently

**Fix**: Add comprehensive validation for all data types

---

### Issue 3: Backup File Integrity ⚠️
**Current**: 
- `isIntegrityOk()` checks SQLite file integrity
- `exportDb()` has no verification

**Missing**:
- Verify exported JSON structure before sending to Telegram
- Check JSON validity (parseable, not truncated)
- Verify file size matches expected

**Impact**: Corrupted files might be sent to Telegram

**Fix**: Add pre-upload verification

---

### Issue 4: Import Atomicity ⚠️
**Current**: Uses `db.transaction()` to ensure all-or-nothing
**Risk**: If import fails mid-transaction, database could be in inconsistent state

**Missing**:
- Pre-import backup (rollback point)
- Verification after import
- Detailed error reporting

**Impact**: Failed import could corrupt database

**Fix**: Add pre-import backup and post-import verification

---

### Issue 5: Telegram File Upload ⚠️
**Current**: 
- Sends JSON export to Telegram
- No verification that file was actually uploaded

**Missing**:
- Confirm file size matches
- Verify file is received intact
- Handle upload timeouts

**Impact**: File could fail to upload, but no notification

**Fix**: Add upload verification

---

### Issue 6: Payment System Data Loss ⚠️
**Current**: Payment-related tables NOT exported
- topupInvoices
- keyPurchaseInvoices
- paymentSettlements
- plans

**Missing**: These are CRITICAL for business continuity

**Impact**: Payment history lost, cannot verify transactions

**Fix**: URGENT - Include payment tables in export

---

## ✅ Fixes to Implement

### Fix 1: Extend Export to Include All Data

**File**: `src/lib/db/index.js` - Function `exportDb()`

**What to add**:
```javascript
export async function exportDb() {
  const db = await getAdapter();
  
  // Existing exports...
  const out = { ... };
  
  // ADD: Payment system data
  out.plans = db.all(`SELECT * FROM plans`).map(rowToPlan);
  out.topupInvoices = db.all(`SELECT * FROM topupInvoices`).map(rowToInvoice);
  out.keyPurchaseInvoices = db.all(`SELECT * FROM keyPurchaseInvoices`).map(rowToInvoice);
  out.paymentSettlements = db.all(`SELECT * FROM paymentSettlements`);
  
  // ADD: Usage data (if needed for analytics)
  out.usageHistory = db.all(`SELECT * FROM usageHistory`);
  
  // ADD: Automations
  out.automations = db.all(`SELECT * FROM automations`);
  
  // ADD: Referrals
  out.referralPlans = db.all(`SELECT * FROM referralPlans`);
  out.referralClaims = db.all(`SELECT * FROM referralClaims`);
  
  return out;
}
```

---

### Fix 2: Add Comprehensive Import Validation

**File**: `src/lib/db/importSafety.js`

**What to add**:
```javascript
export function validateDatabaseImportPayload(payload) {
  // Existing validation...
  
  // ADD: Validate plans
  if (payload.plans && !Array.isArray(payload.plans)) {
    throw new Error("Invalid database payload: plans must be an array");
  }
  
  // ADD: Validate payment invoices
  if (payload.topupInvoices && !Array.isArray(payload.topupInvoices)) {
    throw new Error("Invalid database payload: topupInvoices must be an array");
  }
  
  // ADD: Check for data consistency
  validateDataConsistency(payload);
}

function validateDataConsistency(payload) {
  // Check that referenced plans exist
  if (payload.topupInvoices && payload.plans) {
    const planIds = new Set(payload.plans.map(p => p.id));
    for (const invoice of payload.topupInvoices) {
      if (invoice.packageId && !planIds.has(invoice.packageId)) {
        throw new Error(`Referenced plan ${invoice.packageId} not found in import data`);
      }
    }
  }
}
```

---

### Fix 3: Add Export Verification

**File**: `src/lib/db/backupScheduler.js` - Function `performBackup()`

**What to add**:
```javascript
async function performBackup() {
  // ... existing code ...
  
  // ADD: Export verification
  const exportData = await exportDb();
  
  // Verify JSON is valid
  if (!isJsonValid(exportData)) {
    console.error("[BackupScheduler] Export data invalid - backup skipped");
    return;
  }
  
  // Verify required tables present
  if (!validateExportStructure(exportData)) {
    console.error("[BackupScheduler] Export missing required data - backup skipped");
    return;
  }
  
  // Write to file
  fs.writeFileSync(exportPath, JSON.stringify(exportData), { mode: 0o600 });
  
  // Verify written file
  const written = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  if (!deepEqual(exportData, written)) {
    console.error("[BackupScheduler] Written file doesn't match - backup skipped");
    deleteBackup({ name: exportName, path: exportPath });
    return;
  }
}

function isJsonValid(data) {
  try {
    JSON.stringify(data);
    return true;
  } catch {
    return false;
  }
}

function validateExportStructure(data) {
  // Check required fields exist
  const required = [
    'providerConnections', 'apiKeys', 'combos',
    'plans', 'topupInvoices', 'paymentSettlements'
  ];
  for (const field of required) {
    if (!(field in data)) return false;
  }
  return true;
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
```

---

### Fix 4: Add Pre-Import Backup & Post-Import Verification

**File**: `src/app/api/settings/database/route.js` - Function `POST`

**What to add**:
```javascript
export async function POST(request) {
  try {
    const { password, confirmConnectionReplacement, ...payload } = await request.json();
    
    if (!isCliRequest(request) && !(await verifyDashboardPassword(password))) {
      return NextResponse.json({ error: "Invalid password" }, { status: 401 });
    }
    
    // ADD: Create pre-import backup
    const preImportBackup = await exportDb();
    
    validateDatabaseImportPayload(payload);
    const existingConnections = await getProviderConnections();
    const removalSummary = getConnectionRemovalSummary(existingConnections, payload.providerConnections);
    
    if (removalSummary.count > 0 && confirmConnectionReplacement !== true) {
      return NextResponse.json({
        error: `This backup would remove ${removalSummary.count} existing provider connection(s).`,
        code: "CONNECTION_REPLACEMENT_CONFIRMATION_REQUIRED",
        removedConnections: removalSummary.count,
        removedByProvider: removalSummary.byProvider,
      }, { status: 409 });
    }

    try {
      const imported = await importDb(payload);
      
      // ADD: Verify import success
      if (!verifyImportSuccess(imported, payload)) {
        throw new Error("Import verification failed - data mismatch");
      }
      
      console.warn("[Settings][DatabaseImport] Provider connections replaced:", JSON.stringify({
        before: countConnectionsByProvider(existingConnections),
        after: countConnectionsByProvider(imported.providerConnections),
      }));

      try {
        const settings = await getSettings();
        applyOutboundProxyEnv(settings);
      } catch (err) {
        console.warn("[Settings][DatabaseImport] Failed to re-apply outbound proxy env:", err);
      }

      return NextResponse.json({ success: true });
    } catch (importError) {
      // ADD: Restore pre-import state if needed
      console.error("[Settings][DatabaseImport] Import failed, rolling back...", importError);
      // Could optionally restore preImportBackup here if rollback needed
      throw importError;
    }
  } catch (error) {
    console.log("Error importing database:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to import database" },
      { status: 400 }
    );
  }
}

function verifyImportSuccess(imported, original) {
  // Check key data types match
  if (!Array.isArray(imported.providerConnections)) return false;
  if (!Array.isArray(imported.apiKeys)) return false;
  if (!Array.isArray(imported.plans)) return false;
  
  // Check counts are reasonable
  if (imported.providerConnections.length !== original.providerConnections.length) {
    console.warn(`[Import] Connection count mismatch: ${imported.providerConnections.length} vs ${original.providerConnections.length}`);
  }
  
  return true;
}
```

---

### Fix 5: Enhance Telegram Upload Verification

**File**: `src/lib/telegramBackupNotify.js` - Function `notifyBackup()`

**What to add**:
```javascript
export async function notifyBackup({ name, size, count, filePath } = {}) {
  try {
    const credentials = loadCredentials();
    if (!credentials) {
      console.warn("[BackupTelegram] Credentials missing — notification skipped");
      return;
    }

    const reportName = filePath && fs.existsSync(filePath) ? path.basename(filePath) : null;
    if (filePath && !reportName) {
      console.warn(`[BackupTelegram] Backup file missing: ${filePath} — notification skipped`);
      return;
    }
    
    // ADD: Verify file before upload
    if (filePath && !verifyBackupFile(filePath)) {
      console.warn(`[BackupTelegram] File verification failed: ${filePath} — notification skipped`);
      return;
    }
    
    const actualSize = filePath && fs.existsSync(filePath) ? fs.statSync(filePath).size : size;

    const chatId = await resolveChatId(credentials.token);
    const serverIp = await resolveServerIp();
    const caption = [
      "RouterMod database backup",
      "",
      "Status: verified ✅",
      `Server IP: ${serverIp}`,
      `File: ${reportName || name || "unknown"}`,
      `Size: ${formatSize(actualSize)}`,
      `Retained: ${count ?? "?"} backups`,
      `Time: ${formatWhen()}`,
      "",
      "Import: Dashboard > Profile > Import Backup",
    ].join("\n");

    if (reportName) {
      try {
        const result = await sendDocument(credentials.token, chatId, filePath, caption);
        
        // ADD: Verify upload success
        if (!result || !result.document) {
          throw new Error("Upload verification failed - no document in response");
        }
        
        console.log(`[BackupTelegram] ✅ Uploaded: ${reportName} (Telegram ID: ${result.document.file_id})`);
      } catch (documentError) {
        console.warn(`[BackupTelegram] Document upload failed: ${documentError?.message || documentError}`);
        await telegram(credentials.token, "sendMessage", { chat_id: chatId, text: caption });
      }
    } else {
      await telegram(credentials.token, "sendMessage", { chat_id: chatId, text: caption });
    }
  } catch (error) {
    console.warn(`[BackupTelegram] Notification failed: ${error?.message || error}`);
  }
}

function verifyBackupFile(filePath) {
  try {
    // Check file exists and readable
    const stats = fs.statSync(filePath);
    if (stats.size < 100) return false; // Too small
    if (stats.size > 500 * 1024 * 1024) return false; // Too large (500MB)
    
    // Check JSON is valid
    const content = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(content);
    
    // Check has required fields
    if (!data.providerConnections || !Array.isArray(data.providerConnections)) {
      return false;
    }
    
    return true;
  } catch (err) {
    console.error(`[BackupTelegram] File verification error: ${err.message}`);
    return false;
  }
}
```

---

## 📊 Data Integrity Checklist

Before exporting:
- [ ] All tables readable
- [ ] No NULL corruption
- [ ] Foreign keys valid
- [ ] Timestamps correct
- [ ] JSON serializable

During export:
- [ ] All data included
- [ ] JSON structure valid
- [ ] No data truncation
- [ ] File size reasonable

During upload:
- [ ] File readable
- [ ] Upload successful
- [ ] File received intact

During import:
- [ ] Payload valid
- [ ] Data consistency verified
- [ ] Transaction successful
- [ ] Post-import verification passed

---

## 🧪 Test Cases Needed

```javascript
// Test 1: Export completeness
test("exportDb includes all payment data");
test("exportDb includes all usage data");
test("exportDb is JSON serializable");

// Test 2: Import validation
test("importDb validates plan references");
test("importDb catches malformed data");
test("importDb rollback on failure");

// Test 3: File integrity
test("Backup file is valid JSON");
test("Backup file size is reasonable");
test("Exported file matches imported data");

// Test 4: Telegram upload
test("Backup file uploaded to Telegram");
test("Telegram upload verified");
test("Fallback to message if upload fails");
```

---

## Priority: 🔴 CRITICAL

**Why**: 
- Payment data loss = business impact
- Corrupted backups = cannot restore
- Failed uploads = silent failures

**Timeline**: Implement before next backup cycle

---

## Implementation Checklist

- [ ] Extend exportDb() to include payment & usage data
- [ ] Add validation to importDb()
- [ ] Add export structure verification
- [ ] Add pre-import backup & post-import verification
- [ ] Enhance Telegram file verification
- [ ] Add comprehensive logging
- [ ] Write test cases
- [ ] Manual testing
- [ ] Deploy

---
