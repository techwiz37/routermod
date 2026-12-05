import {
  createProviderConnection,
  deleteProviderConnection,
  getProviderConnections,
  updateProviderConnection,
} from "@/lib/localDb";

const FREEPI_API = process.env.FREEPI_API_BASE_URL || "https://api.freepi.ai";
const ACCOUNT_CACHE_MS = 10 * 60 * 1000;
const DB_SESSIONS_ENV = "ROUTERMOD_FREEPI_DB_SESSIONS";
const SESSION_SYNC_INTERVAL_MS = 5000;

const accountCache = globalThis.__routermodFreePiAccountCache || (globalThis.__routermodFreePiAccountCache = new Map());

function safeSlug(value, fallback) {
  const slug = String(value || "")
    .replace(/[^a-z0-9._@-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .toLowerCase();
  return slug || fallback;
}

export async function listFreePiConnections() {
  const connections = await getProviderConnections({ provider: "freepi" });
  const cleaned = await Promise.all(connections.map(async (connection) => {
    const data = connection.providerSpecificData;
    if (!data || (!Object.hasOwn(data, "sessionFile") && !Object.hasOwn(data, "sessionKey"))) return connection;
    const providerSpecificData = { ...data };
    delete providerSpecificData.sessionFile;
    delete providerSpecificData.sessionKey;
    return updateProviderConnection(connection.id, { providerSpecificData });
  }));
  return cleaned.filter(Boolean);
}

/** FreePi OAuth tokens are stored in the same SQLite connection rows as other providers. */
export async function listFreePiSessions() {
  const connections = await listFreePiConnections();
  const sessions = [];
  const seen = new Set();

  for (const connection of connections) {
    const token = typeof connection.accessToken === "string" ? connection.accessToken.trim() : "";
    if (!connection.isActive || !token || seen.has(token)) continue;
    seen.add(token);
    sessions.push({
      token,
      key: `db:${connection.id}`,
      label: safeSlug(connection.name || connection.email, `freepi-${connection.id.slice(0, 8)}`),
      connectionId: connection.id,
    });
  }

  return sessions;
}

export async function readFreePiToken() {
  return (await listFreePiSessions())[0]?.token || null;
}

export async function refreshFreePiSessionEnvironment() {
  const sessions = await listFreePiSessions();
  process.env[DB_SESSIONS_ENV] = sessions.map(({ label, token }) => `${label}=${token}`).join(",");
  return sessions;
}

export function startFreePiSessionSync() {
  const state = globalThis.__routermodFreePiSessionSync || (globalThis.__routermodFreePiSessionSync = { timer: null, syncing: false });
  if (state.timer) return;

  const sync = () => {
    if (state.syncing) return;
    state.syncing = true;
    refreshFreePiSessionEnvironment()
      .catch((error) => console.error("[FreePi] database session sync failed:", error.message))
      .finally(() => { state.syncing = false; });
  };

  sync();
  state.timer = setInterval(sync, SESSION_SYNC_INTERVAL_MS);
  if (state.timer.unref) state.timer.unref();
}

export async function saveFreePiConnection(token, identity = {}) {
  if (typeof token !== "string" || !token.trim()) {
    throw new TypeError("FreePi returned an empty access token");
  }

  const label = typeof identity.label === "string" ? identity.label.trim() : "";
  const email = typeof identity.email === "string" ? identity.email.trim() : "";
  const connections = await listFreePiConnections();
  const existing = connections.find((connection) => connection.accessToken === token)
    || (email ? connections.find((connection) => connection.email === email) : null)
    || null;
  let connection;

  if (existing) {
    const providerSpecificData = { ...(existing.providerSpecificData || {}) };
    delete providerSpecificData.sessionFile;
    delete providerSpecificData.sessionKey;
    if (label) providerSpecificData.autoName = label;
    const ownsName = !existing.name || existing.name === existing.providerSpecificData?.autoName || existing.name === "FreePi";
    connection = await updateProviderConnection(existing.id, {
      accessToken: token,
      testStatus: "active",
      isActive: true,
      providerSpecificData,
      ...(email ? { email } : {}),
      ...(label && ownsName ? { name: label } : {}),
    });
  } else {
    connection = await createProviderConnection({
      provider: "freepi",
      authType: "oauth",
      accessToken: token,
      name: label || undefined,
      email: email || undefined,
      providerSpecificData: label ? { autoName: label } : undefined,
      testStatus: "active",
    });
  }

  await refreshFreePiSessionEnvironment();
  return connection;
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

/** Remove the account behind one connection and update the bridge environment. */
export async function removeFreePiConnection(connection) {
  if (!connection) return false;
  await deleteProviderConnection(connection.id);
  await refreshFreePiSessionEnvironment();
  return true;
}

/** Full sign-out: remove every FreePi connection from the database. */
export async function disconnectFreePi() {
  const connections = await listFreePiConnections();
  for (const connection of connections) await deleteProviderConnection(connection.id);
  await refreshFreePiSessionEnvironment();
  return connections.length;
}
