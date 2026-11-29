export const TUNNEL_WORKER_URL = (process.env.TUNNEL_WORKER_URL || "https://abc-tunnel.us").replace(/\/+$/, "");

export const CF_API = "https://api.cloudflare.com/client/v4";
export const CF_TOKEN = process.env.CF_API_TOKEN || "";
export const CF_ZONE = process.env.CF_ZONE_ID || "";
export const CF_PUBLIC_DOMAIN = process.env.CF_PUBLIC_DOMAIN || new URL(TUNNEL_WORKER_URL).hostname;

export const HEALTH_CHECK = {
  intervalMs: 2000,
  timeoutMs: 60000,
  fetchTimeoutMs: 5000,
  dnsTimeoutMs: 2000,
};
