import { completeReferralCallback } from "@/lib/referral/oauthCallback.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request, { params }) {
  const { code } = await params;
  return completeReferralCallback(request, String(code || ""));
}
