"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import StarField from "@/shared/components/StarField";
import AntaresButton from "@/shared/components/AntaresButton";
import AntaresNotice from "@/shared/components/AntaresNotice";
import { getCurrentLocale, translate, translateServerMessage } from "@/i18n/runtime";

function compact(value, locale) {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
}

function displayDate(value, locale) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(locale === "id" ? "id-ID" : locale, { timeZone: "Asia/Jakarta" });
}

const ERROR_TEXT = {
  referral_unavailable: "This referral is no longer available.",
  referral_locked: "This referral is not available.",
  github_not_configured: "GitHub sign-in is not set up yet. The site owner needs to add a GitHub OAuth app.",
  github_denied: "GitHub authorization was cancelled.",
  state_mismatch: "The GitHub session expired. Please connect again.",
  github_token_failed: "GitHub authorization failed. Please try again.",
  github_profile_failed: "Could not read your GitHub profile. Please try again.",
  github_already_used: "This GitHub account has already used a referral.",
  follow_required: "We could not verify your GitHub account automatically. Please try again.",
  referral_closed: "The referral programme is currently closed.",
  referral_failed: "Could not deliver your key. Please try again.",
};

export default function ReferralLandingPage() {
  const params = useParams();
  const code = String(params?.code || "");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [delivery, setDelivery] = useState(null);
  const [copied, setCopied] = useState(false);
  const [locale] = useState(getCurrentLocale());

  const load = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/public/referral/${encodeURIComponent(code)}`, { cache: "no-store", signal });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || translate("Could not load this referral."));
      setData(result);
    } catch (err) {
      if (err.name !== "AbortError") {
        setError(translateServerMessage(err.message) || translate("Could not load this referral."));
      }
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = new URLSearchParams(window.location.search);
    const err = search.get("error");
    if (err) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotice({ variant: "danger", text: translate(ERROR_TEXT[err] || "Something went wrong.") });
      return;
    }
    if (search.get("done") !== "1") return;

    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/public/referral/${encodeURIComponent(code)}/result`, { cache: "no-store" });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "No key is waiting.");
        if (!cancelled) setDelivery(result.delivery);
      } catch (err) {
        if (!cancelled) setNotice({ variant: "danger", text: translateServerMessage(err.message) || "Could not load your key." });
      }
    })();
    return () => { cancelled = true; };
  }, [code]);

  const connectGithub = () => {
    window.location.href = `/api/public/referral/${encodeURIComponent(code)}/connect`;
  };

  const copyKey = async () => {
    if (!delivery?.key) return;
    try {
      await navigator.clipboard.writeText(delivery.key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice({ variant: "danger", text: translate("Could not copy the key.") });
    }
  };

  return (
    <div className="an-scope an-shell min-h-screen">
      <div className="an-shell-bg" aria-hidden="true"><StarField /></div>
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10">
        <header className="text-center">
          <p className="an-eyebrow justify-center"><span className="an-rule" /><span>{translate("Referral invitation")}</span><span className="an-rule" /></p>
          <h1 className="an-h1 mt-2">{delivery ? translate("Your key is ready") : translate("Get bonus tokens")}</h1>
          {!delivery && data?.referral?.ownerName && (
            <p className="an-hint mt-1">
              {translate("Invited by")} <strong>{data.referral.ownerName}</strong>
            </p>
          )}
        </header>

        {notice && (
          <AntaresNotice variant={notice.variant} onClose={() => setNotice(null)}>
            {notice.text}
          </AntaresNotice>
        )}
        {error && (
          <AntaresNotice variant="danger" onClose={() => setError("")}>{error}</AntaresNotice>
        )}

        {loading && <p className="text-center text-sm text-text-muted">{translate("Loading...")}</p>}

        {!loading && delivery && (
          <div className="an-panel an-panel-pad">
            <h2 className="an-panel-title">{translate("Your referral key")}</h2>
            <p className="mt-1 text-sm text-text-muted">
              {translate("Save this key now. It is shown once and is already active.")}
            </p>
            <div className="mt-3 rounded-lg border border-border bg-surface-2/60 p-3">
              <p className="break-all font-mono text-sm text-text">{delivery.key}</p>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <AntaresButton type="button" icon={copied ? "check" : "content_copy"} onClick={copyKey}>
                {copied ? translate("Copied") : translate("Copy key")}
              </AntaresButton>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs uppercase tracking-[0.08em] text-text-muted">{translate("Tokens")}</p>
                <p className="mt-0.5 text-lg font-semibold text-text">{compact(delivery.tokens, locale)}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-[0.08em] text-text-muted">{translate("Valid until")}</p>
                <p className="mt-0.5 text-sm text-text">{displayDate(delivery.expiresAt, locale)}</p>
              </div>
            </div>
          </div>
        )}

        {!loading && !delivery && data && (
          <>
            <div className="an-panel an-panel-pad">
              <h2 className="an-panel-title">{data.plan.label}</h2>
              <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs uppercase tracking-[0.08em] text-text-muted">{translate("You receive")}</p>
                  <p className="mt-0.5 text-lg font-semibold text-text">{compact(data.plan.tokens, locale)} {translate("tokens")}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-[0.08em] text-text-muted">{translate("Cost")}</p>
                  <p className="mt-0.5 text-lg font-semibold text-text">{translate("Free")}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-[0.08em] text-text-muted">{translate("Validity")}</p>
                  <p className="mt-0.5 text-sm text-text">{data.plan.validityDays} {translate("days")}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-[0.08em] text-text-muted">{translate("Inviter bonus")}</p>
                  <p className="mt-0.5 text-sm text-text">{data.referral.rewardPercent}%</p>
                </div>
              </div>
              {data.referral.note && (
                <p className="mt-3 rounded-lg border border-border bg-surface-2/40 p-2 text-xs text-text-muted">{data.referral.note}</p>
              )}
            </div>

            <div className="an-panel an-panel-pad">
              <h2 className="an-panel-title">{translate("How to redeem")}</h2>
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-text-muted">
                <li>{translate("Connect your GitHub account.")}</li>
                <li>{translate("Your GitHub account is verified automatically.")}</li>
                <li>{translate("Your key is delivered instantly.")}</li>
              </ol>
              <p className="mt-2 text-xs text-text-muted">
                {translate("One GitHub account can only redeem one referral.")}
              </p>
              <div className="referral-cta mt-3 flex flex-wrap gap-2">
                <AntaresButton type="button" icon="code" onClick={connectGithub} disabled={!data.github.configured}>
                  {translate("Connect GitHub and get the key")}
                </AntaresButton>
              </div>
              {!data.github.configured && (
                <p className="mt-2 text-xs text-[var(--color-danger)]">
                  {translate("GitHub sign-in is not set up yet. The site owner needs to add a GitHub OAuth app.")}
                </p>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
