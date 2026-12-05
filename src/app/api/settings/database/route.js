import { NextResponse } from "next/server";
import { exportDb, getProviderConnections, getSettings, importDb } from "@/lib/localDb";
import { getConnectionRemovalSummary, validateDatabaseImportPayload } from "@/lib/db/importSafety";
import { applyOutboundProxyEnv } from "@/lib/network/outboundProxy";
import { verifyDashboardPassword } from "@/lib/auth/dashboardSession";

const CLI_TOKEN_HEADER = "x-9r-cli-token";
const PASSWORD_HEADER = "x-9r-password";

function isCliRequest(request) {
  return Boolean(request.headers.get(CLI_TOKEN_HEADER));
}

function countConnectionsByProvider(connections = []) {
  return connections.reduce((counts, connection) => {
    const provider = connection?.provider || "unknown";
    counts[provider] = (counts[provider] || 0) + 1;
    return counts;
  }, {});
}

export async function GET(request) {
  try {
    if (!isCliRequest(request) && !(await verifyDashboardPassword(request.headers.get(PASSWORD_HEADER)))) {
      return NextResponse.json({ error: "Invalid password" }, { status: 401 });
    }
    const payload = await exportDb();
    return NextResponse.json(payload);
  } catch (error) {
    console.log("Error exporting database:", error);
    return NextResponse.json({ error: "Failed to export database" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const { password, confirmConnectionReplacement, ...payload } = await request.json();
    if (!isCliRequest(request) && !(await verifyDashboardPassword(password))) {
      return NextResponse.json({ error: "Invalid password" }, { status: 401 });
    }
    validateDatabaseImportPayload(payload);
    const existingConnections = await getProviderConnections();
    const removalSummary = getConnectionRemovalSummary(existingConnections, payload.providerConnections);
    if (removalSummary.count > 0 && confirmConnectionReplacement !== true) {
      return NextResponse.json({
        error: `This backup would remove ${removalSummary.count} existing provider connection(s).`,
        code: "CONNECTION_REPLACEMENT_CONFIRMATION_REQUIRED",
        removedConnections: removalSummary.count,
        removedByProvider: removalSummary.byProvider,
      }, { status: 409 });
    }

    const imported = await importDb(payload);
    console.warn("[Settings][DatabaseImport] Provider connections replaced:", JSON.stringify({
      before: countConnectionsByProvider(existingConnections),
      after: countConnectionsByProvider(imported.providerConnections),
    }));

    try {
      const settings = await getSettings();
      applyOutboundProxyEnv(settings);
    } catch (err) {
      console.warn("[Settings][DatabaseImport] Failed to re-apply outbound proxy env:", err);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.log("Error importing database:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to import database" },
      { status: 400 }
    );
  }
}
