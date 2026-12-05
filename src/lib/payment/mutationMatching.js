const PAID_STATUSES = new Set(["settlement", "capture"]);

function parseMs(value) {
  const ms = typeof value === "number" ? value : Date.parse(value || "");
  return Number.isFinite(ms) ? ms : null;
}

export function matchMutations(mutations, invoices) {
  const pending = (invoices || [])
    .filter((invoice) => invoice && invoice.status === "pending")
    .map((invoice) => ({
      invoice,
      createdAtMs: parseMs(invoice.createdAt),
      expiresAtMs: parseMs(invoice.expiresAt),
    }))
    .filter((entry) => entry.createdAtMs != null && entry.expiresAtMs != null)
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  const usedInvoices = new Set();
  const usedMutations = new Set();
  const matches = [];
  const ordered = [...(mutations || [])].sort((a, b) => (parseMs(a?.timestamp) ?? 0) - (parseMs(b?.timestamp) ?? 0));

  for (const mutation of ordered) {
    const status = String(mutation?.status_key || mutation?.status || "").toLowerCase();
    if (!PAID_STATUSES.has(status)) continue;
    const mutationId = String(mutation?.id_trx || "").trim();
    if (!mutationId || usedMutations.has(mutationId)) continue;
    const rawAmount = Number(mutation?.jumlah);
    const amount = Math.round(rawAmount);
    if (!Number.isFinite(rawAmount) || Math.abs(rawAmount - amount) > 0.001 || !Number.isSafeInteger(amount) || amount <= 0) continue;
    const at = parseMs(mutation?.timestamp);
    if (at == null) continue;

    const findCandidates = (value) => pending.filter((candidate) => (
      !usedInvoices.has(candidate.invoice.id)
      && Number(candidate.invoice.amount) === value
      && candidate.createdAtMs <= at
      && candidate.expiresAtMs > at
    ));

    // Primary: the converted amount (gross_amount arrives in sen).
    // Fallback: the raw gross, in case an issuer ever reports plain rupiah.
    let candidates = findCandidates(amount);
    if (candidates.length !== 1) {
      const raw = Number(mutation?.jumlahRaw);
      const rawRounded = Math.round(raw);
      if (Number.isFinite(raw) && rawRounded > 0 && rawRounded !== amount) {
        const rawCandidates = findCandidates(rawRounded);
        if (rawCandidates.length === 1) candidates = rawCandidates;
      }
    }
    if (candidates.length !== 1) continue;
    const entry = candidates[0];
    usedInvoices.add(entry.invoice.id);
    usedMutations.add(mutationId);
    matches.push({ invoice: entry.invoice, mutation });
  }
  return matches;
}
