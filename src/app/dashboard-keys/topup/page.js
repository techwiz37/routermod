"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import KeyDashboardLayout from "../KeyDashboardLayout";
import AntaresButton from "@/shared/components/AntaresButton";
import AntaresNotice from "@/shared/components/AntaresNotice";
import AntaresPanel from "@/shared/components/AntaresPanel";
import AntaresStat from "@/shared/components/AntaresStat";
import StarField from "@/shared/components/StarField";
import { SOCIAL_LINKS } from "@/shared/components/SocialIcons";
import { PagePendingMarker, usePageReady } from "@/shared/components/PageReadyContext";
import { getCurrentLocale, onLocaleChange, translate, translateServerMessage } from "@/i18n/runtime";
import { TOPUP_VALIDITY_DAYS } from "@/shared/constants/tokenPackages.js";

function compact(value, locale) {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value || 0);
}

function displayDate(value, dateOnly = false) {
  if (!value) return translate("Not available");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return translate("Not available");
  const locale = getCurrentLocale();
  return dateOnly
    ? date.toLocaleDateString(locale === "id" ? "id-ID" : locale, { timeZone: "Asia/Jakarta" })
    : date.toLocaleString(locale === "id" ? "id-ID" : locale, { timeZone: "Asia/Jakarta" });
}

function toneFor(percent) {
  if (percent == null) return "none";
  if (percent >= 90) return "danger";
  if (percent >= 70) return "warn";
  return "ok";
}

const STATUS_META = {
  pending: { label: "Awaiting payment", tone: "warn", icon: "schedule" },
  paid: { label: "Paid", tone: "ok", icon: "check_circle" },
  expired: { label: "Failed", tone: "muted", icon: "event_busy" },
  cancelled: { label: "Cancelled", tone: "muted", icon: "block" },
};

export default function TopupTokenPage() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [plans, setPlans] = useState([]);
  const [topup, setTopup] = useState({ tokens: 0, expiresAt: null, effectiveTokenLimit: 0, keyExpiresAt: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [selected, setSelected] = useState("");
  const [activeInvoice, setActiveInvoice] = useState(null);
  const [qris, setQris] = useState(null);
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [, setLocaleVersion] = useState(0);
  const syncedOnce = useRef(false);

  usePageReady(loading);

  useEffect(() => onLocaleChange(() => setLocaleVersion((value) => value + 1)), []);

  const load = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const [billingResponse, invoiceResponse, plansData] = await Promise.all([
        fetch("/api/public/billing?period=7d", { cache: "no-store", signal }),
        fetch("/api/public/topup/invoices", { cache: "no-store", signal }),
        fetch("/api/public/plans", { cache: "no-store", signal })
          .then((response) => response.json())
          .catch(() => null),
      ]);
      if (billingResponse.status === 401 || invoiceResponse.status === 401) {
        router.replace("/login-key");
        return;
      }
      const billing = await billingResponse.json().catch(() => ({}));
      const invoiceData = await invoiceResponse.json().catch(() => ({}));
      if (!billingResponse.ok) throw new Error(billing.error || translate("Could not load your token quota."));
      if (!invoiceResponse.ok) throw new Error(invoiceData.error || translate("Could not load your topup invoices."));
      setData(billing);
      setInvoices(invoiceData.invoices || []);
      setPlans(Array.isArray(plansData?.plans) ? plansData.plans : []);
      setTopup(invoiceData.topup || { tokens: 0, expiresAt: null, effectiveTokenLimit: 0, keyExpiresAt: null });
      setQris(invoiceData.qris || null);
    } catch (loadError) {
      if (loadError.name !== "AbortError") setError(translateServerMessage(loadError.message) || translate("Could not load your token quota."));
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const refreshBilling = useCallback(async () => {
    const response = await fetch("/api/public/billing?period=7d", { cache: "no-store" }).catch(() => null);
    if (!response?.ok) return;
    const result = await response.json().catch(() => null);
    if (result) setData(result);
  }, []);

  const syncNow = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setChecking(true);
    try {
      const response = await fetch("/api/public/topup/sync", { method: "POST", cache: "no-store" });
      if (response.status === 401) { router.replace("/login-key"); return; }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || translate("Could not check the payment status."));
      if (Array.isArray(result.invoices)) {
        setInvoices(result.invoices);
        setActiveInvoice((current) => {
          if (!current) return current;
          const fresh = result.invoices.find((invoice) => invoice.id === current.id);
          return fresh ? { ...current, ...fresh } : current;
        });
      }
      if (result.topup) setTopup(result.topup);
      if (result.settled > 0) {
        const extendedTo = result.keyExtendedTo;
        setNotice({
          variant: "info",
          text: extendedTo
            ? translate("Payment received. Tokens were added and your key is now active until {date}.").replace("{date}", displayDate(extendedTo))
            : translate("Payment received. Your tokens were added automatically."),
        });
        await refreshBilling();
      }
      return result;
    } catch (syncError) {
      if (!silent) setNotice({ variant: "danger", text: translateServerMessage(syncError.message) });
      return null;
    } finally {
      if (!silent) setChecking(false);
    }
  }, [refreshBilling, router]);

  const hasPending = useMemo(() => invoices.some((invoice) => invoice.status === "pending"), [invoices]);
  useEffect(() => {
    if (!hasPending) return undefined;
    const timer = window.setInterval(() => { syncNow({ silent: true }); }, 10000);
    return () => window.clearInterval(timer);
  }, [hasPending, syncNow]);

  const logout = async () => {
    await fetch("/api/public/key-dashboard", { method: "DELETE", cache: "no-store" }).catch(() => {});
    router.replace("/login-key");
  };

  const tokenLimit = Number(data?.limits?.tokenLimit) || 0;
  const cycle = data?.cycle;
  const used = Number(cycle?.tokensUsed) || 0;
  const percent = cycle?.tokenPercent;
  const remaining = tokenLimit > 0 ? Math.max(0, tokenLimit - used) : null;
  const locale = getCurrentLocale();
  const packValidity = (days) => (days === 1 ? translate("Valid 1 day") : translate("Valid {days} days").replace("{days}", String(days)));
  const keyExpiresAt = topup.keyExpiresAt || data?.key?.expiresAt || null;
  const keyPlan = data?.limits?.plan === "payg" ? "payg" : "standard";
  // Pay As You Go packages are only available once the key's token quota is used up.
  // (Expired keys cannot reach this page — the key session rejects them.)
  const paygBlocked = (pkg) =>
    pkg.planType === "payg" && keyPlan !== "payg"
      && (remaining === null || remaining > 0);

  const rupiah = (value) => new Intl.NumberFormat(locale === "id" ? "id-ID" : locale, {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

  const createInvoice = async (packageId) => {
    const pkg = plans.find((entry) => entry.id === packageId);
    if (!pkg || paygBlocked(pkg)) return;
    setCreating(true);
    setNotice(null);
    try {
      const response = await fetch("/api/public/topup/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageId }),
      });
      if (response.status === 401) { router.replace("/login-key"); return; }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (result.invoice) {
          setActiveInvoice(result.invoice);
          setQris(result.qris || null);
        }
        throw new Error(result.error || translate("Failed to create the topup invoice."));
      }
      setActiveInvoice(result.invoice);
      setQris(result.qris || null);
      if (result.topup) setTopup(result.topup);
      setNotice({
        variant: "info",
        text: result.reused
          ? translate("You already have a pending invoice for this package. It is shown below.")
          : translate("Invoice created. Scan the QRIS and pay the exact amount."),
      });
      const list = await fetch("/api/public/topup/invoices", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      if (list?.invoices) setInvoices(list.invoices);
    } catch (createError) {
      setNotice({ variant: "danger", text: translateServerMessage(createError.message) });
    } finally {
      setCreating(false);
    }
  };

  const cancelPending = async () => {
    if (!activeInvoice || activeInvoice.status !== "pending") return;
    setChecking(true);
    try {
      const response = await fetch(`/api/public/topup/invoices?invoiceId=${encodeURIComponent(activeInvoice.id)}`, {
        method: "DELETE",
        cache: "no-store",
      });
      if (response.status === 401) { router.replace("/login-key"); return; }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || translate("Could not cancel the pending topup invoice."));
      setNotice({ variant: "info", text: translate("Pending topup invoice cancelled. You can create a new one now.") });
      setActiveInvoice(null);
      setQris(null);
      const list = await fetch("/api/public/topup/invoices", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      if (list?.invoices) setInvoices(list.invoices);
      if (list?.topup) setTopup(list.topup);
    } catch (cancelError) {
      setNotice({ variant: "danger", text: translateServerMessage(cancelError.message) });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (loading || activeInvoice) return;
    const pending = invoices.find((invoice) => invoice.status === "pending");
    if (!pending) return;
    setSelected(pending.packageId);
    setActiveInvoice(pending);
  }, [loading, invoices, activeInvoice]);

  useEffect(() => {
    if (loading || syncedOnce.current) return;
    syncedOnce.current = true;
    syncNow({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  const activeMeta = activeInvoice ? (STATUS_META[activeInvoice.status] || STATUS_META.pending) : null;
  const hasPendingTopup = invoices.some((invoice) => invoice.status === "pending");

  return (
    <KeyDashboardLayout onLogout={logout}>
      <div className="an-scope an-shell key-dashboard-page topup-page">
        <div className="an-shell-bg" aria-hidden="true"><StarField /></div>
        <PagePendingMarker active={loading} />
        <div className="key-dashboard-main">
          <header className="key-dashboard-title-row">
            <div className="key-dashboard-title-copy">
              <p className="an-eyebrow"><span className="an-num">05</span><span className="an-rule" /><span>{translate("Token balance")}</span></p>
              <h1 className="an-h1">{translate("Topup Token")}</h1>
              <p className="an-hint key-dashboard-intro">{translate("Pick a token package, pay the exact amount with QRIS, and your tokens are added automatically. While your key is still active, every topup also extends its active period by the package's validity period.")}</p>
            </div>
            <AntaresButton type="button" variant="ghost" icon="refresh" loading={loading} onClick={() => load()}>
              {translate("Refresh status")}
            </AntaresButton>
          </header>

          {error && (
            <AntaresNotice
              variant="danger"
              icon="error"
              className="topup-notice"
              action={<AntaresButton type="button" variant="ghost" size="sm" onClick={() => load()}>{translate("Retry")}</AntaresButton>}
            >
              <p>{error}</p>
            </AntaresNotice>
          )}

          {notice && (
            <AntaresNotice variant={notice.variant} icon={notice.variant === "danger" ? "error" : "check_circle"} className="topup-notice">
              <p>{notice.text}</p>
            </AntaresNotice>
          )}

          {data && (
            <div className="topup-content">
              <section aria-label={translate("Token quota status")} className="topup-stats">
                <AntaresStat
                  icon="add_card"
                  label={translate("Active topup")}
                  value={topup.tokens > 0 ? compact(topup.tokens, locale) : "—"}
                  foot={topup.expiresAt
                    ? `${translate("Valid until")} ${displayDate(topup.expiresAt, true)}`
                    : translate("No active topup")}
                  tone={topup.tokens > 0 ? "ok" : "default"}
                />
                <AntaresStat
                  icon="event"
                  label={translate("Key active until")}
                  value={keyExpiresAt ? displayDate(keyExpiresAt, true) : translate("Lifetime")}
                  foot={data.key?.name
                    ? `${data.key.name}${data.key.masked ? ` · ${data.key.masked}` : ""}`
                    : translate("No expiry set")}
                  tone={keyExpiresAt ? "ok" : "default"}
                />
                <AntaresStat
                  icon="token"
                  label={translate("Used this cycle")}
                  value={compact(used, locale)}
                  foot={`${translate("of")} ${tokenLimit > 0 ? compact(tokenLimit, locale) : translate("Unlimited")}`}
                />
                <AntaresStat
                  icon="savings"
                  label={translate("Tokens left")}
                  value={remaining == null ? "—" : compact(remaining, locale)}
                  foot={translate(cycle?.window || "24h")}
                  tone={remaining == null ? "default" : percent >= 90 ? "danger" : percent >= 70 ? "warn" : "ok"}
                />
              </section>

              <AntaresPanel
                className="topup-packs-panel"
                icon="sell"
                title={translate("Choose a token package")}
                subtitle={translate("Tokens are valid for the chosen package's period after payment. While your key is still active, each topup also extends its active period by the same period.")}
              >
                <div className="topup-packs" role="radiogroup" aria-label={translate("Choose a token package")}>
                  {plans.map((pkg) => {
                    const isSelected = selected === pkg.id;
                    const isPayg = pkg.planType === "payg";
                    const blocked = paygBlocked(pkg);
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={blocked}
                        className={`topup-pack${isSelected ? " is-selected" : ""}${blocked ? " is-disabled" : ""}`}
                        onClick={() => { if (!blocked) setSelected(pkg.id); }}
                        title={blocked ? translate("Pay As You Go is only available once your token quota is used up.") : undefined}
                      >
                        <span className="topup-pack-tokens">
                          {isPayg ? (
                            <><small>USD </small>{Number(pkg.balanceUsd || 0).toFixed(2)}<small> {translate("balance")}</small></>
                          ) : (
                            <>{pkg.tokens === 0 ? translate("Unlimited") : compact(pkg.tokens, locale)}<small> {translate("tokens")}</small></>
                          )}
                        </span>
                        <span className="topup-pack-price">{rupiah(pkg.price)}</span>
                        <span className="topup-pack-note">
                          {isPayg
                            ? translate("Key valid for 3 days, balance deducted per request")
                            : packValidity(pkg.validityDays || TOPUP_VALIDITY_DAYS)}
                        </span>
                        <span className="material-symbols-outlined topup-pack-check" aria-hidden="true">
                          {isSelected ? "check_circle" : "radio_button_unchecked"}
                        </span>
                      </button>
                    );
                  })}
                  {plans.length === 0 && (
                    <p className="an-hint">{translate("No packages are available right now. Please check back later.")}</p>
                  )}
                </div>
                <div className="topup-pack-actions">
                  <AntaresButton
                    type="button"
                    icon="qr_code_2"
                    loading={creating}
                    disabled={!selected || hasPendingTopup}
                    onClick={() => createInvoice(selected)}
                  >
                    {translate("Create QRIS invoice")}
                  </AntaresButton>
                  <p className="topup-pack-hint">{translate("The invoice amount comes from the package you pick. The QR code is the merchant's static QRIS.")}</p>
                </div>
              </AntaresPanel>

              <AntaresPanel
                className="topup-invoice-panel"
                icon="qr_code_2"
                title={translate("Payment invoice")}
                subtitle={activeInvoice
                  ? `${activeInvoice.code} · ${displayDate(activeInvoice.createdAt)}`
                  : translate("Create an invoice to see the QR code.")}
                action={activeMeta ? (
                  <span className={`topup-status ${activeMeta.tone}`}>
                    <span className="material-symbols-outlined" aria-hidden="true">{activeMeta.icon}</span>
                    {translate(activeMeta.label)}
                  </span>
                ) : null}
              >
                {!activeInvoice && (
                  <div className="topup-empty">
                    <span className="material-symbols-outlined" aria-hidden="true">receipt_long</span>
                    <p>{translate("No invoice selected yet. Pick a package above, then create the QRIS invoice.")}</p>
                  </div>
                )}

                {activeInvoice && (
                  <div className={`topup-invoice${activeInvoice.status !== "pending" ? " is-settled" : ""}`}>
                    {activeInvoice.status === "pending" && qris?.dataUrl && (
                      <div className="topup-invoice-qr">
                        <img src={qris.dataUrl} alt={translate("Static merchant QRIS")} />
                      </div>
                    )}
                    <div className="topup-invoice-info">
                      <p className="pay-label">{translate("Exact amount")}</p>
                      <p className="topup-invoice-total">{rupiah(activeInvoice.amount)}</p>
                      {qris?.merchant && <p className="topup-invoice-merchant">{qris.merchant}</p>}

                      <dl className="topup-invoice-meta">
                        <div><dt>{translate("Invoice code")}</dt><dd>{activeInvoice.code}</dd></div>
                        <div><dt>{translate("Tokens")}</dt><dd>{activeInvoice.tokens === 0 ? translate("Unlimited") : compact(activeInvoice.tokens, locale)}</dd></div>
                        <div><dt>{translate("Created")}</dt><dd>{displayDate(activeInvoice.createdAt)}</dd></div>
                        <div><dt>{translate("Expires")}</dt><dd>{displayDate(activeInvoice.expiresAt)}</dd></div>
                      </dl>

                      {activeInvoice.status === "pending" && (
                        <>
                          <div className="topup-invoice-actions">
                            <AntaresButton type="button" icon="sync" loading={checking} onClick={() => syncNow()}>
                              {translate("Check payment")}
                            </AntaresButton>
                            {qris?.dataUrl && (
                              <a
                                className="an-btn an-ghost inline-flex h-10 items-center justify-center gap-2 rounded-[10px] px-4 text-[13px] font-medium"
                                href={qris.dataUrl}
                                download={`QRIS-${activeInvoice.code}.png`}
                              >
                                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">download</span>
                                {translate("Download QR")}
                              </a>
                            )}
                          </div>
                          <button
                            type="button"
                            className="mx-auto h-8 rounded-[8px] px-3 text-[12px] text-[var(--t-muted)] hover:bg-[var(--t-raised)] hover:text-[var(--t-ink)]"
                            onClick={cancelPending}
                            disabled={checking}
                          >
                            {translate("Cancel invoice")}
                          </button>
                          <p className="pay-hint">{translate("Pay the exact amount shown. Tokens are credited automatically once the payment is detected within 20 minutes. If not detected, the invoice is marked failed.")}</p>
                        </>
                      )}

                      {activeInvoice.status === "paid" && (
                        <AntaresNotice variant="info" icon="check_circle" className="mt-3">
                          <p>{translate("Payment received. Your tokens were added automatically.")}</p>
                        </AntaresNotice>
                      )}

                      {activeInvoice.status === "expired" && (
                        <AntaresNotice variant="warn" icon="event_busy" className="mt-3">
                          <p>{translate("This invoice failed because payment was not detected within 20 minutes. Create a new invoice to continue.")}</p>
                        </AntaresNotice>
                      )}
                    </div>
                  </div>
                )}
              </AntaresPanel>

              {invoices.length > 0 && (
                <AntaresPanel
                  className="topup-history-panel"
                  icon="history"
                  title={translate("Invoice history")}
                  subtitle={translate("Your most recent topup invoices.")}
                >
                  <ul className="topup-history" tabIndex={0} aria-label={translate("Invoice history")}>
                    {invoices.map((invoice) => {
                      const meta = STATUS_META[invoice.status] || STATUS_META.pending;
                      return (
                        <li key={invoice.id} className={activeInvoice?.id === invoice.id ? "is-active" : ""}>
                          <div className="topup-history-main">
                            <span className="topup-history-code">{invoice.code}</span>
                            <span className="topup-history-tokens">{compact(invoice.tokens, locale)} {translate("tokens")}</span>
                          </div>
                          <div className="topup-history-side">
                            <span className="topup-history-amount">{rupiah(invoice.amount)}</span>
                            <span className={`topup-status ${meta.tone}`}>
                              <span className="material-symbols-outlined" aria-hidden="true">{meta.icon}</span>
                              {translate(meta.label)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </AntaresPanel>
              )}

              <AntaresPanel
                className="topup-quota"
                icon="data_usage"
                title={translate("Current token quota")}
                subtitle={tokenLimit > 0
                  ? translate("Cycle usage for this key · resets {time}").replace("{time}", displayDate(cycle?.resetAt))
                  : translate("No token limit is set for this key")}
                action={tokenLimit > 0 ? (
                  <span className={`billing-status ${toneFor(percent)}`}>
                    <span className="material-symbols-outlined" aria-hidden="true">{percent >= 90 ? "error" : percent >= 70 ? "warning" : "check_circle"}</span>
                    {Math.round(percent || 0)}% {translate("used")}
                  </span>
                ) : <span className="billing-status none">{translate("Unlimited")}</span>}
              >
                {tokenLimit > 0 && (
                  <div className={`billing-progress ${toneFor(percent)}`} role="progressbar" aria-valuenow={Math.round(percent || 0)} aria-valuemin={0} aria-valuemax={100}>
                    <span style={{ width: `${percent || 0}%` }} />
                  </div>
                )}
                <p className="topup-quota-note">
                  {translate("Topup tokens are added to your quota automatically and stay usable for the chosen package's validity period. If your key is still active, its active period is extended by the same period.")}
                </p>
              </AntaresPanel>

              <section className="topup-grid">
                <AntaresPanel
                  icon="bolt"
                  title={translate("Automatic topup")}
                  subtitle={translate("No manual confirmation needed.")}
                >
                  <ul className="topup-auto">
                    <li>
                      <span className="material-symbols-outlined" aria-hidden="true">qr_code_scanner</span>
                      <p>{translate("Your invoice code and exact amount identify the payment automatically.")}</p>
                    </li>
                    <li>
                      <span className="material-symbols-outlined" aria-hidden="true">bolt</span>
                      <p>{translate("Tokens are credited and your key active period grows by the package's validity period as soon as the payment is detected.")}</p>
                    </li>
                    <li>
                      <span className="material-symbols-outlined" aria-hidden="true">support_agent</span>
                      <p>{translate("Only contact us if the payment is still not detected after a few minutes.")}</p>
                    </li>
                  </ul>
                </AntaresPanel>

                <AntaresPanel
                  icon="chat"
                  title={translate("Contact administrator")}
                  subtitle={translate("Contact us if a payment is not detected. Include your invoice code so we can check it.")}
                >
                  <div className="topup-contact-actions">
                    <a
                      className="an-btn an-primary inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] px-4 text-[13px] font-medium"
                      href={SOCIAL_LINKS.whatsapp}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">chat</span>
                      {translate("Chat on WhatsApp")}
                    </a>
                    <a
                      className="an-btn an-ghost inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] px-4 text-[13px] font-medium"
                      href={SOCIAL_LINKS.telegram}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">send</span>
                      {translate("Chat on Telegram")}
                    </a>
                  </div>
                </AntaresPanel>
              </section>

              <AntaresPanel icon="list_alt" title={translate("How it works")} subtitle={translate("Three short steps to top up your token quota.")}>
                <ol className="topup-steps">
                  <li><span>1</span><p>{translate("Pick a token package, then create a QRIS invoice.")}</p></li>
                  <li><span>2</span><p>{translate("Scan the static QRIS and pay the exact invoice amount.")}</p></li>
                  <li><span>3</span><p>{translate("Tokens are credited automatically once the payment is detected, stay valid for the package's validity period, and your key active period grows by the same period while it is still active.")}</p></li>
                </ol>
              </AntaresPanel>
            </div>
          )}
        </div>
      </div>
    </KeyDashboardLayout>
  );
}
