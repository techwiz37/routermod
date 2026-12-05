# Payment System - Visual Flowcharts & Diagrams

## 1. Standard Plan Topup Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                    USER INITIATES TOPUP                         │
│                   (Standard Plan Key)                           │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│          API: /api/public/topup/invoices (POST)                 │
│                                                                 │
│  1. Validate API key is active                                 │
│  2. Get current key record (plan, topupTokens, topupExpiresAt) │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
                    ┌────────────────┐
                    │  Plan type     │
                    │  check         │
                    └────────┬───────┘
                             │
                ┌────────────┴────────────┐
                │                         │
                ▼                         ▼
        ┌───────────────┐         ┌──────────────┐
        │  NOT MATCH    │         │  MATCH ✓     │
        │  (PAYG pkg)   │         │  (Standard)  │
        │               │         │              │
        │  ❌ ERROR     │         │  ✅ CONTINUE │
        │ "plan_type_   │         │              │
        │  mismatch"    │         └────────┬─────┘
        └───────────────┘                  │
                                           ▼
                    ┌─────────────────────────────────┐
                    │  Create invoice with package    │
                    │  - amount: pkg.price (IDR)      │
                    │  - tokens: pkg.tokens           │
                    │  - validityDays: pkg.validityDays
                    │  - status: 'pending'            │
                    │  - expiresAt: now + 20 mins     │
                    └─────────────────┬───────────────┘
                                      │
                                      ▼
                    ┌─────────────────────────────────┐
                    │  Return QRIS QR code for payment│
                    └─────────────────┬───────────────┘
                                      │
                    ┌─────────────────┴────────────────┐
                    │                                  │
                    ▼                                  ▼
        ┌───────────────────┐            ┌──────────────────────┐
        │  USER PAYS QRIS   │            │ PAYMENT EXPIRES      │
        │  (20 minutes)     │            │ (after 20 mins)      │
        └─────────┬─────────┘            │                      │
                  │                      │  invoice.status =    │
                  ▼                      │  'expired'           │
        ┌───────────────────┐            └──────────────────────┘
        │ Payment matched   │
        │ invoice.status =  │
        │ 'paid'            │
        └─────────┬─────────┘
                  │
                  ▼
        ┌──────────────────────────────────────┐
        │  SETTLEMENT: creditTopup()           │
        │                                      │
        │  currentExpiry = topupExpiresAt      │
        │  stillActive = currentExpiry > now?  │
        │                                      │
        │  IF stillActive:                     │
        │    baseTokens = topupTokens (keep)   │
        │  ELSE:                               │
        │    baseTokens = 0 (discard expired)  │
        │                                      │
        │  nextTokens = baseTokens + newTokens │
        │  nextExpiry = max(currentExpiry, now)│
        │              + validityDays * DAY_MS │
        │                                      │
        │  UPDATE apiKeys SET:                 │
        │    topupTokens = nextTokens          │
        │    topupExpiresAt = nextExpiry       │
        └──────────────────────────────────────┘
                  │
                  ▼
        ┌──────────────────────────────────────┐
        │  ✅ TOKENS CREDITED                  │
        │                                      │
        │  User can now make API requests      │
        │  Token usage deducted from           │
        │  topupTokens (or tokenLimit)         │
        └──────────────────────────────────────┘
```

---

## 2. PayG Plan Topup Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                    USER INITIATES TOPUP                         │
│                   (PayG Plan Key)                               │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│          API: /api/public/topup/invoices (POST)                 │
│                                                                 │
│  1. Validate API key is active                                 │
│  2. Get current key record (plan, balance)                     │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
                    ┌────────────────┐
                    │  Plan type     │
                    │  check         │
                    └────────┬───────┘
                             │
                ┌────────────┴────────────┐
                │                         │
                ▼                         ▼
        ┌───────────────┐         ┌──────────────┐
        │  NOT MATCH    │         │  MATCH ✓     │
        │  (Std pkg)    │         │  (PayG)      │
        │               │         │              │
        │  ❌ ERROR     │         │  ✅ CONTINUE │
        │ "plan_type_   │         │              │
        │  mismatch"    │         └────────┬─────┘
        └───────────────┘                  │
                                           ▼
                    ┌─────────────────────────────────┐
                    │  Create invoice with package    │
                    │  - amount: pkg.price (IDR)      │
                    │  - balanceUsd: pkg.balanceUsd   │
                    │  - status: 'pending'            │
                    │  - expiresAt: now + 20 mins     │
                    └─────────────────┬───────────────┘
                                      │
                                      ▼
                    ┌─────────────────────────────────┐
                    │  Return QRIS QR code for payment│
                    └─────────────────┬───────────────┘
                                      │
                    ┌─────────────────┴────────────────┐
                    │                                  │
                    ▼                                  ▼
        ┌───────────────────┐            ┌──────────────────────┐
        │  USER PAYS QRIS   │            │ PAYMENT EXPIRES      │
        │  (20 minutes)     │            │ (after 20 mins)      │
        └─────────┬─────────┘            │                      │
                  │                      │  invoice.status =    │
                  ▼                      │  'expired'           │
        ┌───────────────────┐            └──────────────────────┘
        │ Payment matched   │
        │ invoice.status =  │
        │ 'paid'            │
        └─────────┬─────────┘
                  │
                  ▼
        ┌──────────────────────────────────────┐
        │  SETTLEMENT: creditPaygBalance()     │
        │                                      │
        │  keyExpiryMs = expiresAt             │
        │  keyStillActive = keyExpiryMs > now? │
        │                                      │
        │  IF keyStillActive:                  │
        │    nextExpiryMs =                    │
        │      max(keyExpiryMs, now) +         │
        │      3 * DAY_MS                      │
        │      (extend from active expiry)     │
        │  ELSE:                               │
        │    nextExpiryMs =                    │
        │      now + 3 * DAY_MS                │
        │      (fresh 3-day period)            │
        │                                      │
        │  UPDATE apiKeys SET:                 │
        │    plan = 'payg'                     │
        │    balance = balance + newBalance    │
        │    expiresAt = nextExpiryMs          │
        │    tokenLimit = 0                    │
        │    topupTokens = 0                   │
        │    topupExpiresAt = NULL             │
        └──────────────────────────────────────┘
                  │
                  ▼
        ┌──────────────────────────────────────┐
        │  ✅ BALANCE CREDITED                 │
        │                                      │
        │  User can now make API requests      │
        │  Request cost deducted from balance  │
        │  (per-request cost calculation)      │
        └──────────────────────────────────────┘
```

---

## 3. Plan Type Validation Logic

```
                    ┌──────────────────────────┐
                    │  POST /api/topup         │
                    │  (create invoice)        │
                    └──────────────┬───────────┘
                                   │
                                   ▼
                    ┌──────────────────────────┐
                    │  Get current key record  │
                    │  record.plan = ?         │
                    └──────────────┬───────────┘
                                   │
                                   ▼
                    ┌──────────────────────────┐
                    │  Get package to topup    │
                    │  pkg.planType = ?        │
                    └──────────────┬───────────┘
                                   │
                                   ▼
        ┌──────────────────────────────────────┐
        │  Determine current plan type:        │
        │  currentPlanType =                   │
        │    record.plan === "payg" ?          │
        │      "payg" : "standard"             │
        └──────────────────┬───────────────────┘
                           │
                           ▼
        ┌──────────────────────────────────────┐
        │  Determine topup plan type:          │
        │  topupPlanType = pkg.planType        │
        └──────────────────┬───────────────────┘
                           │
                           ▼
        ┌──────────────────────────────────────┐
        │  VALIDATION:                         │
        │  if (currentPlanType !==             │
        │      topupPlanType)                  │
        └──────────────────┬───────────────────┘
                           │
            ┌──────────────┴──────────────┐
            │                             │
            ▼                             ▼
    ┌──────────────────┐         ┌───────────────────┐
    │  TYPES MATCH ✓   │         │  TYPES MISMATCH ✗ │
    │                  │         │                   │
    │  Continue to     │         │  Return error 400 │
    │  invoice creation│         │                   │
    │                  │         │  code:            │
    │                  │         │  "plan_type_mix"  │
    │                  │         │                   │
    └──────────────────┘         │  error message:   │
                                 │  - If current is  │
                                 │    standard:      │
                                 │    "Your key uses │
                                 │    standard plan  │
                                 │    with tokens... │
                                 │    continue using │
                                 │    standard pkgs" │
                                 │                   │
                                 │  - If current is  │
                                 │    payg:          │
                                 │    "Your key uses │
                                 │    PayG with      │
                                 │    balance. Only  │
                                 │    PayG packages" │
                                 │                   │
                                 └───────────────────┘
```

---

## 4. Token Expiry State Machine

```
┌─────────────────────────────────────────────────────────────┐
│               STANDARD PLAN TOKEN LIFECYCLE                 │
└─────────────────────────────────────────────────────────────┘

                    ┌──────────────────┐
                    │  TOPUP CREATED   │
                    │  topupTokens: 100│
                    │  expiresAt: Day5 │
                    └────────┬─────────┘
                             │
         ┌───────────────────┴──────────────────┐
         │                                      │
         ▼                                      ▼
    ┌─────────────┐                    ┌──────────────┐
    │ Day 1-4:    │                    │ Day 5+:      │
    │ ACTIVE      │◄───────────────────│ EXPIRED      │
    │ topupTokens │  topupExpiresAt    │ topupTokens  │
    │ used in     │  reaches now       │ = 0 (hangus) │
    │ requests    │                    │              │
    └─────────────┘                    └──────────────┘
         │                                      ▲
         │            ┌──────────────────────────┘
         │            │
         │        IF TOPUP AGAIN:
         │        baseTokens = 0
         │        (expired tokens discarded)
         │
    BEFORE DAY 5:
    IF TOPUP AGAIN:
    baseTokens = 100 (keep existing)
    nextTokens = 100 + 50 = 150 ✓
    nextExpiry = Day5 + 30 = Day35
    (extend from active expiry)
         │
         ▼
    ┌─────────────────┐
    │ NEW STATE:      │
    │ topupTokens: 150│
    │ expiresAt: Day35│
    └─────────────────┘


┌─────────────────────────────────────────────────────────────┐
│                 PAYG PLAN BALANCE LIFECYCLE                 │
└─────────────────────────────────────────────────────────────┘

                 ┌──────────────────┐
                 │  PAYG CREATED    │
                 │  balance: $10    │
                 │  expiresAt: Day4 │
                 └────────┬─────────┘
                          │
        ┌─────────────────┴──────────────────┐
        │                                    │
        ▼                                    ▼
   ┌──────────────┐               ┌────────────────┐
   │ Day 1-3:     │               │ Day 4+:        │
   │ ACTIVE       │◄──────────────│ EXPIRED        │
   │ balance > 0  │  expiresAt    │ cannot use     │
   │ costs        │  reaches now  │ balance        │
   │ deducted     │               │ must topup     │
   └──────────────┘               └────────────────┘
        │                                 ▲
        │                                 │
   BEFORE DAY 4:                  AFTER DAY 4:
   IF TOPUP PAYG:                 IF TOPUP PAYG:
   balance += $5 ✓                balance += $5 ✓
   expiresAt =                    expiresAt =
   Day4 + 3 days = Day7           Day4 + 3 = Day7
   (extend from active)           (fresh period)
        │
        ▼
   ┌─────────────┐
   │ balance: $15│
   │ expiresAt:  │
   │ Day7 or Day7│
   └─────────────┘
```

---

## 5. Request Processing - Token vs PayG

```
┌────────────────────────────────────────────────────┐
│          USER MAKES API REQUEST                    │
│  (e.g., POST /api/v1/chat/completions)            │
└────────────────┬─────────────────────────────────┘
                 │
                 ▼
┌────────────────────────────────────────────────────┐
│    CHECK 1: Is key active?                         │
│    if (expiresAt <= now) → 401 Unauthorized       │
└────────────────┬─────────────────────────────────┘
                 │ ✓ Active
                 ▼
┌────────────────────────────────────────────────────┐
│    CHECK 2: Get key plan type                      │
│    plan = "standard" or "payg"?                    │
└────────────────┬─────────────────────────────────┘
                 │
     ┌───────────┴───────────┐
     │                       │
     ▼                       ▼
   STANDARD             PAYG
   ┌──────────────┐    ┌──────────────┐
   │ CHECK 3a:    │    │ CHECK 3b:    │
   │ Token Quota  │    │ USD Balance  │
   │              │    │              │
   │ effectiveLimit=│   │ balance > 0? │
   │ topupTokens +│   │              │
   │ tokenLimit   │    │              │
   │              │    │              │
   │ if used >=   │    │ ❌ NO:       │
   │ limit →      │    │ 402 Payment  │
   │ 402 Payment  │    │ Required     │
   │ Required     │    │              │
   └──────┬───────┘    └──────┬───────┘
          │ ✓OK               │ ✓OK
          │                   │
          ▼                   ▼
   ┌──────────────┐    ┌──────────────┐
   │ Process req  │    │ Process req  │
   │              │    │              │
   │ Deduct tokens│    │ Calculate    │
   │ from quota   │    │ request cost │
   │              │    │              │
   │ Deduct from: │    │ Deduct cost  │
   │ 1. topupTok  │    │ from balance │
   │ 2. tokenLim  │    │              │
   └──────┬───────┘    └──────┬───────┘
          │                   │
          ▼                   ▼
   ┌──────────────┐    ┌──────────────┐
   │ ✅ Response  │    │ ✅ Response  │
   │ 200 OK       │    │ 200 OK       │
   │ with result  │    │ with result  │
   │              │    │              │
   │ Token usage  │    │ Balance -=   │
   │ logged to DB │    │ cost         │
   │              │    │              │
   │ Next req:    │    │ Next req:    │
   │ remaining=   │    │ remaining=   │
   │ limit-used   │    │ balance      │
   └──────────────┘    └──────────────┘
```

---

## 6. Error Response Codes

```
┌─────────────────────────────────────────────────────────┐
│          TOPUP API - ERROR RESPONSES                    │
└─────────────────────────────────────────────────────────┘

POST /api/public/topup/invoices
├─ 400 Bad Request
│  ├─ code: "invalid_package"
│  │  └─ Package not found or not active
│  │
│  ├─ code: "plan_type_mismatch" ⭐ NEW
│  │  ├─ Standard key trying PayG package
│  │  └─ PayG key trying standard package
│  │
│  ├─ code: "payg_unavailable"
│  │  └─ Token quota not exhausted yet
│  │
│  └─ code: "qris_not_configured"
│     └─ Payment system not configured
│
├─ 401 Unauthorized
│  ├─ Key session invalid
│  └─ Key not active
│
├─ 409 Conflict
│  ├─ Pending invoice exists
│  └─ QRIS not configured
│
└─ 500 Server Error
   └─ Internal error


POST /api/public/topup/sync
├─ 401 Unauthorized
│  └─ Key session invalid
│
├─ 200 OK
│  ├─ synced: true  → Payment matched & credited
│  │  └─ settled: N (number of invoices settled)
│  │
│  ├─ synced: false → Not synced (reason provided)
│  │  ├─ reason: "not_connected" → GoPay not connected
│  │  ├─ reason: "throttled" → Synced too recently
│  │  └─ reason: "error" → GoPay error
│  │
│  └─ invoices: [] → List of all invoices
│
└─ 500 Server Error
   └─ Internal error
```

---

## 7. Database State Changes

```
┌──────────────────────────────────────────────────────────┐
│          apiKeys TABLE - Standard Plan Update            │
└──────────────────────────────────────────────────────────┘

BEFORE TOPUP:
├─ key: "sk_xxx..."
├─ plan: "standard"
├─ tokenLimit: 1000
├─ topupTokens: 50 ⬅ Previous topup
├─ topupExpiresAt: "2026-12-05T10:00:00Z" (expired)
├─ expiresAt: "2026-12-15T10:00:00Z"
└─ balance: 0

AFTER TOPUP (token already expired):
├─ key: "sk_xxx..."
├─ plan: "standard"
├─ tokenLimit: 1000
├─ topupTokens: 100 ⬅ Fresh tokens (old 50 discarded)
├─ topupExpiresAt: "2026-12-20T10:00:00Z" ⬅ New expiry
├─ expiresAt: "2026-12-20T10:00:00Z" ⬅ Key extended
└─ balance: 0


┌──────────────────────────────────────────────────────────┐
│          apiKeys TABLE - PayG Plan Update               │
└──────────────────────────────────────────────────────────┘

BEFORE TOPUP:
├─ key: "sk_yyy..."
├─ plan: "payg"
├─ tokenLimit: 0
├─ topupTokens: 0
├─ topupExpiresAt: NULL
├─ expiresAt: "2026-12-05T10:00:00Z" (expired)
└─ balance: 5.50

AFTER TOPUP (key expired):
├─ key: "sk_yyy..."
├─ plan: "payg"
├─ tokenLimit: 0
├─ topupTokens: 0
├─ topupExpiresAt: NULL
├─ expiresAt: "2026-12-08T10:00:00Z" ⬅ Fresh 3 days
└─ balance: 15.50 ⬅ Cumulative ($5.50 + $10)
```

---
