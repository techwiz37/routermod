"use client";

import { useCallback, useEffect, useState } from "react";
import AntaresButton from "@/shared/components/AntaresButton";
import AntaresNotice from "@/shared/components/AntaresNotice";
import AntaresPanel from "@/shared/components/AntaresPanel";
import Input from "@/shared/components/Input";
import StarField from "@/shared/components/StarField";
import { getCurrentLocale, onLocaleChange, translate } from "@/i18n/runtime";

const STATUSES = ["pending", "paid", "expired", "cancelled"];
const KINDS = ["topup", "key"];

function compact(value, locale) {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
}

function rupiah(value, locale) {
  return new Intl.NumberFormat(locale === "id" ? "id-ID" : locale, {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);
}

function displayDate(value, locale) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(locale === "id" ? "id-ID" : "en-US", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function statusStyle(status) {
  if (status === "paid") return { borderColor: "var(--t-ok)", color: "var(--t-ok)" };
  if (status === "expired") return { borderColor: "var(--t-danger)", color: "var(--t-danger)" };
  return { borderColor: "var(--t-line)", color: "var(--t-muted)" };
}

function StatusControl({ value, onChange, onSave, saving, disabled, wide = false }) {
  return (
    <div className={`tx-status-control flex items-center gap-2 ${wide ? "w-full" : ""}`}>
      <select
        aria-label={translate("Status")}
        className={`an-input tx-status-select ${wide ? "is-wide h-9" : "h-8"} px-2 text-[12px]`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {STATUSES.map((status) => (
          <option key={status} value={status}>{translate(status)}</option>
        ))}
      </select>
      <button
        type="button"
        className={`an-btn an-ghost ${wide ? "h-9 px-4" : "h-8 px-2.5"} shrink-0 text-[12px]`}
        onClick={onSave}
        disabled={disabled || saving}
      >
        {translate("Save")}
      </button>
    </div>
  );
}

export default function TransactionsPage() {
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [drafts, setDrafts] = useState({});
  const [savingId, setSavingId] = useState("");
  const [locale, setLocale] = useState(getCurrentLocale());

  useEffect(() => onLocaleChange(() => setLocale(getCurrentLocale())), []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (query) params.set("q", query);
    if (kind) params.set("kind", kind);
    if (status) params.set("status", status);
    try {
      const response = await fetch(`/api/transactions?${params}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || translate("Could not load transactions."));
      setRows(data.rows || []);
      setMeta({
        page: Number(data.page) || 1,
        limit: Number(data.limit) || 10,
        total: Number(data.total) || 0,
        totalPages: Number(data.totalPages) || 1,
      });
      setDrafts({});
    } catch (error) {
      setLoadError(error.message || translate("Could not load transactions."));
    } finally {
      setLoading(false);
    }
  }, [page, limit, query, kind, status]);

  useEffect(() => { load(); }, [load]);

  function applyFilters(event) {
    event?.preventDefault();
    setPage(1);
    setQuery(search.trim());
  }

  async function save(row) {
    const key = `${row.kind}:${row.id}`;
    const nextStatus = drafts[key] ?? row.status;
    if (nextStatus === row.status || savingId) return;
    setSavingId(key);
    try {
      const response = await fetch("/api/transactions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: row.kind, id: row.id, status: nextStatus }),
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || translate("Could not update transaction status."));
      setRows((previous) => previous.map((item) => (
        item.id === row.id && item.kind === row.kind ? data.transaction : item
      )));
      setNotice({ variant: "info", text: translate("Transaction status updated.") });
    } catch (error) {
      setNotice({ variant: "danger", text: error.message || translate("Could not update transaction status.") });
    } finally {
      setSavingId("");
    }
  }

  const start = meta.total > 0 ? (meta.page - 1) * meta.limit + 1 : 0;
  const end = Math.min(meta.page * meta.limit, meta.total);

  return (
    <div className="an-scope an-shell flex min-w-0 flex-col gap-4 sm:gap-6">
      <div className="an-shell-bg" aria-hidden>
        <StarField />
      </div>

      <header className="skills-hero">
        <div className="min-w-0 flex-1">
          <p className="an-eyebrow">
            <span className="an-num">14</span>
            <span className="an-rule" />
            <span>{translate("RouterMod · Payments")}</span>
          </p>
          <h1 className="an-h1 text-[clamp(1.6rem,4.6vw,2.3rem)]">{translate("Manage transactions")}</h1>
          <p className="an-hint max-w-[70ch]">
            {translate("Every topup and key order in one ledger. Search, filter, and correct a status when automatic detection needs a manual fix.")}
          </p>
        </div>
        <AntaresButton icon="refresh" variant="ghost" onClick={load} className="w-full sm:w-auto">
          {translate("Refresh")}
        </AntaresButton>
      </header>

      {notice && (
        <AntaresNotice
          variant={notice.variant}
          icon={notice.variant === "danger" ? "error" : "check_circle"}
          action={<button type="button" className="an-btn an-ghost h-8 px-3 text-[12px]" onClick={() => setNotice(null)}>{translate("Dismiss")}</button>}
        >
          {notice.text}
        </AntaresNotice>
      )}

      <AntaresPanel icon="receipt_long" title={translate("Transaction log")} subtitle={translate("{total} transactions").replace("{total}", String(meta.total))}>
        <form onSubmit={applyFilters} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Input
            variant="antares"
            id="tx-search"
            label={translate("Search")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={translate("Code, invoice, mutation, or customer")}
            className="min-w-0 flex-1"
          />
          <label className="flex flex-col gap-1.5 text-[12px] text-[var(--t-muted)]">
            {translate("Type")}
            <select
              className="an-input h-10 min-w-0 sm:w-[150px]"
              value={kind}
              onChange={(event) => { setKind(event.target.value); setPage(1); }}
            >
              <option value="">{translate("All types")}</option>
              {KINDS.map((value) => (
                <option key={value} value={value}>{translate(value === "topup" ? "Topup token" : "Buy key")}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[12px] text-[var(--t-muted)]">
            {translate("Status")}
            <select
              className="an-input h-10 min-w-0 sm:w-[150px]"
              value={status}
              onChange={(event) => { setStatus(event.target.value); setPage(1); }}
            >
              <option value="">{translate("All statuses")}</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>{translate(value)}</option>
              ))}
            </select>
          </label>
          <AntaresButton type="submit" variant="ghost" icon="search" className="w-full sm:w-auto">
            {translate("Apply")}
          </AntaresButton>
        </form>

        {(loading || loadError || rows.length === 0) ? (
          <div className="py-4">
            {loading ? (
              <p className="an-hint">{translate("Loading…")}</p>
            ) : loadError ? (
              <div className="flex flex-col items-start gap-3">
                <p className="an-hint text-[var(--t-danger)]">{loadError}</p>
                <AntaresButton variant="ghost" icon="refresh" onClick={load}>{translate("Retry")}</AntaresButton>
              </div>
            ) : (
              <p className="an-hint">{translate("No transactions found.")}</p>
            )}
          </div>
        ) : (
          <>
            {}
            <div className="mt-4 hidden max-w-full overflow-x-auto custom-scrollbar sm:mt-5 xl:block">
              <table className="w-full table-fixed border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-[var(--t-line-soft)] font-mono text-[10px] uppercase tracking-wide text-[var(--t-dim)]">
                    <th className="w-[9%] py-2.5 pr-3 font-medium">{translate("Code")}</th>
                    <th className="w-[7%] py-2.5 pr-3 font-medium">{translate("Type")}</th>
                    <th className="w-[15%] py-2.5 pr-3 font-medium">{translate("Customer")}</th>
                    <th className="w-[6%] py-2.5 pr-3 font-medium">{translate("Tokens")}</th>
                    <th className="w-[9%] py-2.5 pr-3 font-medium">{translate("Amount")}</th>
                    <th className="w-[8%] py-2.5 pr-3 font-medium">{translate("Status")}</th>
                    <th className="w-[14%] py-2.5 pr-3 font-medium">{translate("Mutation")}</th>
                    <th className="w-[11%] py-2.5 pr-3 font-medium">{translate("Created")}</th>
                    <th className="w-[21%] py-2.5 font-medium">{translate("Action")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const key = `${row.kind}:${row.id}`;
                    const nextStatus = drafts[key] ?? row.status;
                    return (
                      <tr key={key} className="border-b border-[var(--t-line-soft)] last:border-b-0">
                        <td className="py-3 pr-3"><span className="block w-full truncate font-mono font-semibold text-[var(--t-ink)]" title={row.code}>{row.code}</span></td>
                        <td className="py-3 pr-3">{translate(row.kind === "topup" ? "Topup token" : "Buy key")}</td>
                        <td className="py-3 pr-3">
                          <span className="block w-full truncate text-[var(--t-ink)]" title={row.customerName || row.reference}>
                            {row.customerName || row.reference || "—"}
                          </span>
                          <span className="block w-full truncate font-mono text-[10px] text-[var(--t-dim)]" title={row.reference}>{row.reference || "—"}</span>
                        </td>
                        <td className="py-3 pr-3">{row.tokens === 0 ? translate("Unlimited") : compact(row.tokens, locale)}</td>
                        <td className="py-3 pr-3 font-mono">{rupiah(row.amount, locale)}</td>
                        <td className="py-3 pr-3">
                          <span className="rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide" style={statusStyle(row.status)}>
                            {translate(row.status)}
                          </span>
                        </td>
                        <td className="py-3 pr-3"><span className="block w-full truncate font-mono text-[10.5px] text-[var(--t-muted)]" title={row.mutationId || "—"}>{row.mutationId || "—"}</span></td>
                        <td className="py-3 pr-3"><span className="block w-full truncate text-[var(--t-muted)]" title={displayDate(row.createdAt, locale)}>{displayDate(row.createdAt, locale)}</span></td>
                        <td className="py-3">
                          <StatusControl
                            value={nextStatus}
                            onChange={(value) => setDrafts((previous) => ({ ...previous, [key]: value }))}
                            onSave={() => save(row)}
                            saving={savingId === key}
                            disabled={nextStatus === row.status}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {}
            <div className="mt-4 flex flex-col gap-3 sm:mt-5 md:grid md:grid-cols-2 xl:hidden">
              {rows.map((row) => {
                const key = `${row.kind}:${row.id}`;
                const nextStatus = drafts[key] ?? row.status;
                return (
                  <article key={key} className="rounded-[12px] border border-[var(--t-line)] bg-[var(--t-raised)] p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <code className="min-w-0 break-all font-mono text-[12.5px] font-semibold text-[var(--t-ink)]">{row.code}</code>
                      <span className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide" style={statusStyle(row.status)}>
                        {translate(row.status)}
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12px]">
                      <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wide text-[var(--t-dim)]">{translate("Type")}</dt>
                        <dd className="mt-0.5 break-words text-[var(--t-ink)]">{translate(row.kind === "topup" ? "Topup token" : "Buy key")}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wide text-[var(--t-dim)]">{translate("Amount")}</dt>
                        <dd className="mt-0.5 break-words font-mono text-[var(--t-ink)]">{rupiah(row.amount, locale)}</dd>
                      </div>
                      <div className="col-span-2 min-w-0">
                        <dt className="text-[10px] uppercase tracking-wide text-[var(--t-dim)]">{translate("Customer")}</dt>
                        <dd className="mt-0.5 break-all text-[var(--t-ink)]">{row.customerName || row.reference || "—"}</dd>
                      </div>
                      <div className="col-span-2 min-w-0">
                        <dt className="text-[10px] uppercase tracking-wide text-[var(--t-dim)]">{translate("Mutation")}</dt>
                        <dd className="mt-0.5 break-all font-mono text-[11px] text-[var(--t-muted)]">{row.mutationId || "—"}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wide text-[var(--t-dim)]">{translate("Tokens")}</dt>
                        <dd className="mt-0.5 break-words text-[var(--t-ink)]">{row.tokens === 0 ? translate("Unlimited") : compact(row.tokens, locale)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wide text-[var(--t-dim)]">{translate("Created")}</dt>
                        <dd className="mt-0.5 break-words text-[var(--t-ink)]">{displayDate(row.createdAt, locale)}</dd>
                      </div>
                    </dl>
                    <div className="mt-3 flex items-center gap-2 border-t border-[var(--t-line-soft)] pt-3">
                      <StatusControl
                        wide
                        value={nextStatus}
                        onChange={(value) => setDrafts((previous) => ({ ...previous, [key]: value }))}
                        onSave={() => save(row)}
                        saving={savingId === key}
                        disabled={nextStatus === row.status}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}

        <div className="mt-4 flex flex-col gap-3 border-t border-[var(--t-line-soft)] pt-4">
          <p className="an-hint">
            {translate("Showing {from} to {to} of {total}").replace("{from}", String(start)).replace("{to}", String(end)).replace("{total}", String(meta.total))}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex items-center justify-between gap-3 text-[12px] text-[var(--t-muted)] sm:justify-start">
              <span className="whitespace-nowrap">{translate("Rows per page")}</span>
              <select
                className="an-input tx-page-size h-9 px-2 text-[12px]"
                value={limit}
                onChange={(event) => { setLimit(Number(event.target.value)); setPage(1); }}
              >
                {[5, 10, 20, 50].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <button
                type="button"
                className="an-btn an-ghost h-9 justify-self-start px-3 text-[12px]"
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={meta.page <= 1}
              >
                {translate("Previous")}
              </button>
              <span className="text-center font-mono text-[12px] text-[var(--t-muted)]">
                {translate("Page {page} of {pages}").replace("{page}", String(meta.page)).replace("{pages}", String(meta.totalPages))}
              </span>
              <button
                type="button"
                className="an-btn an-ghost h-9 justify-self-end px-3 text-[12px]"
                onClick={() => setPage((value) => Math.min(meta.totalPages, value + 1))}
                disabled={meta.page >= meta.totalPages}
              >
                {translate("Next")}
              </button>
            </div>
          </div>
        </div>
      </AntaresPanel>

      <AntaresPanel icon="info" title={translate("About status edits")}>
        <p className="an-hint">
          {translate("Changing a status only updates this log. It does not credit tokens, create an API key, or claim a payment mutation.")}
        </p>
      </AntaresPanel>
    </div>
  );
}
