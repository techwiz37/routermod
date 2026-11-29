import { NextResponse } from "next/server";
import { REFERRAL_RESULT_COOKIE, referralCookieOptions } from "@/lib/referral/github.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request, { params }) {
  const { code } = await params;
  const raw = request.cookies.get(REFERRAL_RESULT_COOKIE)?.value || "";

  let payload = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    payload = null;
  }

  if (!payload || payload.code !== code || !payload.key) {
    return NextResponse.json(
      { error: "No key is waiting for this referral." },
      { status: 404, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  const response = NextResponse.json(
    {
      delivery: {
        key: payload.key,
        tokens: payload.tokens,
        planLabel: payload.planLabel,
        expiresAt: payload.expiresAt,
      },
    },
    { headers: { "Cache-Control": "no-store, private" } },
  );
  response.cookies.set(REFERRAL_RESULT_COOKIE, "", { ...referralCookieOptions(request), maxAge: 0 });
  return response;
}
