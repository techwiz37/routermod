import { NextResponse } from "next/server";
import { getAdapter } from "@/lib/db/driver.js";
import { getReferralByCode, getClaimByGithubId, reserveReferralClaim } from "@/lib/db/repos/referralRepo.js";
import { getPlan } from "@/lib/db/repos/plansRepo.js";
import { getPaymentConfig } from "@/lib/db/repos/paymentRepo.js";
import { createKeyPurchaseInvoice } from "@/lib/db/repos/keyPurchaseRepo.js";
import { pickMerchantName } from "@/lib/payment/qris.js";
import { renderQrDataUrl } from "@/lib/payment/qrImage.js";
import { BUY_KEY_SESSION_COOKIE, buyKeyCookieOptions, newBuyKeySessionId } from "@/lib/auth/buyKeySession.js";
import { REFERRAL_GITHUB_COOKIE, getReferralGithubConfig } from "@/lib/referral/github.js";
import { isReferralPlan } from "@/lib/referral/plans.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, private" } });
}

function readGithubCookie(request) {
  const raw = request.cookies.get(REFERRAL_GITHUB_COOKIE)?.value;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function POST(request, { params }) {
  try {
    const { code } = await params;
    const referral = await getReferralByCode(code);
    if (!referral) return json({ error: "Referral not found." }, 404);
    if (!referral.isActive) return json({ error: "This referral is no longer active." }, 410);

    const config = await getReferralGithubConfig();

    const github = readGithubCookie(request);
    if (!github?.id) {
      return json({ error: "Connect your GitHub account first.", code: "github_required" }, 401);
    }
    if (github.code !== referral.code) {
      return json({ error: "Your GitHub session belongs to a different referral. Reconnect it.", code: "github_mismatch" }, 401);
    }
    if (github.following !== true) {
      return json({
        error: `Follow github.com/${config.followTarget} first, then reconnect GitHub.`,
        code: "follow_required",
        followTarget: config.followTarget,
      }, 403);
    }

    const existingClaim = await getClaimByGithubId(github.id);
    if (existingClaim) {
      return json({ error: "This GitHub account has already used a referral.", code: "github_already_used" }, 409);
    }

    const plan = await getPlan(referral.planId);
    if (!plan || plan.isActive !== true) {
      return json({ error: "The referral plan is no longer available." }, 410);
    }
    if (!isReferralPlan(plan)) {
      return json({ error: "The referral programme is currently closed.", code: "referral_closed" }, 503);
    }

    const paymentConfig = await getPaymentConfig();
    if (!paymentConfig.qrisTemplate) {
      return json({ error: "QRIS payment has not been configured by the administrator.", code: "qris_not_configured" }, 409);
    }

    const sessionId = request.cookies.get(BUY_KEY_SESSION_COOKIE)?.value || newBuyKeySessionId();
    const { invoice } = await createKeyPurchaseInvoice({
      sessionId,
      pkg: plan,
      name: github.login ? `Referral ${github.login}` : "Referral Key",
    });

    const reservation = await reserveReferralClaim({
      referral,
      github,
      invoiceId: invoice.id,
    });
    if (reservation.error) {
      return json({ error: reservation.error, code: reservation.code }, 409);
    }

    const qrisDataUrl = await renderQrDataUrl(paymentConfig.qrisTemplate);
    const response = json({
      invoice,
      claimId: reservation.claim?.id || null,
      plan: {
        id: plan.id,
        label: plan.label,
        tokens: plan.tokens,
        price: plan.price,
        validityDays: plan.validityDays,
      },
      reward: {
        buyerTokens: plan.tokens,
        ownerTokens: Math.floor((plan.tokens * referral.rewardPercent) / 100),
        rewardPercent: referral.rewardPercent,
      },
      qris: {
        mode: "static",
        dataUrl: qrisDataUrl,
        merchant: paymentConfig.qrisMerchant || pickMerchantName(paymentConfig.qrisTemplate),
      },
    });
    response.cookies.set(BUY_KEY_SESSION_COOKIE, sessionId, buyKeyCookieOptions(request));
    return response;
  } catch (error) {
    return json({ error: error.message || "Failed to create the referral order." }, 500);
  }
}

export async function GET(request, { params }) {
  try {
    const { code } = await params;
    const referral = await getReferralByCode(code);
    if (!referral) return json({ error: "Referral not found." }, 404);

    const invoiceId = request.nextUrl.searchParams.get("invoiceId");
    if (!invoiceId) return json({ error: "invoiceId is required." }, 400);

    const db = await getAdapter();
    const row = db.get(`SELECT * FROM keyPurchaseInvoices WHERE id = ?`, [invoiceId]);
    if (!row) return json({ error: "Invoice not found." }, 404);

    const claim = db.get(`SELECT * FROM referralClaims WHERE invoiceId = ?`, [invoiceId]);
    return json({
      invoice: {
        id: row.id,
        status: row.status,
        amount: Number(row.amount) || 0,
        packageTokens: Number(row.packageTokens) || 0,
        apiKey: row.status === "paid" ? row.apiKey : null,
        expiresAt: row.expiresAt,
        paidAt: row.paidAt,
      },
      claim: claim
        ? {
            status: claim.status,
            buyerTokens: Number(claim.buyerTokens) || 0,
            ownerTokens: Number(claim.ownerTokens) || 0,
          }
        : null,
    });
  } catch (error) {
    return json({ error: error.message || "Failed to load the order." }, 500);
  }
}
