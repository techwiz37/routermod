import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  createProviderConnection,
  deleteProviderConnection,
  getProviderConnections,
  updateProviderConnection,
} from "@/lib/localDb";

const FREEPI_API = process.env.FREEPI_API_BASE_URL || "https://api.freepi.ai";
const ACCOUNT_CACHE_MS = 10 * 60 * 1000;

// FreePi keeps one credential file per account. The bridge fleet
// (scripts/freepi-fleet.mjs) runs one bridge per file in this folder and
// round-robins requests across them, so this folder — not a single token — is
// the source of truth for "which accounts are connected".
export function freePiSessionsDir() {
  return process.env.FREEPI_SESSIONS_DIR || path.join(os.homedir(), ".freepi-bridge", "sessions");
}

// Legacy single-account file shared with the free-pi CLI.
export function freePiCredentialsPath() {
  return path.join(os.homedir(), ".free-pi", "agent", "credentials.json");
}

const accountCache = globalThis.__routermodFreePiAccountCache || (globalThis.__routermodFreePiAccountCache = new Map());

function readTokenFromFile(file) {
  try {
    const raw = fs.readFileSync(file, "utf8").trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.token === "string" && parsed.token) return { token: parsed.token, account: parsed };
    return null;
  } catch {
    return null;
  }
}

function safeSlug(value, fallback) {
  const slug = String(value || "")
    .replace(/[^a-z0-9._@-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .toLowerCase();
  return slug || fallback;
}

/** Every FreePi account we know about: session files + CLI file + env tokens. */
export function listFreePiSessions() {
  const sessions = [];
  const seen = new Set();

  const add = (session) => {
    if (!session?.token || seen.has(session.token)) return;
    seen.add(session.token);
    sessions.push(session);
  };

  for (const entry of String(process.env.FREEPI_SESSIONS || "").split(",")) {
    const item = entry.trim();
    if (!item) continue;
    const eq = item.indexOf("=");
    const label = eq > 0 ? item.slice(0, eq).trim() : "";
    const value = eq > 0 ? item.slice(eq + 1).trim() : item;
    if (!value) continue;
    if (value.endsWith(".json")) {
      const parsed = readTokenFromFile(value);
      if (parsed) add({ file: value, token: parsed.token, key: `file:${value}`, label });
    } else {
      add({ file: null, token: value, key: `env:${safeSlug(label, value.slice(0, 8))}`, label });
    }
  }

  if (process.env.FREEPI_TOKEN) {
    add({ file: null, token: process.env.FREEPI_TOKEN, key: "env:FREEPI_TOKEN", label: "env" });
  }

  try {
    for (const entry of fs.readdirSync(freePiSessionsDir())) {
      if (!entry.endsWith(".json") || entry.startsWith(".")) continue;
      const file = path.join(freePiSessionsDir(), entry);
      const parsed = readTokenFromFile(file);
      if (parsed) add({ file, token: parsed.token, key: `file:${file}`, label: entry.replace(/\.json$/i, "") });
    }
  } catch {}

  const cli = readTokenFromFile(freePiCredentialsPath());
  if (cli) add({ file: freePiCredentialsPath(), token: cli.token, key: `file:${freePiCredentialsPath()}`, label: "cli" });

  return sessions;
}

export function readFreePiToken() {
  return listFreePiSessions()[0]?.token || null;
}

/**
 * Persist one account's token as its own session file so a new sign-in adds an
 * account instead of replacing the previous one.
 */
export function saveFreePiSession(token, label) {
  if (!token) return null;
  const dir = freePiSessionsDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = safeSlug(label, `account-${Buffer.from(token).toString("base64").slice(0, 8)}`);
  const file = path.join(dir, `${name}.json`);
  const payload = { token, issuer: new URL(FREEPI_API).origin, savedAt: new Date().toISOString() };
  const tempPath = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(payload), { mode: 0o600, flag: "wx" });
    fs.renameSync(tempPath, file);
  } finally {
    try { fs.unlinkSync(tempPath); } catch {}
  }

  // Keep the free-pi CLI usable: only touch its file when it is missing or when
  // it already holds this same account, never overwrite another account.
  const cliPath = freePiCredentialsPath();
  const cli = readTokenFromFile(cliPath);
  if (!cli || cli.token === token) {
    try {
      fs.mkdirSync(path.dirname(cliPath), { recursive: true, mode: 0o700 });
      const cliTemp = `${cliPath}.${process.pid}.${Date.now()}.tmp`;
      try {
        fs.writeFileSync(cliTemp, JSON.stringify({ token, issuer: new URL(FREEPI_API).origin }), { mode: 0o600, flag: "wx" });
        fs.renameSync(cliTemp, cliPath);
      } finally {
        try { fs.unlinkSync(cliTemp); } catch {}
      }
    } catch {}
  }

  return file;
}

export function removeFreePiSessionFile(file, token) {
  const targets = new Set();
  if (file) targets.add(file);
  if (!file && token) {
    for (const session of listFreePiSessions()) if (session.token === token && session.file) targets.add(session.file);
  }
  for (const target of targets) {
    try { fs.unlinkSync(target); } catch {}
  }
  return targets.size;
}

export function clearFreePiTokenFile() {
  try { fs.unlinkSync(freePiCredentialsPath()); } catch {}
}

async function fetchFreePiAccount(token) {
  const cached = accountCache.get(token);
  if (cached && cached.expiresAt > Date.now()) return cached.account;
  try {
    const res = await fetch(new URL("/me", FREEPI_API), {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
      redirect: "error",
    });
    const account = res.ok ? await res.json().catch(() => null) : null;
    accountCache.set(token, { account, expiresAt: Date.now() + ACCOUNT_CACHE_MS });
    return account;
  } catch {
    return null;
  }
}

// FreePi returns the signed-in account as { user_id, handle, ... }, where
// `handle` is the GitHub username. Prefer the human identifiers so the
// connection list does not show a generic provider name.
export async function fetchFreePiIdentity(token) {
  return pickLabel(await fetchFreePiAccount(token));
}

function pickLabel(account) {
  if (!account || typeof account !== "object") return {};
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const email = text(account.email) || text(account.primary_email) || text(account.email_address);
  const handle = text(account.handle) || text(account.username) || text(account.github_login) || text(account.github_username);
  const name = text(account.name) || text(account.display_name) || text(account.full_name);
  const userId = text(account.user_id) || text(account.id);
  return {
    email: email || null,
    handle: handle || null,
    label: email || handle || name || (userId ? `FreePi ${userId.slice(0, 8)}` : null),
  };
}

/**
 * Mirror every FreePi account on disk into its own routermod connection, and
 * drop rows whose session file is gone. Rows are keyed by session file so a
 * refreshed token updates the same account instead of adding a duplicate.
 */
export async function syncFreePiConnections() {
  const sessions = listFreePiSessions();
  const rows = await getProviderConnections({ provider: "freepi" }).catch(() => []);
  const rowKey = (row) => row.providerSpecificData?.sessionFile || (row.providerSpecificData?.sessionKey ?? null);

  const claimed = new Set();
  const result = [];

  for (const session of sessions) {
    const identity = pickLabel(await fetchFreePiAccount(session.token));
    const label = identity.label || session.label || path.basename(session.file || "", ".json") || null;
    const existing =
      rows.find((row) => rowKey(row) === session.key) ||
      rows.find((row) => !claimed.has(row.id) && row.accessToken === session.token) ||
      null;

    if (existing) {
      claimed.add(existing.id);
      const ownsName = !existing.name || existing.name === existing.providerSpecificData?.autoName || existing.name === "FreePi";
      const patch = { accessToken: session.token, testStatus: "active" };
      if (existing.providerSpecificData?.sessionKey !== session.key) {
        patch.providerSpecificData = {
          ...(existing.providerSpecificData || {}),
          sessionKey: session.key,
          ...(session.file ? { sessionFile: session.file } : {}),
          ...(label ? { autoName: label } : {}),
        };
      }
      if (identity.email && existing.email !== identity.email) patch.email = identity.email;
      if (label && ownsName && existing.name !== label) patch.name = label;
      const unchanged =
        existing.accessToken === session.token &&
        !patch.email &&
        !patch.name &&
        !patch.providerSpecificData;
      result.push(unchanged ? existing : await updateProviderConnection(existing.id, patch).catch(() => existing));
      continue;
    }

    const created = await createProviderConnection({
      provider: "freepi",
      authType: "oauth",
      accessToken: session.token,
      name: label || undefined,
      ...(identity.email ? { email: identity.email } : {}),
      providerSpecificData: {
        sessionKey: session.key,
        ...(session.file ? { sessionFile: session.file } : {}),
        ...(label ? { autoName: label } : {}),
      },
      testStatus: "active",
    }).catch((error) => {
      console.log("[FreePi] connection sync failed:", error?.message || error);
      return null;
    });
    if (created) {
      claimed.add(created.id);
      result.push(created);
    }
  }

  const staleTokens = new Set(sessions.map((s) => s.token));
  for (const row of rows) {
    if (claimed.has(row.id) || staleTokens.has(row.accessToken)) continue;
    await deleteProviderConnection(row.id).catch(() => {});
    console.log("[FreePi] removed connection for a session that is no longer on disk:", row.name || row.id);
  }

  return result.filter(Boolean);
}

/** Remove the account behind one connection: session file first, then the row. */
export async function removeFreePiConnection(connection) {
  if (!connection) return false;
  removeFreePiSessionFile(connection.providerSpecificData?.sessionFile || null, connection.accessToken);
  await deleteProviderConnection(connection.id).catch(() => {});
  return true;
}

/** Full sign-out: every session file plus every connection row. */
export async function disconnectFreePi() {
  const sessions = listFreePiSessions();
  for (const session of sessions) removeFreePiSessionFile(session.file, session.token);
  clearFreePiTokenFile();
  const rows = await getProviderConnections({ provider: "freepi" }).catch(() => []);
  for (const row of rows) await deleteProviderConnection(row.id).catch(() => {});
  return sessions.length;
}
