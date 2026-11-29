import { NextResponse } from "next/server";
import { getPaymentConfig } from "@/lib/db/repos/paymentRepo.js";
import {
  cancelKeyPurchaseInvoice,
  createKeyPurchaseInvoice,
  getPendingKeyPurchaseInvoice,
  listKeyPurchaseInvoices,
} from "@/lib/db/repos/keyPurchaseRepo.js";
import { pickMerchantName } from "@/lib/payment/qris.js";
import { renderQrDataUrl } from "@/lib/payment/qrImage.js";
import { findActivePlan } from "@/lib/db/repos/plansRepo.js";
import { isReferralPlan } from "@/lib/referral/plans.js";
import {
  BUY_KEY_SESSION_COOKIE,
  buyKeyCookieOptions,
  newBuyKeySessionId,
} from "@/lib/auth/buyKeySession.js";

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

export async function GET(request) {
  try {
    const sessionId = request.cookies.get(BUY_KEY_SESSION_COOKIE)?.value;
    const invoices = await listKeyPurchaseInvoices(sessionId);
    const pending = invoices.find((invoice) => invoice.status === "pending") || null;
    return json({ invoices, qris: await qrisForInvoice(pending) });
  } catch (error) {
    return json({ error: error.message || "Failed to load key invoices." }, 500);
  }
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = request.cookies.get(BUY_KEY_SESSION_COOKIE)?.value;

    const pending = await getPendingKeyPurchaseInvoice(sessionId);
    if (pending) {
      return json({
        error: "You already have a pending key order. Pay or cancel it before creating another.",
        code: "pending_invoice",
        invoice: pending,
        qris: await qrisForInvoice(pending),
      }, 409);
    }

    const pkg = await findActivePlan(body?.packageId);
    if (!pkg) return json({ error: "Choose a valid key package.", code: "invalid_package" }, 400);
    if (isReferralPlan(pkg)) {
      return json({ error: "That package is not available here.", code: "invalid_package" }, 400);
    }

    const config = await getPaymentConfig();
    if (!config.qrisTemplate) {
      return json({ error: "QRIS payment has not been configured by the administrator.", code: "qris_not_configured" }, 409);
    }

    const qrisDataUrl = await renderQrDataUrl(config.qrisTemplate);
    const existingSession = request.cookies.get(BUY_KEY_SESSION_COOKIE)?.value;
    const newSessionId = existingSession || newBuyKeySessionId();
    const { invoice, reused } = await createKeyPurchaseInvoice({
      sessionId: newSessionId,
      pkg,
      name: body?.name,
    });

    const response = json({
      invoice,
      reused,
      qris: {
        mode: "static",
        dataUrl: qrisDataUrl,
        merchant: config.qrisMerchant || pickMerchantName(config.qrisTemplate),
      },
    });
    if (!existingSession) {
      response.cookies.set(BUY_KEY_SESSION_COOKIE, newSessionId, buyKeyCookieOptions(request));
    }
    return response;
  } catch (error) {
    return json({ error: error.message || "Failed to create the key invoice." }, 500);
  }
}

export async function DELETE(request) {
  try {
    const sessionId = request.cookies.get(BUY_KEY_SESSION_COOKIE)?.value;
    const invoiceId = request.nextUrl.searchParams.get("invoiceId");
    if (!invoiceId || !(await cancelKeyPurchaseInvoice(invoiceId, sessionId))) {
      return json({ error: "Pending key order not found." }, 404);
    }
    return json({ ok: true });
  } catch (error) {
    return json({ error: error.message || "Failed to cancel the key order." }, 500);
  }
}
