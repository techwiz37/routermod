import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

import { disconnectFreePi, fetchFreePiIdentity, listFreePiSessions, readFreePiToken, saveFreePiSession, syncFreePiConnections } from "@/lib/freepiConnection";

export const dynamic = "force-dynamic";
const FREEPI_API = process.env.FREEPI_API_BASE_URL || "https://api.freepi.ai";
const FREEPI_WEB = process.env.FREEPI_WEB_BASE_URL || "https://freepi.ai";
const CONSENT_VERSION = process.env.FREEPI_CONSENT_VERSION || "4";
const FLOWS = globalThis.__routermodFreePiFlows || (globalThis.__routermodFreePiFlows = new Map());

// Sign-in methods the FreePi flow accepts.
//   github -> browser connect page, or the legacy device-code flow as fallback
//   google -> browser connect page (FreePi offers "Use Google or email" there;
//             there is no Google device-code endpoint upstream)
const FREEPI_LOGIN_METHODS = ["github", "google"];

function normalizeMethod(value) {
  const method = typeof value === "string" ? value.trim().toLowerCase() : "";
  return FREEPI_LOGIN_METHODS.includes(method) ? method : "github";
}

function cleanupFlows() {
  const now = Date.now();
  for (const [id, flow] of FLOWS) if (flow.expiresAt <= now) FLOWS.delete(id);
}

function upstreamError(status, data) {
  if (status === 429 || data?.code === "rate_limited") {
    return { error: "Terlalu banyak percobaan login. Tunggu sebentar lalu coba lagi.", status: 429 };
  }
  if (data?.code === "region_unavailable") {
    return { error: data.message || "free-pi tidak tersedia di region kamu.", status: 403 };
  }
  if (status >= 400 && status < 500 && typeof data?.message === "string" && data.message.trim()) {
    return { error: data.message, status: 502 };
  }
  return { error: data?.message || `FreePi returned HTTP ${status}`, status: 502 };
}

async function postUpstream(url, body, { timeout = 15000, headers = {} } = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
    redirect: "error",
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

// Each account gets its own session file (the bridge fleet runs one bridge per
// file), then every session is mirrored as its own routermod connection. A new
// sign-in therefore adds an account instead of replacing the previous one.
async function saveToken(token) {
  const identity = await fetchFreePiIdentity(token).catch(() => ({}));
  const file = saveFreePiSession(token, identity.label);
  const connections = await syncFreePiConnections();
  return connections.find((c) => c.accessToken === token)
    || connections.find((c) => file && c.providerSpecificData?.sessionFile === file)
    || connections[connections.length - 1]
    || null;
}

async function startConnectFlow(provider) {
  const { res, data } = await postUpstream(new URL("/auth/connect/start", FREEPI_API), {
    consent_version: CONSENT_VERSION,
    client: { os: process.platform, cli_version: "routermod" },
  }, { headers: { "x-freepi-signin-exp": "1" } });

  if (!res.ok) {
    const failure = upstreamError(res.status, data);
    return NextResponse.json({ ...failure, method: provider, canFallback: provider === "github" }, { status: failure.status });
  }
  if (!data.session_id || !data.connect_url) {
    return NextResponse.json(
      { error: "FreePi returned an invalid connect response", method: provider, canFallback: provider === "github" },
      { status: 502 },
    );
  }

  const flowId = randomUUID();
  const interval = Math.max(3, Number(data.interval) || 5);
  const expiresAt = Date.now() + Math.max(60, Math.min(Number(data.expires_in) || 1800, 1800)) * 1000;
  FLOWS.set(flowId, {
    kind: "connect",
    method: provider,
    sessionId: data.session_id,
    pollSecret: typeof data.poll_secret === "string" ? data.poll_secret : null,
    interval,
    expiresAt,
  });

  return NextResponse.json({
    flowId,
    method: provider,
    connectUrl: data.connect_url,
    confirmCode: typeof data.confirm_code === "string" ? data.confirm_code : null,
    // Only used when the user picks Google: sign in there first, then the
    // connect page picks up the FreePi session.
    signInUrl: `${FREEPI_WEB}/sign-in?redirect_url=${encodeURIComponent(`${FREEPI_WEB}/connect`)}`,
    interval,
    expiresAt,
  });
}

async function pollConnectFlow(flowId) {
  const flow = FLOWS.get(flowId);
  if (!flow) return NextResponse.json({ error: "Login session expired. Please start again." }, { status: 410 });

  const { res, data } = await postUpstream(new URL("/auth/connect/poll", FREEPI_API), {
    session_id: flow.sessionId,
    ...(flow.pollSecret ? { poll_secret: flow.pollSecret } : {}),
  }, { timeout: 30000 });

  if (res.status === 403 && data?.code === "denied") {
    FLOWS.delete(flowId);
    return NextResponse.json({ error: "Login FreePi dibatalkan." }, { status: 403 });
  }
  if (res.status === 410 || data?.message === "expired_token") {
    FLOWS.delete(flowId);
    return NextResponse.json({ error: "Link login kedaluwarsa. Jalankan login lagi." }, { status: 410 });
  }
  if (!res.ok) {
    const failure = upstreamError(res.status, data);
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
  if (data.status === "pending" || !data.token) {
    const retryAfter = Number(data.retry_after);
    return NextResponse.json({
      pending: true,
      opened: data.opened === true,
      method: flow.method,
      interval: Math.max(flow.interval, Number.isFinite(retryAfter) ? retryAfter : 0),
    });
  }

  const connection = await saveToken(data.token);
  FLOWS.delete(flowId);
  return NextResponse.json({
    success: true,
    method: flow.method,
    connectionId: connection?.id || null,
    accountLabel: connection?.name || connection?.email || null,
    accountCount: listFreePiSessions().length,
  });
}

async function startDeviceFlow() {
  const { res, data } = await postUpstream(new URL("/auth/github/device", FREEPI_API), { poll_secret: true });
  if (!res.ok) {
    const failure = upstreamError(res.status, data);
    return NextResponse.json({ error: failure.error, method: "github", canFallback: "connect" }, { status: failure.status });
  }
  if (!data.session_id || !data.user_code || !data.verification_uri) {
    return NextResponse.json({ error: "FreePi returned an invalid device-login response", method: "github", canFallback: "connect" }, { status: 502 });
  }
  const flowId = randomUUID();
  const interval = Math.max(3, Number(data.interval) || 5);
  const expiresAt = Date.now() + Math.max(60, Math.min(Number(data.expires_in) || 900, 1800)) * 1000;
  FLOWS.set(flowId, {
    kind: "device",
    method: "github",
    sessionId: data.session_id,
    pollSecret: typeof data.poll_secret === "string" ? data.poll_secret : null,
    interval,
    expiresAt,
  });
  return NextResponse.json({
    flowId,
    method: "github",
    userCode: data.user_code,
    verificationUrl: data.verification_uri_complete || data.verification_uri,
    interval,
    expiresAt,
  });
}

async function pollDeviceFlow(flowId) {
  const flow = FLOWS.get(flowId);
  if (!flow) return NextResponse.json({ error: "Login session expired. Please start again." }, { status: 410 });

  if (!flow.consentSent) {
    const consent = await postUpstream(new URL("/auth/consent", FREEPI_API), {
      session_id: flow.sessionId,
      consent_version: CONSENT_VERSION,
    });
    if (!consent.res.ok) {
      const failure = upstreamError(consent.res.status, consent.data);
      return NextResponse.json({ error: failure.error }, { status: failure.status });
    }
    flow.consentSent = true;
  }

  const { res, data } = await postUpstream(new URL("/auth/token", FREEPI_API), {
    session_id: flow.sessionId,
    ...(flow.pollSecret ? { poll_secret: flow.pollSecret } : {}),
  }, { timeout: 30000 });

  if (res.status === 403 && data?.code === "consent_required") {
    return NextResponse.json({ error: "FreePi meminta persetujuan ulang. Buka login lagi." }, { status: 409 });
  }
  if (res.status === 403 && data?.code === "denied") {
    FLOWS.delete(flowId);
    return NextResponse.json({ error: "FreePi login was denied." }, { status: 403 });
  }
  if (res.status === 410 || data?.message === "expired_token") {
    FLOWS.delete(flowId);
    return NextResponse.json({ error: "Device code expired. Please start again." }, { status: 410 });
  }
  if (!res.ok) {
    const failure = upstreamError(res.status, data);
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
  if (data.status === "pending") {
    return NextResponse.json({ pending: true, interval: Math.max(flow.interval, Number(data.retry_after) || 0) });
  }
  if (typeof data.token !== "string" || !data.token) {
    return NextResponse.json({ error: "FreePi returned an invalid token response" }, { status: 502 });
  }

  const connection = await saveToken(data.token);
  FLOWS.delete(flowId);
  return NextResponse.json({
    success: true,
    method: "github",
    connectionId: connection?.id || null,
    accountLabel: connection?.name || connection?.email || null,
    accountCount: listFreePiSessions().length,
  });
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { action } = body;
    cleanupFlows();

    switch (action) {
      case "start-connect-flow":
        return await startConnectFlow(normalizeMethod(body.provider));
      case "poll-connect-flow":
        return await pollConnectFlow(body.flowId);
      case "status": {
        const connections = await syncFreePiConnections();
        return NextResponse.json({
          hasToken: connections.length > 0 || !!readFreePiToken(),
          sessions: listFreePiSessions().length,
          connections: connections.map((c) => ({ id: c.id, name: c.name, email: c.email })),
        });
      }
      case "logout":
        // Explicit sign-out drops every session file and connection row.
        await disconnectFreePi();
        return NextResponse.json({ success: true });
      case "start-device-flow":
        return await startDeviceFlow();
      case "poll-device-flow":
        return await pollDeviceFlow(body.flowId);
      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
  } catch (error) {
    console.error("FreePi OAuth error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
