import { getBlockedEntries, setBlockedEntries } from "@/lib/ipAccess";
import { normalizeIp, parseIpBlacklistInput } from "@/shared/utils/ipBlacklist";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ entries: await getBlockedEntries() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON body." }, { status: 400 }); }

  const current = await getBlockedEntries();
  const action = String(body?.action || "add").toLowerCase();
  const message = typeof body?.message === "string" ? body.message.slice(0, 500) : "";
  const { valid, invalid } = parseIpBlacklistInput(body?.ips ?? body?.ip ?? []);

  let next;
  if (action === "remove" || action === "unblock") {
    const remove = new Set(valid.map(normalizeIp));
    next = current.filter((entry) => !remove.has(normalizeIp(entry.ip)));
  } else {
    const byIp = new Map(current.map((entry) => [normalizeIp(entry.ip), entry]));
    for (const ip of valid) {
      const key = normalizeIp(ip);
      byIp.set(key, { ip: key, message: message || byIp.get(key)?.message || "" });
    }
    next = [...byIp.values()];
  }

  const saved = await setBlockedEntries(next);
  return Response.json({ entries: saved, invalid });
}

export async function DELETE(request) {
  const { searchParams } = new URL(request.url);
  const ip = searchParams.get("ip");
  const current = await getBlockedEntries();
  const next = ip ? current.filter((entry) => normalizeIp(entry.ip) !== normalizeIp(ip)) : [];
  return Response.json({ entries: await setBlockedEntries(next) });
}
