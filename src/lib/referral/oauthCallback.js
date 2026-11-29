import { NextResponse } from "next/server";
import {
  REFERRAL_GITHUB_COOKIE,
  REFERRAL_RESULT_COOKIE,
  REFERRAL_STATE_COOKIE,
  ensureFollows,
  exchangeCodeForToken,
  fetchGithubProfile,
  getReferralGithubConfig,
  githubCookieOptions,
  isGithubConfigured,
  referralCookieOptions,
  referralRedirectUri,
  requestOrigin,
} from "@/lib/referral/github.js";
import { getClaimByGithubId, getReferralByCode } from "@/lib/db/repos/referralRepo.js";
import { resolveReferralOwner } from "@/lib/referral/owner.js";
import { issueReferralKey } from "@/lib/referral/issue.js";

function backToReferral(request, code, query) {
  const url = new URL(`/r/${code}`, requestOrigin(request));
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

export async function completeReferralCallback(request, code) {
  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  if (oauthError) return backToReferral(request, code, { error: "github_denied" });

  const stateParam = url.searchParams.get("state") || "";
  const codeParam = url.searchParams.get("code") || "";
  const stateCookie = request.cookies.get(REFERRAL_STATE_COOKIE)?.value || "";
  const separator = stateCookie.indexOf(":");
  const expectedState = separator === -1 ? stateCookie : stateCookie.slice(0, separator);
  const cookieCode = separator === -1 ? "" : stateCookie.slice(separator + 1);

  if (!stateParam || !expectedState || stateParam !== expectedState || cookieCode !== code) {
    return backToReferral(request, code, { error: "state_mismatch" });
  }
  if (!codeParam) return backToReferral(request, code, { error: "github_denied" });

  const referral = await getReferralByCode(code);
  if (!referral || !referral.isActive) {
    return backToReferral(request, code, { error: "referral_unavailable" });
  }

  const config = await getReferralGithubConfig();
  if (!isGithubConfigured(config)) {
    return backToReferral(request, code, { error: "github_not_configured" });
  }

  const redirectUri = referralRedirectUri(request);
  const tokenResult = await exchangeCodeForToken({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    code: codeParam,
    redirectUri,
  });
  if (tokenResult.error) return backToReferral(request, code, { error: "github_token_failed" });

  const profileResult = await fetchGithubProfile(tokenResult.accessToken);
  if (profileResult.error || !profileResult.profile?.id) {
    return backToReferral(request, code, { error: "github_profile_failed" });
  }
  const profile = profileResult.profile;

  const existingClaim = await getClaimByGithubId(profile.id);
  if (existingClaim) {
    return backToReferral(request, code, { error: "github_already_used" });
  }

  const ownerState = await resolveReferralOwner(referral);
  if (ownerState.locked) {
    return backToReferral(request, code, { error: "referral_locked" });
  }

  const followResult = await ensureFollows(tokenResult.accessToken, config.followTarget, profile.login);
  if (!followResult.following) {
    console.warn("[referral] follow verification failed:", followResult.reason || "unknown");
    return backToReferral(request, code, { error: "follow_required" });
  }

  const issued = await issueReferralKey({
    referral,
    github: profile,
    followVerified: followResult.following === true,
  });
  if (issued.error) {
    return backToReferral(request, code, { error: issued.error });
  }

  const response = backToReferral(request, code, { done: "1" });
  response.cookies.set(
    REFERRAL_GITHUB_COOKIE,
    JSON.stringify({
      id: profile.id,
      login: profile.login,
      name: profile.name,
      avatar: profile.avatar,
      following: followResult.following === true,
      followTarget: config.followTarget,
      code: referral.code,
    }),
    githubCookieOptions(request),
  );
  response.cookies.set(
    REFERRAL_RESULT_COOKIE,
    JSON.stringify({
      code: referral.code,
      key: issued.delivery.key,
      tokens: issued.delivery.tokens,
      planLabel: issued.delivery.planLabel,
      expiresAt: issued.delivery.expiresAt,
    }),
    referralCookieOptions(request, 15 * 60),
  );
  response.cookies.set(REFERRAL_STATE_COOKIE, "", { ...referralCookieOptions(request), maxAge: 0 });
  return response;
}
