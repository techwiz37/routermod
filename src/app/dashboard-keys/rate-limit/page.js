"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import KeyDashboardLayout from "../KeyDashboardLayout";
import AntaresSelect from "@/shared/components/AntaresSelect";
import StarField from "@/shared/components/StarField";
import { PagePendingMarker, usePageReady } from "@/shared/components/PageReadyContext";
import { getCurrentLocale, onLocaleChange, translate } from "@/i18n/runtime";

const PAGE_SIZE = 12;

function formatWindow(minutes) {
  const value = Number(minutes) || 1;
  if (value >= 60 && value % 60 === 0) {
    const hours = value / 60;
    return `${hours} ${translate(hours === 1 ? "hour" : "hours")}`;
  }
  return `${value} ${translate(value === 1 ? "min" : "mins")}`;
}

export default function KeyRateLimitPage() {
  const router = useRouter();
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [providerFilter, setProviderFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [locale, setLocale] = useState(getCurrentLocale());
  const [, setLocaleVersion] = useState(0);

  usePageReady(loading);

  useEffect(() => onLocaleChange(() => {
    setLocaleVersion((value) => value + 1);
    setLocale(getCurrentLocale());
  }), []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/public/rate-limits", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (response.status === 401) { router.replace("/login-key"); return; }
        if (!response.ok) throw new Error(data.error || translate("Could not load rate limits."));
        if (!controller.signal.aborted) setModels(data.models || []);
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message || translate("Could not load rate limits."));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [router]);

  const logout = useCallback(async () => {
    await fetch("/api/public/key-dashboard", { method: "DELETE", cache: "no-store" }).catch(() => {});
    router.replace("/login-key");
  }, [router]);

  const providers = useMemo(() => {
    const map = new Map();
    for (const model of models) if (model.provider?.id) map.set(model.provider.id, model.provider.name || model.provider.alias);
    return Array.from(map, ([id, name]) => ({ id, name })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [models]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return models.filter((model) => {
      if (providerFilter && model.provider?.id !== providerFilter) return false;
      if (statusFilter === "limited" && !model.rateLimit) return false;
      if (statusFilter === "unlimited" && model.rateLimit) return false;
      if (!needle) return true;
      return `${model.id} ${model.modelKey} ${model.provider?.name || ""}`.toLowerCase().includes(needle);
    });
  }, [models, query, providerFilter, statusFilter]);

  const limitedCount = models.filter((model) => model.rateLimit).length;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const change = useCallback((setter) => (event) => {
    setter(event.target.value);
    setPage(1);
  }, []);

  return (
    <KeyDashboardLayout onLogout={logout}>
      <div className="an-scope an-shell key-dashboard-page">
        <div className="an-shell-bg" aria-hidden="true"><StarField /></div>
        <PagePendingMarker active={loading} />
        <div className="key-dashboard-main">
          <header className="key-dashboard-title-row">
            <div className="key-dashboard-title-copy">
              <p className="an-eyebrow"><span className="an-num">04</span><span className="an-rule" /><span>{translate("Announcements for your key")}</span></p>
              <h1 className="an-h1">{translate("Rate Limit")}</h1>
              <p className="key-dashboard-key-name">
                {translate("Active models and their session rate limit for this key.")}
              </p>
            </div>
          </header>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { label: translate("Active models"), value: models.length, icon: "smart_toy" },
              { label: translate("With rate limit"), value: limitedCount, icon: "speed" },
              { label: translate("Unlimited"), value: models.length - limitedCount, icon: "all_inclusive" },
            ].map((tile) => (
              <div key={tile.label} className="an-panel flex items-center gap-3 p-4">
                <span className="an-panel-ico" aria-hidden><span className="material-symbols-outlined">{tile.icon}</span></span>
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wide text-text-muted">{tile.label}</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold text-text-main">{tile.value}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="an-panel mt-3">
            <div className="an-panel-head">
              <span className="an-panel-ico" aria-hidden><span className="material-symbols-outlined">speed</span></span>
              <div className="min-w-0 flex-1">
                <h2 className="an-panel-title">{translate("Model rate limits")}</h2>
                <p className="an-panel-sub">{filtered.length} / {models.length} {translate("models")}</p>
              </div>
            </div>

            {loading ? (
              <p className="an-hint p-4">{translate("Loading…")}</p>
            ) : error ? (
              <div className="flex flex-col items-start gap-3 p-4">
                <p className="an-hint text-[var(--t-danger)]">{error}</p>
                <button type="button" className="an-btn an-ghost h-8 px-3 text-[12px]" onClick={() => window.location.reload()}>{translate("Retry")}</button>
              </div>
            ) : models.length === 0 ? (
              <p className="an-hint p-4">{translate("No active models found.")}</p>
            ) : (
              <div className="flex flex-col gap-4 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="relative block min-w-0">
                    <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-text-muted">{translate("Search")}</span>
                    <span className="material-symbols-outlined pointer-events-none absolute bottom-3 left-3 text-[18px] text-text-muted">search</span>
                    <input
                      type="search"
                      value={query}
                      onChange={change(setQuery)}
                      placeholder={translate("Search models or providers")}
                      className="h-11 w-full rounded-[10px] border border-[var(--t-line)] bg-[var(--t-field)] pl-10 pr-3 text-[16px] text-[var(--t-ink)] sm:text-sm placeholder:text-[var(--t-dim)] focus:border-[var(--t-accent)] focus:outline-none"
                    />
                  </label>
                  <div className="min-w-0">
                    <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-text-muted">{translate("Provider")}</span>
                    <AntaresSelect
                      ariaLabel={translate("Provider")}
                      value={providerFilter}
                      onChange={change(setProviderFilter)}
                      options={[
                        { value: "", label: translate("All providers") },
                        ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
                      ]}
                    />
                  </div>
                  <div className="min-w-0">
                    <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-text-muted">{translate("Rate limit")}</span>
                    <AntaresSelect
                      ariaLabel={translate("Rate limit")}
                      value={statusFilter}
                      onChange={change(setStatusFilter)}
                      options={[
                        { value: "all", label: translate("All models") },
                        { value: "limited", label: translate("With rate limit") },
                        { value: "unlimited", label: translate("Unlimited") },
                      ]}
                    />
                  </div>
                </div>

                {filtered.length === 0 ? (
                  <p className="an-hint py-4">{translate("No models match these filters.")}</p>
                ) : (
                  <>
                    <div className="overflow-x-auto rounded-xl border border-[var(--t-line)]">
                      <table className="w-full min-w-[600px] text-left text-xs">
                        <thead className="bg-[var(--t-raised)] text-[10px] uppercase tracking-wide text-text-muted">
                          <tr>
                            <th className="px-3 py-2.5 font-semibold">{translate("Model")}</th>
                            <th className="px-3 py-2.5 font-semibold">{translate("Provider")}</th>
                            <th className="px-3 py-2.5 font-semibold">{translate("Limit")}</th>
                            <th className="px-3 py-2.5 font-semibold">{translate("Status")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--t-line-soft)]">
                          {visible.map((model) => (
                            <tr key={model.id} className="hover:bg-[var(--t-raised)]">
                              <td className="px-3 py-2.5">
                                <code className="block break-all font-mono text-[11.5px] text-text-main">{model.id}</code>
                                <span className="mt-0.5 block break-all font-mono text-[10px] text-text-muted">{model.modelKey}</span>
                              </td>
                              <td className="px-3 py-2.5 text-text-muted">{model.provider?.name || model.provider?.alias || "—"}</td>
                              <td className="px-3 py-2.5">
                                {model.rateLimit ? (
                                  <span className="font-mono text-[11px] text-text-main">
                                    {model.rateLimit.maxRequests} / {formatWindow(model.rateLimit.windowMinutes)}
                                  </span>
                                ) : (
                                  <span className="text-text-muted">—</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5">
                                {model.rateLimit ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
                                    <span className="material-symbols-outlined text-[12px]">speed</span>
                                    {model.rateLimit.source === "provider" ? translate("Provider default") : translate("Configured")}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-green-500/30 bg-green-500/10 px-2 py-0.5 text-[10px] font-semibold text-green-500">
                                    <span className="material-symbols-outlined text-[12px]">all_inclusive</span>
                                    {translate("Unlimited")}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
                      <span>{translate("Showing {from}–{to} of {total}").replace("{from}", String((currentPage - 1) * PAGE_SIZE + 1)).replace("{to}", String(Math.min(currentPage * PAGE_SIZE, filtered.length))).replace("{total}", String(filtered.length))}</span>
                      <span className="flex items-center gap-1">
                        <button type="button" disabled={currentPage <= 1} onClick={() => setPage((value) => value - 1)} className="an-btn an-ghost h-7 px-2 text-[11px] disabled:opacity-40">‹</button>
                        <span className="font-mono">{currentPage} / {pages}</span>
                        <button type="button" disabled={currentPage >= pages} onClick={() => setPage((value) => value + 1)} className="an-btn an-ghost h-7 px-2 text-[11px] disabled:opacity-40">›</button>
                      </span>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </KeyDashboardLayout>
  );
}
