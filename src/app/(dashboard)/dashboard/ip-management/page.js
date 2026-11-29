"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePageReady } from "@/shared/components/PageReadyContext";
import { onLocaleChange, translate } from "@/i18n/runtime";
import AntaresPanel from "@/shared/components/AntaresPanel";
import AntaresButton from "@/shared/components/AntaresButton";
import AntaresNotice from "@/shared/components/AntaresNotice";
import AntaresStat from "@/shared/components/AntaresStat";
import StarField from "@/shared/components/StarField";

export default function IpManagementPage() {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);
  const [editMessage, setEditMessage] = useState("");
  const [, setLocaleVersion] = useState(0);

  usePageReady(loading);
  useEffect(() => onLocaleChange(() => setLocaleVersion((value) => value + 1)), []);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError("");
    try {
      const res = await fetch("/api/admin/ip-blocklist", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch (e) {
      setError(e.message || translate("Failed to load blocked IPs."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const mutate = useCallback(async (body, okMessage) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/ip-blocklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setEntries(Array.isArray(data.entries) ? data.entries : []);
      if (data.invalid?.length) setError(`${translate("Invalid entries ignored:")} ${data.invalid.join(", ")}`);
      else if (okMessage) setNotice(okMessage);
      return true;
    } catch (e) {
      setError(e.message || translate("Request failed."));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const block = async () => {
    if (!input.trim()) return;
    const ok = await mutate({ ips: input, message }, translate("IP address blocked."));
    if (ok) { setInput(""); setMessage(""); }
  };

  const remove = useCallback(async (ip) => {
    setEntries((prev) => prev.filter((item) => item.ip !== ip));
    try {
      const res = await fetch(`/api/admin/ip-blocklist?ip=${encodeURIComponent(ip)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setEntries(Array.isArray(data.entries) ? data.entries : []);
      setNotice(`${ip} ${translate("has been unblocked.")}`);
    } catch (e) {
      setError(e.message || translate("Failed to unblock IP."));
      load();
    }
  }, [load]);

  const saveMessage = async (ip) => {
    const ok = await mutate({ ips: [ip], message: editMessage, action: "add" }, `${translate("Message updated for")} ${ip}.`);
    if (ok) setEditing(null);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => entry.ip.toLowerCase().includes(q) || (entry.message || "").toLowerCase().includes(q));
  }, [entries, search]);

  const withMessage = useMemo(() => entries.filter((entry) => (entry.message || "").trim()).length, [entries]);

  return (
    <div className="an-scope an-shell ipmgmt-page flex min-w-0 flex-col gap-4 sm:gap-6">
      <div className="an-shell-bg" aria-hidden>
        <StarField />
      </div>

      <header className="skills-hero">
        <div className="min-w-0 flex-1">
          <p className="an-eyebrow">
            <span className="an-num">12</span>
            <span className="an-rule" />
            <span>{translate("RouterMod · AI Gateway")}</span>
          </p>
          <h1 className="an-h1 text-[clamp(1.6rem,4.6vw,2.3rem)]">{translate("IP Management")}</h1>
          <p className="an-hint max-w-[70ch]">
            {translate("Block IP addresses globally. Blocked clients are rejected before any API key is checked — even with a valid key — and can receive a custom response message.")}
          </p>
        </div>
        <AntaresButton variant="ghost" icon="refresh" loading={refreshing} onClick={load} className="w-full sm:w-auto">
          {translate("Refresh")}
        </AntaresButton>
      </header>

      {error && (
        <AntaresNotice variant="danger" icon="error" action={<button type="button" className="an-btn an-ghost h-8 px-3 text-[12px]" onClick={() => setError("")}>{translate("Dismiss")}</button>}>
          {error}
        </AntaresNotice>
      )}
      {notice && (
        <AntaresNotice icon="check_circle" action={<button type="button" className="an-btn an-ghost h-8 px-3 text-[12px]" onClick={() => setNotice("")}>{translate("Dismiss")}</button>}>
          {notice}
        </AntaresNotice>
      )}

      <div className="an-stats-grid">
        <AntaresStat label={translate("Blocked IPs")} value={entries.length} icon="shield" tone={entries.length ? "danger" : "default"} />
        <AntaresStat label={translate("Custom messages")} value={withMessage} icon="chat" tone="warn" />
        <AntaresStat label={translate("Localhost")} value={translate("Allowed")} icon="computer" tone="ok" />
      </div>

      <AntaresPanel
        icon="block"
        title={translate("Block an IP address")}
        subtitle={translate("Accepts a single IP or a CIDR range (e.g. 45.12.0.0/16). Separate multiple entries with commas or newlines.")}
      >
        <form
          className="ipmgmt-form"
          onSubmit={(e) => { e.preventDefault(); block(); }}
        >
          <div className="ipmgmt-field">
            <label htmlFor="ipmgmt-ip">{translate("IP address or CIDR")}</label>
            <input
              id="ipmgmt-ip"
              className="an-input mono"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="203.0.113.24, 45.12.0.0/16"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="ipmgmt-field">
            <label htmlFor="ipmgmt-msg">{translate("Response message")} <span className="ipmgmt-optional">({translate("optional")})</span></label>
            <input
              id="ipmgmt-msg"
              className="an-input"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={translate("Shown to the blocked client instead of the default message")}
              maxLength={500}
            />
          </div>
          <AntaresButton type="submit" icon="block" loading={busy} disabled={!input.trim()} className="ipmgmt-submit">
            {translate("Block IP")}
          </AntaresButton>
        </form>
      </AntaresPanel>

      <AntaresPanel
        icon="shield"
        title={translate("Blocked addresses")}
        subtitle={`${entries.length} ${translate(entries.length === 1 ? "address" : "addresses")}`}
        action={entries.length > 4 ? (
          <input
            className="an-input ipmgmt-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={translate("Search…")}
            aria-label={translate("Search blocked IPs")}
          />
        ) : null}
      >
        {loading ? (
          <p className="an-hint">{translate("Loading…")}</p>
        ) : entries.length === 0 ? (
          <div className="ipmgmt-empty">
            <span className="material-symbols-outlined" aria-hidden>shield</span>
            <p>{translate("No IP addresses are blocked.")}</p>
            <span className="an-hint">{translate("Use the form above to block an address.")}</span>
          </div>
        ) : filtered.length === 0 ? (
          <p className="an-hint">{translate("No addresses match your search.")}</p>
        ) : (
          <ul className="ipmgmt-list">
            {filtered.map(({ ip, message: msg }) => (
              <li key={ip} className="ipmgmt-row">
                <div className="ipmgmt-main">
                  <div className="ipmgmt-headline">
                    <code className="ipmgmt-ip">{ip}</code>
                    <span className="ipmgmt-chip">{translate("Blocked")}</span>
                  </div>
                  {editing === ip ? (
                    <div className="ipmgmt-edit">
                      <input
                        className="an-input"
                        value={editMessage}
                        onChange={(e) => setEditMessage(e.target.value)}
                        placeholder={translate("Custom response message (optional)")}
                        maxLength={500}
                        autoFocus
                      />
                      <AntaresButton size="sm" loading={busy} onClick={() => saveMessage(ip)}>{translate("Save")}</AntaresButton>
                      <AntaresButton size="sm" variant="ghost" onClick={() => setEditing(null)}>{translate("Cancel")}</AntaresButton>
                    </div>
                  ) : (
                    <p className={`ipmgmt-msg ${msg ? "" : "is-default"}`}>
                      <span className="material-symbols-outlined" aria-hidden>chat</span>
                      <span>{msg || translate("Default message")}</span>
                    </p>
                  )}
                </div>
                <div className="ipmgmt-actions">
                  <button
                    type="button"
                    onClick={() => { setEditing(ip); setEditMessage(msg || ""); }}
                    className="an-btn an-ghost h-8 px-2.5 text-[12px] gap-1"
                    title={translate("Edit response message")}
                  >
                    <span className="material-symbols-outlined text-[15px]">edit</span>
                    {translate("Message")}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(ip)}
                    className="an-btn ipmgmt-unblock h-8 px-2.5 text-[12px] gap-1"
                    title={translate("Unblock IP")}
                  >
                    <span className="material-symbols-outlined text-[15px]">lock_open</span>
                    {translate("Unblock")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AntaresPanel>

      <AntaresPanel icon="help" title={translate("How blocking works")} subtitle={translate("The decision is made at the edge, before routing.")}>
        <ol className="topup-steps">
          <li><span>1</span><p>{translate("A blocked client receives HTTP 403 with your custom message on every public gateway endpoint (/v1/chat/completions, /v1/models, …).")}</p></li>
          <li><span>2</span><p>{translate("The block applies before API key validation, so rotating keys does not bypass it. CIDR ranges are supported.")}</p></li>
          <li><span>3</span><p>{translate("Localhost (127.0.0.1 / ::1) is never blocked, so the admin dashboard and CLI keep working.")}</p></li>
        </ol>
      </AntaresPanel>
    </div>
  );
}
