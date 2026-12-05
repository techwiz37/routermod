# Payment System - Issues & Fixes Required

## ISSUE SUMMARY

### **PLAN STANDART (Standard)**

#### ✅ Already Working
- Token berkurang sesuai pemakaian
- Ada expiry date untuk token
- Topup tokens bersifat kumulatif

#### ❌ BUG: Tidak ada validasi untuk mencegah topup dengan plan PayG
**Location**: `/root/routermod/src/app/api/public/topup/invoices/route.js`, lines 106-116

**Current Code**:
```javascript
const pkg = await findActivePlan(body?.packageId);
if (!pkg) return json({ error: "Choose a valid token package.", code: "invalid_package" }, 400);
if (isReferralPlan(pkg)) {
  return json({ error: "That package is not available here.", code: "invalid_package" }, 400);
}
if (isPaygPlan(pkg) && (await paygTopupBlocked(record, key))) {
  return json({
    error: "Pay As You Go is only available once your token quota is used up. Use a token package while you still have tokens.",
    code: "payg_unavailable",
  }, 400);
}
```

**Problem**: 
- Ketika user plan=standard, dia BISA topup dengan PayG plan (tidak ada cek untuk ini)
- Seharusnya jika current plan adalah "standard", hanya bisa topup dengan plan "standard" juga
- Validasi `paygTopupBlocked` hanya memastikan token sudah habis, tapi tidak mencegah plan campur

**Fix**: 
- Tambahkan cek: jika `record.plan === 'standard'`, maka `pkg.planType` HARUS `'standard'` juga
- Jika user coba topup PayG saat plan masih standard, return error

---

#### ⚠️ BUG: Logika topup setelah token expired tidak correct
**Location**: `/root/routermod/src/lib/db/repos/topupRepo.js`, lines 169-202 (function `creditTopup`)

**Current Code**:
```javascript
function creditTopup(db, apiKey, tokens, validityDays, nowMs) {
  const validityMs = Math.max(1, Number(validityDays) || 30) * DAY_MS;
  const keyRow = db.get(
    `SELECT topupTokens, topupExpiresAt, expiresAt, tokenResetEnabled, tokenLimit,
            spendLimit, tokenCycleStart, createdAt, tokenLimitWindow
       FROM apiKeys WHERE key = ?`,
    [apiKey]
  );
  if (!keyRow) return null;
  const currentExpiry = parseMs(keyRow.topupExpiresAt) ?? 0;
  const stillActive = currentExpiry > nowMs;
  const baseTokens = stillActive ? Math.max(0, Number(keyRow.topupTokens) || 0) : 0;
  const unlimited = Number(tokens) === 0;
  const nextTokens = baseTokens + Math.max(0, Number(tokens) || 0);
  const nextExpiry = iso(Math.max(currentExpiry, nowMs) + validityMs);
  // ... rest of code
}
```

**Problem**:
- Ketika `topupExpiresAt` sudah lewat (past), `stillActive = false`
- Maka `baseTokens = 0` (token lama dihapus) ✓ BENAR
- Tapi logic tidak ada yang handle kasus ini secara eksplisit
- Seharusnya lebih jelas: **Jika token sudah expired, hapus semua topup tokens lama, mulai fresh dengan token baru**

**Current behavior**: 
- Sebenarnya sudah benar (baseTokens = 0 membuat token lama hangus)
- Tapi tidak ada dokumentasi dan edge case handling

**Fix**:
- Tambahkan explicit logic comment
- Pastikan `topupTokens` di-reset jika sudah expired (saat ini sudah implicit via baseTokens=0)
- Tambahkan transaction rollback jika ada error

---

### **PLAN PAYG (Pay As You Go)**

#### ✅ Already Working
- Cost deducted per request
- Tidak ada time-based expiry, hanya balance-based
- Balance bersifat kumulatif saat topup

#### ❌ BUG: Tidak ada validasi untuk mencegah topup dengan plan Standart
**Location**: `/root/routermod/src/app/api/public/topup/invoices/route.js`, lines 106-116

**Problem**: 
- Ketika user plan=payg, dia BISA topup dengan plan standart (tidak ada cek untuk ini)
- Seharusnya jika current plan adalah "payg", hanya bisa topup dengan plan "payg" juga
- Validasi `paygTopupBlocked` hanya memastikan token sudah habis, tapi tidak mencegah plan campur saat user sudah PayG

**Fix**:
- Tambahkan cek: jika `record.plan === 'payg'`, maka `pkg.planType` HARUS `'payg'` juga
- Jika user coba topup standard saat plan sudah payg, return error

---

#### ⚠️ BUG: Logika credit PayG balance tidak handle edge case
**Location**: `/root/routermod/src/lib/db/repos/topupRepo.js`, lines 157-167 (function `creditPaygBalance`)

**Current Code**:
```javascript
function creditPaygBalance(db, apiKey, balanceUsd) {
  const keyRow = db.get(`SELECT id FROM apiKeys WHERE key = ?`, [apiKey]);
  if (!keyRow) return null;
  const amount = Math.max(0, Number(balanceUsd) || 0);
  db.run(
    `UPDATE apiKeys SET plan = 'payg', balance = balance + ?, expiresAt = ?, tokenLimit = 0, topupTokens = 0, topupExpiresAt = NULL WHERE key = ?`,
    [amount, iso(Date.now() + PAYG_KEY_VALIDITY_DAYS * DAY_MS), apiKey]
  );
  const updated = db.get(`SELECT balance FROM apiKeys WHERE key = ?`, [apiKey]);
  return { plan: "payg", balanceUsd: Number(updated?.balance) || amount, keyExtendedTo: null };
}
```

**Problem**:
- Setiap kali topup PayG, `expiresAt` di-set ke `now + 3 days` (fix)
- Tapi ini bisa jadi issue jika user topup PayG lagi sebelum 3 hari expired
- Seharusnya jika key masih active (belum expired), extend dari waktu sebelumnya
- Contoh: Day 1 topup, expiresAt = Day 4. Day 2 topup lagi, seharusnya expiresAt = Day 5 (extend 3 hari dari day 2), bukan Day 5 (dari now)
  
**Current behavior**: Setiap topup akan set expiresAt = now + 3 hari (ini yang diinginkan atau tidak?)

**Check needed**: Apakah extension logic ini sudah sesuai requirement atau perlu diubah?

---

### **BUY KEY PAGE & INVOICE**

#### ⚠️ Nominal pembayaran harus dalam IDR
**Location**: `/root/routermod/src/app/buy-key/page.js`, line 564

**Current Code**:
```javascript
<span className="topup-pack-price">{rupiah(pkg.price)}</span>
```

**Check**: 
- Function `rupiah()` sudah digunakan untuk format IDR
- Perlu verifikasi bahwa `pkg.price` sudah dalam satuan Rp (bukan USD atau lainnya)
- Di `plansRepo.js` line 44-47, price disimpan sebagai integer

**Current behavior**: Price disimpan dalam satuan terendah (Rp). Contoh: 50000 Rp = 50000 (integer)

**Status**: Sudah benar ✓

---

#### ⚠️ Invoice amount display harus dalam IDR
**Location**: `/root/routermod/src/app/buy-key/page.js`, line 637

**Current Code**:
```javascript
<p className="topup-invoice-total">{rupiah(activeInvoice.amount)}</p>
```

**Status**: Sudah benar ✓

---

### **KEY ACCESS & TOKEN QUOTA**

#### ✓ Token expiry logic sudah ada
**Location**: `/root/routermod/src/sse/services/keyAccess.js`

```javascript
const expiry = record.effectiveExpiresAt || record.expiresAt;
if (expiry && Date.parse(expiry) <= Date.now()) return errorResponse(401, "Key expired");
```

**Status**: Sudah benar ✓

---

#### ⚠️ Topup token expiry logic perlu dipastikan
**Location**: Check ketika menghitung effective token limit

**Concern**: 
- Jika `topupExpiresAt` sudah lewat, apakah `topupTokens` benar-benar tidak dihitung?
- Perlu cek di `usageRepo.js` atau `keyAccess.js`

---

## REQUIRED FIXES (Priority Order)

### **Priority 1 - CRITICAL: Plan Mix Prevention**
- [ ] Prevent standard plan from topping up with PayG package
- [ ] Prevent PayG plan from topping up with standard package
- [ ] Location: `/root/routermod/src/app/api/public/topup/invoices/route.js`

### **Priority 2 - IMPORTANT: Token Expiry Handling**
- [ ] Verify topup tokens are cleared when expired (implicit in baseTokens=0)
- [ ] Add explicit documentation and edge case handling
- [ ] Location: `/root/routermod/src/lib/db/repos/topupRepo.js` function `creditTopup`

### **Priority 3 - IMPORTANT: PayG Extension Logic**
- [ ] Verify PayG key expiry extension logic is correct
- [ ] Should it extend from current expiry or from now?
- [ ] Location: `/root/routermod/src/lib/db/repos/topupRepo.js` function `creditPaygBalance`

### **Priority 4 - VERIFICATION: Invoice Display**
- [ ] Verify nominal display in IDR (should be already correct with `rupiah()` function)
- [ ] Check if prices are in correct currency units
- [ ] Location: `/root/routermod/src/app/buy-key/page.js` and `/root/routermod/src/app/dashboard-keys/topup/page.js`

---

## AFFECTED FILES TO MODIFY

1. `/root/routermod/src/app/api/public/topup/invoices/route.js` - Add plan type validation
2. `/root/routermod/src/lib/db/repos/topupRepo.js` - Improve token expiry & PayG extension logic
3. `/root/routermod/src/app/api/public/buy-key/invoices/route.js` - Add same plan type validation for key purchase topup

---
