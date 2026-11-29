import crypto from "node:crypto";
import { getSettings } from "@/lib/db/repos/settingsRepo.js";

export const REFERRAL_STATE_COOKIE = "rmod_referral_state";
export const REFERRAL_GITHUB_COOKIE = "rmod_referral_github";
export const REFERRAL_RESULT_COOKIE = "rmod_referral_result";

export function requestOrigin(request) {
  const configured = String(process.env.BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || "").trim();
  if (configured) return configured.replace(/\/+$/, "");

  const url = new URL(request.url);
  const forwardedProto = (request.headers.get("x-forwarded-proto") || "").split(",")[0].trim();
  const forwardedHost = (request.headers.get("x-forwarded-host") || "").split(",")[0].trim();
  const proto = forwardedProto || url.protocol.replace(":", "");
  const host = forwardedHost || request.headers.get("host") || url.host;
  return `${proto}://${host}`;
}

export function referralRedirectUri(request) {
  return `${requestOrigin(request)}/api/public/referral/callback`;
}
const STATE_MAX_AGE_SEC = 15 * 60;
const GITHUB_COOKIE_MAX_AGE_SEC = 60 * 60;

export function referralCookieOptions(request, maxAge = STATE_MAX_AGE_SEC) {
  return {
    httpOnly: true,
    secure: requestOrigin(request).startsWith("https:"),
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

export function githubCookieOptions(request) {
  return referralCookieOptions(request, GITHUB_COOKIE_MAX_AGE_SEC);
}

function envValue(...names) {
  for (const name of names) {
    const value = String(process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

export async function getReferralGithubConfig() {
  const settings = await getSettings();
  const clientId = String(settings.referralGithubClientId || "").trim()
    || envValue("REFERRAL_GITHUB_CLIENT_ID", "GITHUB_CLIENT_ID");
  const clientSecret = String(settings.referralGithubClientSecret || "").trim()
    || envValue("REFERRAL_GITHUB_CLIENT_SECRET", "GITHUB_CLIENT_SECRET");
  const followTarget = String(settings.referralGithubFollowTarget || "").trim()
    || envValue("REFERRAL_GITHUB_FOLLOW_TARGET")
    || "techwiz37";
  return {
    clientId,
    clientSecret,
    followTarget,
    defaultRewardPercent: Number(settings.referralDefaultRewardPercent) || 50,
  };
}

export function isGithubConfigured(config) {
  return Boolean(config?.clientId && config?.clientSecret);
}

export async function followUser(accessToken, target) {
  if (!target) return { ok: false, error: "No follow target configured." };
  const res = await fetch(`https://api.github.com/user/following/${encodeURIComponent(target)}`, {
    method: "PUT",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "routermod-referral",
      "Content-Length": "0",
    },
  });
  if (res.status === 204) return { ok: true };
  return { ok: false, status: res.status, error: `GitHub API ${res.status}` };
}

export async function ensureFollows(accessToken, target, login) {
  if (!target) return { following: false, reason: "no_target" };
  if (login && String(login).toLowerCase() === String(target).toLowerCase()) {
    return { following: true, self: true };
  }

  let lastStatus = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const check = await checkFollows(accessToken, target);
    if (check.following) return check;
    if (check.error) lastStatus = check.error;

    const follow = await followUser(accessToken, target);
    if (follow.error) lastStatus = follow.error;

    if (follow.ok) {
      for (let retry = 0; retry < 3; retry += 1) {
        const verified = await checkFollows(accessToken, target);
        if (verified.following) return verified;
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
  }
  return { following: false, reason: lastStatus || "not_following" };
}

export function newState() {
  return crypto.randomBytes(16).toString("hex");
}

export function buildAuthorizeUrl({ clientId, redirectUri, state }) {
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("scope", "read:user user:follow");
  url.searchParams.set("allow_signup", "true");
  return url.toString();
}

export async function exchangeCodeForToken({ clientId, clientSecret, code, redirectUri }) {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    return { error: data?.error_description || data?.error || "GitHub authorization failed." };
  }
  return { accessToken: data.access_token };
}

async function githubGet(path, accessToken) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "routermod-referral",
    },
  });
  if (!res.ok) return { error: `GitHub API ${res.status}`, status: res.status };
  return { data: await res.json().catch(() => null) };
}

export async function fetchGithubProfile(accessToken) {
  const result = await githubGet("/user", accessToken);
  if (result.error) return result;
  const user = result.data || {};
  return {
    profile: {
      id: String(user.id || ""),
      login: user.login || "",
      name: user.name || "",
      avatar: user.avatar_url || "",
    },
  };
}

export async function checkFollows(accessToken, target) {
  if (!target) return { following: false, error: "No follow target configured." };
  const res = await fetch(`https://api.github.com/user/following/${encodeURIComponent(target)}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "routermod-referral",
    },
  });
  if (res.status === 204) return { following: true };
  if (res.status === 404) return { following: false };
  return { following: false, error: `GitHub API ${res.status}` };
}
