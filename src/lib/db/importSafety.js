export function validateDatabaseImportPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Invalid database payload");
  }
  if (!Array.isArray(payload.providerConnections)) {
    throw new Error("Invalid database payload: providerConnections must be an array");
  }
  if (payload.providerConnections.some((connection) =>
    !connection ||
    typeof connection !== "object" ||
    Array.isArray(connection) ||
    typeof connection.id !== "string" ||
    !connection.id.trim() ||
    typeof connection.provider !== "string" ||
    !connection.provider.trim()
  )) {
    throw new Error("Invalid database payload: providerConnections contains an invalid entry");
  }
  
  // Validate payment data if present
  if (payload.plans !== undefined) {
    if (!Array.isArray(payload.plans)) {
      throw new Error("Invalid database payload: plans must be an array");
    }
    for (const plan of payload.plans) {
      if (!plan || typeof plan !== "object" || typeof plan.id !== "string") {
        throw new Error("Invalid database payload: plans contains invalid entry");
      }
    }
  }
  
  if (payload.topupInvoices !== undefined) {
    if (!Array.isArray(payload.topupInvoices)) {
      throw new Error("Invalid database payload: topupInvoices must be an array");
    }
    for (const inv of payload.topupInvoices) {
      if (!inv || typeof inv !== "object" || typeof inv.id !== "string") {
        throw new Error("Invalid database payload: topupInvoices contains invalid entry");
      }
    }
  }
  
  if (payload.keyPurchaseInvoices !== undefined) {
    if (!Array.isArray(payload.keyPurchaseInvoices)) {
      throw new Error("Invalid database payload: keyPurchaseInvoices must be an array");
    }
    for (const inv of payload.keyPurchaseInvoices) {
      if (!inv || typeof inv !== "object" || typeof inv.id !== "string") {
        throw new Error("Invalid database payload: keyPurchaseInvoices contains invalid entry");
      }
    }
  }
  
  if (payload.paymentSettlements !== undefined) {
    if (!Array.isArray(payload.paymentSettlements)) {
      throw new Error("Invalid database payload: paymentSettlements must be an array");
    }
  }
}

export function getConnectionRemovalSummary(existingConnections, incomingConnections) {
  const incomingIds = new Set(incomingConnections.map((connection) => connection.id));
  const removedByProvider = new Map();

  for (const connection of existingConnections) {
    if (incomingIds.has(connection.id)) continue;
    const provider = connection.providerSpecificData?.nodeName || connection.provider || "unknown";
    removedByProvider.set(provider, (removedByProvider.get(provider) || 0) + 1);
  }

  return {
    count: [...removedByProvider.values()].reduce((total, count) => total + count, 0),
    byProvider: Object.fromEntries(removedByProvider),
  };
}
