"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import KeyDashboardLayout from "../KeyDashboardLayout";
import AntaresButton from "@/shared/components/AntaresButton";
import AntaresNotice from "@/shared/components/AntaresNotice";
import AntaresPanel from "@/shared/components/AntaresPanel";
import StarField from "@/shared/components/StarField";
import { PagePendingMarker, usePageReady } from "@/shared/components/PageReadyContext";
import { getCurrentLocale, onLocaleChange, translate, translateServerMessage } from "@/i18n/runtime";

function compact(value, locale) {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
}

function displayDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const locale = getCurrentLocale();
  return date.toLocaleString(locale === "id" ? "id-ID" : locale, { timeZone: "Asia/Jakarta" });
}

export default function KeyReferralPage() {
  const router = useRouter();
  const [referral, setReferral] = useState(null);
  const [claims, setClaims] = useState([]);
  const [programmeOpen, setProgrammeOpen] = useState(true);
  const [locked, setLocked] = useState(false);
  const [rewardPercent, setRewardPercent] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(null);
  const [copied, setCopied] = useState(false);
  const [locale, setLocale] = useState(getCurrentLocale());
  const [, setLocaleVersion] = useState(0);

  usePageReady(loading);

  useEffect(() => onLocaleChange(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocaleVersion((value) => value + 1);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocale(getCurrentLocale());
  }), []);

  const load = useCallback(async (signal) => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/public/referrals", { cache: "no-store", signal });
      if (response.status === 401) { router.replace("/login-key"); return; }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || translate("Could not load your referrals."));
      setReferral(data.referral || null);
      setClaims(Array.isArray(data.claims) ? data.claims : []);
      setProgrammeOpen(data.open !== false);
      setLocked(data.locked === true);
      setRewardPercent(Number(data.rewardPercent) || 0);
    } catch (error) {
      if (error.name !== "AbortError") {
        setLoadError(translateServerMessage(error.message) || translate("Could not load your referrals."));
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const referralUrl = (code) => `${origin}/r/${code}`;

  const copyLink = async (code) => {
    try {
      await navigator.clipboard.writeText(referralUrl(code));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice({ variant: "danger", text: translate("Could not copy the link.") });
    }
  };

  const logout = async () => {
    await fetch("/api/public/key-dashboard", { method: "DELETE", cache: "no-store" }).catch(() => {});
    router.replace("/login-key");
  };

  const totals = {
    redemptions: claims.filter((claim) => claim.status === "completed").length,
    earned: claims
      .filter((claim) => claim.status === "completed")
      .reduce((sum, claim) => sum + (Number(claim.ownerTokens) || 0), 0),
  };

  return (
    <KeyDashboardLayout onLogout={logout}>
      <div className="an-scope an-shell key-dashboard-page referral-page">
        <div className="an-shell-bg" aria-hidden="true"><StarField /></div>
        <PagePendingMarker active={loading} />
        <div className="key-dashboard-main">
          <header className="key-dashboard-title-row">
            <div className="key-dashboard-title-copy">
              <p className="an-eyebrow"><span className="an-num">09</span><span className="an-rule" /><span>{translate("Referral programme")}</span></p>
              <h1 className="an-h1">{translate("Referral")}</h1>
              <p className="an-hint key-dashboard-intro">
                {translate("Your referral link is created automatically while the referral programme is open. A new user connects GitHub, is verified automatically, and their key is delivered instantly. You receive the fixed reward.")}
              </p>
            </div>
            <AntaresButton type="button" variant="ghost" icon="refresh" loading={loading} onClick={() => load()}>
              {translate("Refresh")}
            </AntaresButton>
          </header>

          {notice && (
            <AntaresNotice variant={notice.variant} onClose={() => setNotice(null)}>
              {notice.text}
            </AntaresNotice>
          )}
          {loadError && (
            <AntaresNotice variant="danger" onClose={() => setLoadError("")}>
              {loadError}
            </AntaresNotice>
          )}

          <div className="an-stats-grid">
            <div className="an-stat">
              <span className="an-stat-label">{translate("Your reward")}</span>
              <span className="an-stat-value">{rewardPercent}%</span>
            </div>
            <div className="an-stat">
              <span className="an-stat-label">{translate("Redemptions")}</span>
              <span className="an-stat-value">{totals.redemptions}</span>
            </div>
            <div className="an-stat">
              <span className="an-stat-label">{translate("Bonus earned")}</span>
              <span className="an-stat-value">{compact(totals.earned, locale)}</span>
            </div>
          </div>

          <AntaresPanel
            icon="link"
            title={translate("Your referral link")}
            subtitle={translate("Generated automatically for this key. Every new user can redeem it once, but one GitHub account can only redeem one referral.")}
          >
            {locked ? (
              <div className="flex flex-col gap-2">
                <span className="an-chip danger w-fit">{translate("Locked")}</span>
                <p className="text-sm text-text-muted">
                  {translate("Referral links are disabled for this key. The public key cannot invite or redeem referrals.")}
                </p>
              </div>
            ) : !programmeOpen || !referral ? (
              <div className="flex flex-col gap-2">
                <span className="an-chip danger w-fit">{translate("Referral closed")}</span>
                <p className="text-sm text-text-muted">
                  {translate("The referral programme is closed because no referral plan exists. Create a plan named reff, referral, or reff-xxxx to open it.")}
                </p>
              </div>
            ) : (
              <div className="referral-link-card">
                <div className="referral-link-main">
                  <p className="referral-link-label">{translate("Share this link")}</p>
                  <p className="referral-link-value">
                    <span className="referral-link-path">/r/{referral.code}</span>
                    <span className="an-chip ok">{translate("Active")}</span>
                  </p>
                  <p className="referral-link-meta">
                    {referral.planLabel} · {compact(referral.planTokens, locale)} {translate("tokens")} · {translate("Free")}
                  </p>
                </div>
                <AntaresButton
                  type="button"
                  icon={copied ? "check" : "content_copy"}
                  onClick={() => copyLink(referral.code)}
                  className="referral-link-copy"
                >
                  {copied ? translate("Copied") : translate("Copy link")}
                </AntaresButton>
                <div className="referral-link-stats">
                  <span>{translate("Reward")}: {rewardPercent}%</span>
                  <span>{translate("Redemptions")}: {referral.stats?.completed || 0}/{referral.stats?.total || 0}</span>
                  <span>{translate("Bonus earned")}: {compact(referral.stats?.ownerTokens || 0, locale)}</span>
                  <span>{translate("Created")}: {displayDate(referral.createdAt)}</span>
                </div>
              </div>
            )}
          </AntaresPanel>

          <AntaresPanel icon="group" title={translate("Referral users")} subtitle={translate("New users who redeemed your link.")}>
            {claims.length === 0 ? (
              <div className="key-dashboard-empty referral-empty">
                <span className="material-symbols-outlined" aria-hidden>group</span>
                <h2>{translate("No referral users yet")}</h2>
                <p>{translate("Users appear here after they connect GitHub through your link.")}</p>
              </div>
            ) : (
              <div className="referral-claims-scroll">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase tracking-[0.08em] text-text-muted">
                      <th className="py-2 pr-3">{translate("GitHub")}</th>
                      <th className="py-2 pr-3">{translate("Referral")}</th>
                      <th className="py-2 pr-3">{translate("Status")}</th>
                      <th className="py-2 pr-3">{translate("Buyer tokens")}</th>
                      <th className="py-2 pr-3">{translate("Your bonus")}</th>
                      <th className="py-2">{translate("Date")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {claims.map((claim) => (
                      <tr key={claim.id} className="border-b border-border/50">
                        <td className="py-2 pr-3">
                          <span className="font-mono text-xs">{claim.githubLogin || claim.githubId}</span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs">/r/{claim.referralCode}</td>
                        <td className="py-2 pr-3">
                          <span className={`an-chip ${claim.status === "completed" ? "ok" : ""}`}>{claim.status}</span>
                        </td>
                        <td className="py-2 pr-3">{compact(claim.buyerTokens, locale)}</td>
                        <td className="py-2 pr-3">{compact(claim.ownerTokens, locale)}</td>
                        <td className="py-2 text-xs text-text-muted">{displayDate(claim.completedAt || claim.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AntaresPanel>
        </div>
      </div>
    </KeyDashboardLayout>
  );
}
