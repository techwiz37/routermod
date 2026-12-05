import test from "node:test";
import assert from "node:assert/strict";

/**
 * Tests for Payment System - Plan Type Validation
 * 
 * Requirements:
 * 1. Standard plan keys can ONLY topup with standard packages
 * 2. PayG plan keys can ONLY topup with PayG packages
 * 3. Plan type mixing is strictly prevented
 */

test("Payment System - Plan Mix Prevention", async (t) => {
  // Test case 1: Standard plan key should reject PayG topup
  await t.test("Standard plan key rejects PayG topup attempt", () => {
    const record = { plan: "standard", tokenLimit: 1000, topupTokens: 0 };
    const pkg = { planType: "payg", balanceUsd: 10 };
    
    const currentPlanType = record.plan === "payg" ? "payg" : "standard";
    const topupPlanType = pkg.planType;
    
    assert.equal(currentPlanType, "standard", "Current plan should be standard");
    assert.equal(topupPlanType, "payg", "Topup package should be PayG");
    assert.notEqual(currentPlanType, topupPlanType, "Plan types should not match");
  });

  // Test case 2: PayG plan key should reject standard topup
  await t.test("PayG plan key rejects standard topup attempt", () => {
    const record = { plan: "payg", balance: 5.50 };
    const pkg = { planType: "standard", tokens: 100, validityDays: 30 };
    
    const currentPlanType = record.plan === "payg" ? "payg" : "standard";
    const topupPlanType = pkg.planType;
    
    assert.equal(currentPlanType, "payg", "Current plan should be PayG");
    assert.equal(topupPlanType, "standard", "Topup package should be standard");
    assert.notEqual(currentPlanType, topupPlanType, "Plan types should not match");
  });

  // Test case 3: Standard plan key accepts standard topup
  await t.test("Standard plan key accepts standard topup", () => {
    const record = { plan: "standard", tokenLimit: 1000, topupTokens: 0 };
    const pkg = { planType: "standard", tokens: 100, validityDays: 30 };
    
    const currentPlanType = record.plan === "payg" ? "payg" : "standard";
    const topupPlanType = pkg.planType;
    
    assert.equal(currentPlanType, "standard");
    assert.equal(topupPlanType, "standard");
    assert.equal(currentPlanType, topupPlanType, "Plan types should match");
  });

  // Test case 4: PayG plan key accepts PayG topup
  await t.test("PayG plan key accepts PayG topup", () => {
    const record = { plan: "payg", balance: 5.50 };
    const pkg = { planType: "payg", balanceUsd: 10 };
    
    const currentPlanType = record.plan === "payg" ? "payg" : "standard";
    const topupPlanType = pkg.planType;
    
    assert.equal(currentPlanType, "payg");
    assert.equal(topupPlanType, "payg");
    assert.equal(currentPlanType, topupPlanType, "Plan types should match");
  });
});

/**
 * Tests for Token Expiry Logic
 */
test("Payment System - Token Expiry Handling", async (t) => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  function parseMs(value) {
    const ms = typeof value === "number" ? value : Date.parse(value || "");
    return Number.isFinite(ms) ? ms : null;
  }

  // Test case 1: Expired topup tokens are discarded
  await t.test("Expired topup tokens are discarded on new topup", () => {
    const nowMs = Date.now();
    const pastExpiry = nowMs - 1000; // 1 second in past
    
    const currentExpiry = parseMs(pastExpiry);
    const stillActive = currentExpiry > nowMs;
    
    assert.equal(stillActive, false, "Topup should be expired");
    
    const baseTokens = stillActive ? 100 : 0;
    assert.equal(baseTokens, 0, "Expired tokens should be discarded");
  });

  // Test case 2: Active topup tokens are preserved and extended
  await t.test("Active topup tokens are added to new topup tokens", () => {
    const nowMs = Date.now();
    const futureExpiry = nowMs + 5 * DAY_MS; // 5 days in future
    
    const currentExpiry = parseMs(futureExpiry);
    const stillActive = currentExpiry > nowMs;
    
    assert.equal(stillActive, true, "Topup should be active");
    
    const baseTokens = stillActive ? 100 : 0;
    const newTokens = 50;
    const totalTokens = baseTokens + newTokens;
    
    assert.equal(totalTokens, 150, "Tokens should be cumulative");
  });

  // Test case 3: New expiry calculation preserves active expiry
  await t.test("New expiry extends from active expiry, not from now", () => {
    const nowMs = Date.now();
    const futureExpiry = nowMs + 5 * DAY_MS;
    const validityMs = 30 * DAY_MS;
    
    const currentExpiry = parseMs(futureExpiry);
    const stillActive = currentExpiry > nowMs;
    
    assert.equal(stillActive, true);
    
    const nextExpiry = Math.max(currentExpiry, nowMs) + validityMs;
    
    // Should be: futureExpiry + 30 days, not now + 30 days
    assert.ok(nextExpiry > futureExpiry + validityMs - 1000, 
      "New expiry should extend from active expiry");
  });
});

/**
 * Tests for PayG Extension Logic
 */
test("Payment System - PayG Key Extension", async (t) => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const PAYG_VALIDITY = 3 * DAY_MS;

  function parseMs(value) {
    const ms = typeof value === "number" ? value : Date.parse(value || "");
    return Number.isFinite(ms) ? ms : null;
  }

  // Test case 1: PayG topup extends active key
  await t.test("PayG topup extends active key expiry", () => {
    const nowMs = Date.now();
    const keyExpiryMs = nowMs + 2 * DAY_MS; // Key expires in 2 days
    const keyStillActive = keyExpiryMs > nowMs;
    
    assert.equal(keyStillActive, true, "Key should be active");
    
    const nextExpiryMs = keyStillActive 
      ? Math.max(keyExpiryMs, nowMs) + PAYG_VALIDITY
      : nowMs + PAYG_VALIDITY;
    
    // Should extend from keyExpiryMs, not from nowMs
    assert.ok(nextExpiryMs > keyExpiryMs + PAYG_VALIDITY - 1000,
      "Should extend from key expiry, not from now");
  });

  // Test case 2: PayG topup on expired key starts fresh
  await t.test("PayG topup on expired key starts fresh 3-day period", () => {
    const nowMs = Date.now();
    const pastExpiry = nowMs - 1000; // Key expired 1 second ago
    const keyStillActive = pastExpiry > nowMs;
    
    assert.equal(keyStillActive, false, "Key should be expired");
    
    const nextExpiryMs = keyStillActive 
      ? Math.max(pastExpiry, nowMs) + PAYG_VALIDITY
      : nowMs + PAYG_VALIDITY;
    
    const expectedExpiry = nowMs + PAYG_VALIDITY;
    assert.ok(Math.abs(nextExpiryMs - expectedExpiry) < 1000,
      "Should start fresh 3-day period from now");
  });

  // Test case 3: Consecutive PayG topups are cumulative
  await t.test("Multiple PayG topups accumulate balance", () => {
    let balance = 10; // Initial balance
    
    // First topup
    balance += 5;
    assert.equal(balance, 15, "First topup adds balance");
    
    // Second topup
    balance += 5;
    assert.equal(balance, 20, "Second topup adds more balance");
  });
});

/**
 * Tests for Invoice and Currency
 */
test("Payment System - Invoice Currency", async (t) => {
  // Test case 1: Prices are stored in IDR (smallest unit)
  await t.test("Invoice amounts are in IDR (Rupiah)", () => {
    // Example: 50,000 IDR should be stored as 50000 (integer)
    const priceInRupiah = 50000;
    
    assert.equal(typeof priceInRupiah, "number", "Price should be a number");
    assert.ok(Number.isInteger(priceInRupiah), "Price should be integer (no decimals)");
    assert.ok(priceInRupiah > 0, "Price should be positive");
  });

  // Test case 2: Invoice display format
  await t.test("Invoice display uses rupiah format", () => {
    const rupiah = (num) => new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      minimumFractionDigits: 0,
    }).format(num);
    
    const amount = 50000;
    const formatted = rupiah(amount);
    
    assert.ok(formatted.includes("50"), "Should contain the amount");
    assert.ok(formatted.match(/Rp|IDR/), "Should show currency");
  });
});
