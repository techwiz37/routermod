
export const KEY_SESSION_COOKIE = "rmod_key_dashboard";
export const KEY_SESSION_MAX_AGE_SEC = 24 * 60 * 60;

export function keySessionCookieOptions(request) {
  return {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: KEY_SESSION_MAX_AGE_SEC,
  };
}
