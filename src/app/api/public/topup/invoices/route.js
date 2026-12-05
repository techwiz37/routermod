import { NextResponse } from "next/server";
import { getApiKeyByKey, validateApiKey } from "@/lib/localDb";
import { getAdapter } from "@/lib/db/driver.js";
import { getQuotaCycle } from "@/lib/db/repos/keyUsageRepo.js";
import { getPaymentConfig } from "@/lib/db/repos/paymentRepo.js";
import { createTopupInvoice, getPendingInvoiceForKey, cancelTopupInvoice, listInvoicesForKey } from "@/lib/db/repos/topupRepo.js";
import { pickMerchantName } from "@/lib/payment/qris.js";
import { renderQrDataUrl } from "@/lib/payment/qrImage.js";
import { findActivePlan } from "@/lib/db/repos/plansRepo.js";
import { isReferralPlan } from "@/lib/referral/plans.js";
import { isPaygPlan } from "@/shared/constants/planType.js";
import { KEY_SESSION_COOKIE } from "@/lib/auth/keySession.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });
}

async function qrisForInvoice(invoice) {
  if (!invoice) return null;
  const config = await getPaymentConfig();
  if (!config.qrisTemplate) return null;
  return {
    mode: "static",
    dataUrl: await renderQrDataUrl(config.qrisTemplate),
    merchant: config.qrisMerchant || pickMerchantName(config.qrisTemplate),
  };
}

// Pay As You Go topups are only available once the key's token quota is used
// up (or the key has no quota left at all). Keys that still have tokens must
// keep using standard token packages.
async function paygTopupBlocked(record, apiKey) {
  if (record.plan === "payg") return false;
  const tokenLimit = Math.max(0, Number(record.effectiveTokenLimit ?? record.tokenLimit) || 0);
  if (tokenLimit === 0) return true; // unlimited tokens — quota never runs out
  try {
    const cycle = getQuotaCycle(record.tokenLimitWindow || "24h", {
      cycleStart: record.tokenCycleStart || record.createdAt,
      resetEnabled: record.tokenResetEnabled !== false,
    });
    const db = await getAdapter();
    const totals = db.get(
      `SELECT COALESCE(SUM(promptTokens), 0) + COALESCE(SUM(completionTokens), 0) AS used
         FROM usageHistory WHERE apiKey = ? AND timestamp >= ?`,
      [apiKey, cycle.start]
    );
    const used = Number(totals?.used) || 0;
    return used < tokenLimit; // still has tokens left
  } catch {
    return true; // fail closed — do not allow PAYG conversion when unsure
  }
}

async function activeKey(key) {
  if (!key || !(await validateApiKey(key))) return null;
  const record = await getApiKeyByKey(key);
  if (!record?.isActive) return null;
  const expiry = record.effectiveExpiresAt || record.expiresAt;
  if (expiry && Date.parse(expiry) <= Date.now()) return null;
  return record;
}

function topupSnapshot(record) {
  return {
    tokens: record?.topupTokens || 0,
    expiresAt: record?.topupExpiresAt || null,
    effectiveTokenLimit: record?.effectiveTokenLimit ?? record?.tokenLimit ?? 0,
    keyExpiresAt: record?.effectiveExpiresAt || record?.expiresAt || null,
  };
}

export async function GET(request) {
  try {
    const key = request.cookies.get(KEY_SESSION_COOKIE)?.value;
    const record = await activeKey(key);
    if (!record) return json({ error: "The key session is invalid. Enter your API key again." }, 401);

    const invoices = await listInvoicesForKey(key);
    const pending = invoices.find((invoice) => invoice.status === "pending") || null;
    return json({ invoices, topup: topupSnapshot(record), qris: await qrisForInvoice(pending) });
  } catch (error) {
    return json({ error: error.message || "Failed to load topup invoices." }, 500);
  }
}

export async function POST(request) {
  try {
    const key = request.cookies.get(KEY_SESSION_COOKIE)?.value;
    const record = await activeKey(key);
    if (!record) return json({ error: "The key session is invalid. Enter your API key again." }, 401);

    const body = await request.json().catch(() => ({}));
    const pending = await getPendingInvoiceForKey(key);
    if (pending) {
      return json({
        error: "You already have a pending topup invoice. Pay or cancel it before creating another.",
        code: "pending_invoice",
        invoice: pending,
        qris: await qrisForInvoice(pending),
      }, 409);
    }

    const pkg = await findActivePlan(body?.packageId);
    if (!pkg) return json({ error: "Choose a valid token package.", code: "invalid_package" }, 400);
    if (isReferralPlan(pkg)) {
      return json({ error: "That package is not available here.", code: "invalid_package" }, 400);
    }

    // Prevent mixing plan types: standard keys can only topup with standard plans, PayG keys only with PayG plans
    const currentPlanType = record.plan === "payg" ? "payg" : "standard";
    const topupPlanType = pkg.planType;
    if (currentPlanType !== topupPlanType) {
      if (currentPlanType === "standard") {
        return json({
          error: "Your key uses a standard plan with tokens. Continue using standard token packages. Once your tokens are exhausted, you can switch to Pay As You Go.",
          code: "plan_type_mismatch",
        }, 400);
      } else {
        // currentPlanType === "payg"
        return json({
          error: "Your key uses Pay As You Go with USD balance. You can only topup with Pay As You Go packages.",
          code: "plan_type_mismatch",
        }, 400);
      }
    }

    if (isPaygPlan(pkg) && (await paygTopupBlocked(record, key))) {
      return json({
        error: "Pay As You Go is only available once your token quota is used up. Use a token package while you still have tokens.",
        code: "payg_unavailable",
      }, 400);
    }

    const config = await getPaymentConfig();
    if (!config.qrisTemplate) {
      return json({ error: "QRIS payment has not been configured by the administrator.", code: "qris_not_configured" }, 409);
    }

    const qrisDataUrl = await renderQrDataUrl(config.qrisTemplate);
    const { invoice, reused } = await createTopupInvoice({ apiKey: key, keyId: record.id, pkg });

    return json({
      invoice,
      reused,
      qris: {
        mode: "static",
        dataUrl: qrisDataUrl,
        merchant: config.qrisMerchant || pickMerchantName(config.qrisTemplate),
      },
      topup: topupSnapshot(record),
    });
  } catch (error) {
    return json({ error: error.message || "Failed to create the topup invoice." }, 500);
  }
}

export async function DELETE(request) {
  try {
    const key = request.cookies.get(KEY_SESSION_COOKIE)?.value;
    const record = await activeKey(key);
    if (!record) return json({ error: "The key session is invalid. Enter your API key again." }, 401);
    const invoiceId = request.nextUrl.searchParams.get("invoiceId");
    if (!invoiceId || !(await cancelTopupInvoice(invoiceId, key))) {
      return json({ error: "Pending topup invoice not found." }, 404);
    }
    return json({ ok: true });
  } catch (error) {
    return json({ error: error.message || "Failed to cancel the topup invoice." }, 500);
  }
}
