import { NextResponse } from "next/server";
import {
  REFERRAL_STATE_COOKIE,
  buildAuthorizeUrl,
  getReferralGithubConfig,
  isGithubConfigured,
  newState,
  referralCookieOptions,
  referralRedirectUri,
  requestOrigin,
} from "@/lib/referral/github.js";
import { getReferralByCode } from "@/lib/db/repos/referralRepo.js";
import { resolveReferralOwner } from "@/lib/referral/owner.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request, { params }) {
  const { code } = await params;
  const referral = await getReferralByCode(code);
  if (!referral || !referral.isActive) {
    return NextResponse.redirect(`${requestOrigin(request)}/r/${code}?error=referral_unavailable`);
  }

  const ownerState = await resolveReferralOwner(referral);
  if (ownerState.locked) {
    return NextResponse.redirect(`${requestOrigin(request)}/r/${code}?error=referral_locked`);
  }

  const config = await getReferralGithubConfig();
  if (!isGithubConfigured(config)) {
    return NextResponse.redirect(`${requestOrigin(request)}/r/${code}?error=github_not_configured`);
  }

  const state = newState();
  const redirectUri = referralRedirectUri(request);
  const authorizeUrl = buildAuthorizeUrl({
    clientId: config.clientId,
    redirectUri,
    state,
  });

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(REFERRAL_STATE_COOKIE, `${state}:${referral.code}`, referralCookieOptions(request));
  return response;
}
