"use client";

import { useCallback, useEffect, useState } from "react";
import AntaresButton from "@/shared/components/AntaresButton";
import AntaresModal from "@/shared/components/AntaresModal";
import AntaresNotice from "@/shared/components/AntaresNotice";
import AntaresPanel from "@/shared/components/AntaresPanel";
import AntaresSwitch from "@/shared/components/AntaresSwitch";
import Input from "@/shared/components/Input";
import StarField from "@/shared/components/StarField";
import { ConfirmModal } from "@/shared/components/Modal";
import { getCurrentLocale, onLocaleChange, translate } from "@/i18n/runtime";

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

const EMPTY_FORM = () => ({ label: "", tokens: "", price: "", sortOrder: "", validityDays: "30", isReferral: false, planType: "standard", balanceUsd: "" });

export default function PlansPage() {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [locale, setLocale] = useState(getCurrentLocale());

  useEffect(() => onLocaleChange(() => setLocale(getCurrentLocale())), []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/plans", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || translate("Could not load packages."));
      setPlans(data.plans || []);
    } catch (error) {
      setLoadError(error.message || translate("Could not load packages."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM());
    setFormError("");
    setEditorOpen(true);
  }

  function openEdit(plan) {
    setEditing(plan);
    setForm({
      label: plan.label,
      tokens: String(plan.tokens),
      price: String(plan.price),
      sortOrder: String(plan.sortOrder ?? 0),
      validityDays: String(plan.validityDays ?? 30),
      isReferral: plan.isReferral === true,
      planType: plan.planType === "payg" ? "payg" : "standard",
      balanceUsd: plan.planType === "payg" ? String(plan.balanceUsd ?? "") : "",
    });
    setFormError("");
    setEditorOpen(true);
  }

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setFormError("");
    const label = form.label.trim();
    const price = Math.floor(Number(form.price));
    const sortOrder = Math.floor(Number(form.sortOrder || 0));
    const planType = form.planType === "payg" ? "payg" : "standard";
    if (!label) { setFormError(translate("Package label is required.")); return; }
    if (!Number.isFinite(price) || price <= 0) { setFormError(translate("Price must be greater than zero.")); return; }

    let tokens = 0;
    let validityDays = 30;
    let balanceUsd = 0;
    if (planType === "payg") {
      balanceUsd = Math.round(Number(form.balanceUsd) * 10000) / 10000;
      if (!Number.isFinite(balanceUsd) || balanceUsd <= 0) { setFormError(translate("Pay As You Go packages need a balance greater than zero.")); return; }
    } else {
      tokens = Math.floor(Number(form.tokens));
      validityDays = Math.floor(Number(form.validityDays || 30));
      if (!Number.isFinite(tokens) || tokens < 0) { setFormError(translate("Token amount cannot be negative.")); return; }
      if (!Number.isFinite(validityDays) || validityDays < 1) { setFormError(translate("Token validity must be at least 1 day.")); return; }
    }

    setSaving(true);
    try {
      const response = await fetch(editing ? `/api/plans/${editing.id}` : "/api/plans", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, price, sortOrder, planType, isActive: editing ? editing.isActive : true, isReferral: form.isReferral === true, ...(planType === "payg" ? { balanceUsd } : { tokens, validityDays }) }),
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || translate("Could not save the package."));
      setEditorOpen(false);
      setNotice({ variant: "info", text: translate(editing ? "Package updated." : "Package created.") });
      await load();
    } catch (error) {
      setFormError(error.message || translate("Could not save the package."));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(plan) {
    if (togglingId) return;
    setTogglingId(plan.id);
    try {
      const response = await fetch(`/api/plans/${plan.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !plan.isActive }),
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || translate("Could not update the package."));
      setPlans((previous) => previous.map((row) => (row.id === plan.id ? data.plan : row)));
    } catch (error) {
      setNotice({ variant: "danger", text: error.message || translate("Could not update the package.") });
    } finally {
      setTogglingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/plans/${deleteTarget.id}`, { method: "DELETE", cache: "no-store" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || translate("Could not delete the package."));
      }
      setDeleteTarget(null);
      setNotice({ variant: "info", text: translate("Package deleted.") });
      await load();
    } catch (error) {
      setDeleteTarget(null);
      setNotice({ variant: "danger", text: error.message || translate("Could not delete the package.") });
    } finally {
      setDeleting(false);
    }
  }

  const tokenValue = Number.parseInt(String(form.tokens || "").trim(), 10);
  const hasTokenValue = Number.isFinite(tokenValue) && tokenValue > 0;
  const tokenHint = tokenValue === 0
    ? translate("Unlimited tokens.")
    : hasTokenValue
      ? translate("{amount} tokens = {short}")
          .replace("{amount}", new Intl.NumberFormat(locale).format(tokenValue))
          .replace("{short}", compact(tokenValue, locale))
      : translate("Set 0 for unlimited tokens. Otherwise enter the exact amount granted.");

  const priceValue = Number.parseInt(String(form.price || "").trim(), 10);
  const hasPriceValue = Number.isFinite(priceValue) && priceValue > 0;
  const priceHint = hasPriceValue
    ? translate("Buyers pay {price}.").replace("{price}", rupiah(priceValue, locale))
    : translate("The exact amount a buyer transfers with QRIS.");

  const activeCount = plans.filter((plan) => plan.isActive).length;

  return (
    <div className="an-scope an-shell flex min-w-0 flex-col gap-4 sm:gap-6">
      <div className="an-shell-bg" aria-hidden>
        <StarField />
      </div>

      <header className="skills-hero">
        <div className="min-w-0 flex-1">
          <p className="an-eyebrow">
            <span className="an-num">13</span>
            <span className="an-rule" />
            <span>{translate("RouterMod · Key Owners")}</span>
          </p>
          <h1 className="an-h1 text-[clamp(1.6rem,4.6vw,2.3rem)]">{translate("Manage packages")}</h1>
          <p className="an-hint max-w-[70ch]">
            {translate("Packages listed here are the only ones key owners can buy on the Buy Key and Topup pages. Changes apply immediately.")}
          </p>
        </div>
        <AntaresButton icon="add" onClick={openCreate} className="w-full sm:w-auto">{translate("Add package")}</AntaresButton>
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

      <AntaresPanel
        icon="sell"
        title={translate("Package list")}
        subtitle={translate("{active} active of {total} packages").replace("{active}", String(activeCount)).replace("{total}", String(plans.length))}
      >
        {loading ? (
          <p className="an-hint">{translate("Loading…")}</p>
        ) : loadError ? (
          <div className="flex flex-col items-start gap-3">
            <p className="an-hint text-[var(--t-danger)]">{loadError}</p>
            <AntaresButton variant="ghost" icon="refresh" onClick={load}>{translate("Retry")}</AntaresButton>
          </div>
        ) : plans.length === 0 ? (
          <div className="flex flex-col items-start gap-3 py-4">
            <p className="an-hint">{translate("No packages yet. Add one so key owners can buy tokens.")}</p>
            <AntaresButton variant="ghost" icon="add" onClick={openCreate}>{translate("Add package")}</AntaresButton>
          </div>
        ) : (
          <ul className="flex flex-col plan-list-scroll" tabIndex={0} aria-label={translate("Package list")}>
            {plans.map((plan) => (
              <li key={plan.id} className="flex flex-col gap-2 border-b border-[var(--t-line-soft)] py-3.5 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-[7px] border border-[var(--t-line)] bg-[var(--t-raised)] px-2 py-0.5 font-mono text-[12px] font-semibold text-[var(--t-ink)]">{plan.label}</span>
                    <span className="rounded-full border border-[var(--t-line)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--t-muted)]">
                      {plan.planType === "payg"
                        ? `USD ${Number(plan.balanceUsd || 0).toFixed(2)} ${translate("balance")}`
                        : plan.tokens === 0
                          ? translate("Unlimited")
                          : `${compact(plan.tokens, locale)} ${translate("tokens")}`}
                    </span>
                    <span className="rounded-full border border-[var(--t-line)] px-2 py-0.5 text-[10.5px] text-[var(--t-muted)]">
                      {rupiah(plan.price, locale)}
                    </span>
                    <span
                      className="rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide"
                      style={{
                        borderColor: plan.isActive ? "var(--t-ok)" : "var(--t-line)",
                        color: plan.isActive ? "var(--t-ok)" : "var(--t-muted)",
                      }}
                    >
                      {plan.isActive ? translate("Active") : translate("Inactive")}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[10.5px] text-[var(--t-dim)]">
                    {plan.planType === "payg"
                      ? `${translate("Sort order")} ${plan.sortOrder} · ${translate("Pay As You Go")}`
                      : `${translate("Sort order")} ${plan.sortOrder} · ${translate("Valid for {days} days").replace("{days}", String(plan.validityDays))}`}
                  </p>
                  {plan.planType === "payg" && (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-[6px] border border-[var(--t-accent)]/40 bg-[var(--t-accent)]/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--t-accent)]">
                      <span className="material-symbols-outlined text-[12px]">payments</span>
                      {translate("Pay As You Go")}
                    </span>
                  )}
                  {plan.isReferral === true && (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-[6px] border border-[var(--t-accent)]/40 bg-[var(--t-accent)]/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--t-accent)]">
                      <span className="material-symbols-outlined text-[12px]">share</span>
                      {translate("Referral")}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <AntaresSwitch
                    on={plan.isActive}
                    disabled={togglingId === plan.id}
                    onChange={() => toggleActive(plan)}
                    ariaLabel={translate(plan.isActive ? "Deactivate" : "Activate")}
                  />
                  <button type="button" onClick={() => openEdit(plan)} className="an-btn an-ghost h-8 px-2.5 text-[12px] gap-1" title={translate("Edit")}>
                    <span className="material-symbols-outlined text-[15px]">edit</span>
                    {translate("Edit")}
                  </button>
                  <button type="button" onClick={() => setDeleteTarget(plan)} className="an-btn an-ghost h-8 px-2.5 text-[12px] gap-1 text-[var(--t-danger)]" title={translate("Delete")}>
                    <span className="material-symbols-outlined text-[15px]">delete</span>
                    {translate("Delete")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AntaresPanel>

      <AntaresPanel icon="help" title={translate("How packages work")} subtitle={translate("Buyers only see active packages, ordered by sort order and then price.")}>
        <ol className="topup-steps">
          <li><span>1</span><p>{translate("Add a package with a label, token amount, price, and sort order.")}</p></li>
          <li><span>2</span><p>{translate("Turn it off to hide it without deleting it. Existing invoices keep their snapshot.")}</p></li>
          <li><span>3</span><p>{translate("The price is fixed server-side, so a buyer cannot change the amount they pay.")}</p></li>
        </ol>
      </AntaresPanel>

      <AntaresModal
        isOpen={editorOpen}
        onClose={() => { if (!saving) setEditorOpen(false); }}
        title={editing ? translate("Edit package") : translate("Add package")}
        subtitle={translate("Buyers see the label, token amount, and price on the Buy Key and Topup pages.")}
        size="lg"
        footer={
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
            <AntaresButton variant="ghost" onClick={() => setEditorOpen(false)} disabled={saving} className="w-full sm:w-auto">{translate("Cancel")}</AntaresButton>
            <AntaresButton onClick={save} loading={saving} icon="sell" className="w-full sm:w-auto">{editing ? translate("Save changes") : translate("Create package")}</AntaresButton>
          </div>
        }
      >
        <form onSubmit={save} className="flex flex-col gap-3.5">
          <Input
            variant="antares"
            id="plan-label"
            label={translate("Package label")}
            value={form.label}
            maxLength={40}
            onChange={(event) => setForm((previous) => ({ ...previous, label: event.target.value }))}
            placeholder={translate("Example: 5M")}
            required
          />
          <div className="flex flex-col gap-1.5">
            <label className="text-[13px] font-medium text-[var(--t-ink)]">{translate("Plan type")}</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { value: "standard", label: translate("Standard"), icon: "token" },
                { value: "payg", label: translate("Pay As You Go"), icon: "payments" },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setForm((previous) => ({ ...previous, planType: option.value }))}
                  className={`flex items-center justify-center gap-1.5 h-10 rounded-[10px] border text-[12.5px] font-semibold transition ${form.planType === option.value ? "border-[var(--t-accent)] bg-[var(--t-accent)]/10 text-[var(--t-accent)]" : "border-[var(--t-line)] bg-[var(--t-raised)] text-[var(--t-muted)] hover:text-[var(--t-ink)]"}`}
                >
                  <span className="material-symbols-outlined text-[16px]">{option.icon}</span>
                  {option.label}
                </button>
              ))}
            </div>
            {form.planType === "payg" && (
              <p className="text-[11.5px] leading-4 text-[var(--t-muted)]">
                {translate("Buyers get API keys with a USD balance deducted per request. These keys never expire.")}
              </p>
            )}
          </div>
          {form.planType !== "payg" && (
            <Input
              variant="antares"
              id="plan-tokens"
              label={translate("Token amount")}
              type="number"
              min={0}
              step={1}
              value={form.tokens}
              onChange={(event) => setForm((previous) => ({ ...previous, tokens: event.target.value }))}
              placeholder="5000000"
              hint={tokenHint}
              required
            />
          )}
          {form.planType === "payg" && (
            <Input
              variant="antares"
              id="plan-balance"
              label={translate("Balance (USD)")}
              type="number"
              min={0}
              step="0.0001"
              value={form.balanceUsd}
              onChange={(event) => setForm((previous) => ({ ...previous, balanceUsd: event.target.value }))}
              placeholder="5"
              hint={translate("USD balance credited to the key after payment.")}
              required
            />
          )}
          <Input
            variant="antares"
            id="plan-price"
            label={translate("Price (IDR)")}
            type="number"
            min={1}
            step={1}
            value={form.price}
            onChange={(event) => setForm((previous) => ({ ...previous, price: event.target.value }))}
            placeholder="5000"
            hint={priceHint}
            required
          />
          <Input
            variant="antares"
            id="plan-sort"
            label={translate("Sort order")}
            type="number"
            step={1}
            value={form.sortOrder}
            onChange={(event) => setForm((previous) => ({ ...previous, sortOrder: event.target.value }))}
            placeholder="0"
            hint={translate("Smaller numbers appear first. Leave empty for 0.")}
          />
          {form.planType !== "payg" && (
            <Input
              variant="antares"
              id="plan-validity"
              label={translate("Token validity (days)")}
              type="number"
              min={1}
              step={1}
              value={form.validityDays}
              onChange={(event) => setForm((previous) => ({ ...previous, validityDays: event.target.value }))}
              placeholder="30"
              hint={translate("How long the purchased or topup tokens stay usable. Default 30 days.")}
              required
            />
          )}
          <label className="flex cursor-pointer items-start gap-2 rounded-[10px] border border-[var(--t-line)] bg-[var(--t-raised)] p-3">
            <input
              type="checkbox"
              checked={form.isReferral === true}
              onChange={(event) => setForm((previous) => ({ ...previous, isReferral: event.target.checked }))}
              className="mt-0.5 h-4 w-4 rounded border-[var(--t-line)] accent-[var(--t-accent)]"
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-[var(--t-ink)]">
                {translate("Referral-only plan")}
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-4 text-[var(--t-muted)]">
                {translate("Hidden from Buy Key and Topup. Sold only through referral links. A plan named reff, referral, or reff-xxxx is detected automatically.")}
              </span>
            </span>
          </label>
          {formError && <p className="text-[12.5px] text-[var(--t-danger)]" role="alert">{formError}</p>}
          <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
        </form>
      </AntaresModal>

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        onConfirm={confirmDelete}
        title={translate("Delete package")}
        message={translate("Delete the package “{label}”? Buyers can no longer choose it.").replace("{label}", deleteTarget?.label || "")}
        confirmText={translate("Delete")}
        cancelText={translate("Cancel")}
        loading={deleting}
      />
    </div>
  );
}
