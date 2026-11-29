import { NextResponse } from "next/server";
import { REFERRAL_STATE_COOKIE, requestOrigin } from "@/lib/referral/github.js";
import { completeReferralCallback } from "@/lib/referral/oauthCallback.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request) {
  const stateCookie = request.cookies.get(REFERRAL_STATE_COOKIE)?.value || "";
  const separator = stateCookie.indexOf(":");
  const code = separator === -1 ? "" : stateCookie.slice(separator + 1).trim();
  if (!code) {
    return NextResponse.redirect(`${requestOrigin(request)}/?error=referral_state`);
  }
  return completeReferralCallback(request, code);
}
