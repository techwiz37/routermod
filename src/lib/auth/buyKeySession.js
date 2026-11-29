
import { randomBytes } from "node:crypto";

export const BUY_KEY_SESSION_COOKIE = "rmod_buy_key";
export const BUY_KEY_SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;

export function newBuyKeySessionId() {
  return randomBytes(24).toString("hex");
}

export function buyKeyCookieOptions(request) {
  return {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: BUY_KEY_SESSION_MAX_AGE_SEC,
  };
}
