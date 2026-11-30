"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { usePageReady } from "./PageReadyContext";
import { useSearchParams, useRouter } from "next/navigation";
import { FREE_PROVIDERS, AI_PROVIDERS } from "@/shared/constants/providers";
import { normalizeIp } from "@/shared/utils/ipBlacklist";
import { onLocaleChange, translate } from "@/i18n/runtime";
import Pagination from "@/shared/components/Pagination";
import AntaresSelect from "./AntaresSelect";

function isLLMProvider(id) {
  const p = AI_PROVIDERS[id];
  if (!p?.serviceKinds) return true;
  return p.serviceKinds.includes("llm");
}
import Badge from "./Badge";
import Card from "./Card";
import SegmentedControl from "./SegmentedControl";
import OverviewCards from "@/app/(dashboard)/dashboard/usage/components/OverviewCards";
import AntaresSegmented from "@/shared/components/AntaresSegmented";
import UsageTable, { fmt, fmtTime } from "@/app/(dashboard)/dashboard/usage/components/UsageTable";
import dynamic from "next/dynamic";
const ProviderTopology = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/ProviderTopology"), { ssr: false });
const UsageChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/UsageChart"), { ssr: false });
const ProviderBarChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/ProviderBarChart"), { ssr: false });
const TopModelsChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/TopModelsChart"), { ssr: false });

function timeAgo(timestamp) {
  const diff = Math.floor((Date.now() - new Date(timestamp)) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function TimeAgo({ timestamp }) {
  const [, setTick] = useState(0);
  
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  
  return <>{timeAgo(timestamp)}</>;
}

const geoCache = new Map();
const geoInflight = new Set();

function useIpGeo(ips) {
  const [, setVersion] = useState(0);
  const key = ips.join(",");

  useEffect(() => {
    const missing = key
      ? key.split(",").filter((ip) => ip && !geoCache.has(ip) && !geoInflight.has(ip))
      : [];
    if (!missing.length) return;
    let cancelled = false;
    missing.forEach((ip) => geoInflight.add(ip));
    fetch("/api/usage/ip-geo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ips: missing }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        for (const ip of missing) geoCache.set(ip, data?.geo?.[ip] ?? null);
      })
      .catch(() => {
        for (const ip of missing) geoCache.set(ip, null);
      })
      .finally(() => {
        missing.forEach((ip) => geoInflight.delete(ip));
        if (!cancelled) setVersion((v) => v + 1);
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return geoCache;
}

function IpFlag({ geo }) {
  const [broken, setBroken] = useState(false);
  if (geo?.local) {
    return (
      <span
        className="material-symbols-outlined shrink-0 text-[var(--t-muted)]"
        style={{ fontSize: 14, lineHeight: 1 }}
        title={translate("Local network")}
      >
        home
      </span>
    );
  }
  if (!geo?.countryCode || broken) {
    return (
      <span
        className="material-symbols-outlined shrink-0 text-[var(--t-dim)]"
        style={{ fontSize: 14, lineHeight: 1 }}
        title={translate("Unknown region")}
      >
        public
      </span>
    );
  }
  const code = geo.countryCode.toLowerCase();
  const label = [geo.city, geo.country].filter(Boolean).join(", ");
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://flagcdn.com/w40/${code}.png`}
      srcSet={`https://flagcdn.com/w80/${code}.png 2x`}
      alt={geo.countryCode}
      title={label || geo.countryCode}
      width={18}
      height={13}
      loading="lazy"
      onError={() => setBroken(true)}
      className="h-[13px] w-[18px] shrink-0 rounded-[2px] object-cover ring-1 ring-black/30"
    />
  );
}

function RequestIp({ ip, geo, admin = false, blocked = false, onToggleBlock }) {
  const [copied, setCopied] = useState(false);
  if (!ip) {
    return (
      <span className="inline-flex h-6 items-center rounded-md border border-[var(--t-line-soft)] px-2 text-[10px] font-mono text-[var(--t-dim)]">
        IP —
      </span>
    );
  }
  const copyIp = async () => {
    try {
      await navigator.clipboard.writeText(ip);
    } catch {
      const el = document.createElement("textarea");
      el.value = ip;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      el.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <span className="inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-md border border-[var(--t-line-soft)] bg-[var(--t-raised)] pl-2 pr-0.5 text-[var(--t-muted)]">
      <IpFlag geo={geo} />
      <span className="truncate font-mono text-[10.5px] text-[var(--t-text)]" title={ip}>{ip}</span>
      <button
        type="button"
        onClick={copyIp}
        aria-label={copied ? translate("Copied") : translate("Copy IP")}
        title={copied ? translate("Copied") : translate("Copy IP")}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded text-[var(--t-dim)] transition-colors hover:bg-[var(--t-line-soft)] hover:text-[var(--t-ink)]"
      >
        <span
          className={`material-symbols-outlined ${copied ? "text-[var(--t-ok)]" : ""}`}
          style={{ fontSize: 13, lineHeight: 1 }}
        >
          {copied ? "check" : "content_copy"}
        </span>
      </button>
      {admin && onToggleBlock && (
        <button
          type="button"
          onClick={() => onToggleBlock(ip, blocked)}
          aria-label={blocked ? translate("Unblock IP") : translate("Block IP")}
          title={blocked ? translate("Unblock IP") : translate("Block IP")}
          className={`inline-flex size-5 shrink-0 items-center justify-center rounded transition-colors ${
            blocked ? "text-emerald-500 hover:bg-emerald-500/10" : "text-[var(--t-danger)] hover:bg-[var(--t-danger)]/10"
          }`}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 13, lineHeight: 1 }}>
            {blocked ? "lock_open" : "block"}
          </span>
        </button>
      )}
    </span>
  );
}

function RequestKey({ name, masked, fullKey }) {
  const copyValue = String(fullKey || "").trim();
  const label = (name || masked || "").trim();
  if (!label) return null;
  const [copied, setCopied] = useState(false);
  const title = [name, masked].filter((part) => part && part !== label).join(" · ") || label;
  const copy = async () => {
    if (!copyValue) return;
    try {
      await navigator.clipboard.writeText(copyValue);
    } catch {
      const el = document.createElement("textarea");
      el.value = copyValue;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      el.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <span
      className="inline-flex h-6 min-w-0 max-w-[12rem] shrink items-center gap-1 rounded-md border border-[var(--t-line-soft)] bg-[var(--t-raised)] pl-2 pr-0.5 text-[var(--t-muted)] sm:max-w-[16rem]"
      title={title}
    >
      <span className="material-symbols-outlined shrink-0" style={{ fontSize: 12, lineHeight: 1 }}>key</span>
      <span className="truncate font-mono text-[10.5px] text-[var(--t-text)]">{label}</span>
      {copyValue && (
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? translate("Copied") : translate("Copy API key")}
          title={copied ? translate("Copied") : translate("Copy API key")}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-[var(--t-dim)] transition-colors hover:bg-[var(--t-line-soft)] hover:text-[var(--t-ink)]"
        >
          <span className={`material-symbols-outlined ${copied ? "text-[var(--t-ok)]" : ""}`} style={{ fontSize: 13, lineHeight: 1 }}>
            {copied ? "check" : "content_copy"}
          </span>
        </button>
      )}
    </span>
  );
}

function RecentRequests({ requests = [], admin = false }) {
  const [, setLocaleVersion] = useState(0);
  const [liveRequests, setLiveRequests] = useState([]);
  const [feedState, setFeedState] = useState("loading");
  const [blockedIps, setBlockedIps] = useState([]);
  useEffect(() => onLocaleChange(() => setLocaleVersion((value) => value + 1)), []);

  useEffect(() => {
    if (!admin) return;
    let active = true;
    const load = () => fetch("/api/admin/ip-blocklist", { cache: "no-store" })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (active && d?.entries) setBlockedIps(d.entries.map((e) => e.ip || e)); })
      .catch(() => {});
    load();
    const timer = setInterval(load, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [admin]);

  const toggleBlockIp = async (ip, isBlocked) => {
    try {
      if (isBlocked) {
        const res = await fetch(`/api/admin/ip-blocklist?ip=${encodeURIComponent(ip)}`, { method: "DELETE" });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          setBlockedIps((data.entries || []).map((e) => e.ip || e));
        }
      } else {
        const res = await fetch("/api/admin/ip-blocklist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ips: [ip], message: "Your IP has been blocked by the administrator." }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          setBlockedIps((data.entries || []).map((e) => e.ip || e));
        }
      }
    } catch {  }
  };
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(admin ? "/api/usage/logs-admin" : "/api/usage/logs", { cache: "no-store" });
        if (!response.ok) throw new Error("Request feed unavailable");
        const logs = await response.json();
        if (!active || !Array.isArray(logs)) return;
        setLiveRequests(logs.slice(0, 40).map((log) => {
          const parts = String(log).split(" | ");
          const stamp = parts[0] || "";
          const match = stamp.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
          return {
            id: `${stamp}|${parts[1]}|${parts[3]}`,
            timestamp: match ? `${match[1]}T${match[2]}Z` : stamp,
            model: parts[1] || "Unknown model",
            provider: parts[2] || "",
            promptTokens: Number(String(parts[4] || "0").replace(/,/g, "")) || 0,
            completionTokens: Number(String(parts[5] || "0").replace(/,/g, "")) || 0,
            status: parts[6] || "ok",
            clientIp: parts[7] || null,
            apiKeyName: parts[8] || "",
            apiKeyMasked: parts[9] || "",
            apiKeyFull: parts[10] || "",
          };
        }));
        setFeedState("live");
      } catch {
        if (active) setFeedState("offline");
      } finally {
        inFlight = false;
      }
    };
    load();
    const timer = setInterval(load, 3000);
    const stream = new EventSource("/api/usage/stream");
    stream.onmessage = () => { load(); };
    stream.onerror = () => {};
    return () => {
      active = false;
      clearInterval(timer);
      stream.close();
    };
  }, []);
  const feedRequests = liveRequests.length ? liveRequests : requests;
  const ips = useMemo(
    () => [...new Set(feedRequests.map((r) => r.clientIp).filter(Boolean))].sort(),
    [feedRequests]
  );
  const geo = useIpGeo(ips);

  return (
    <section className="an-panel flex min-w-0 flex-col overflow-hidden h-[min(78dvh,820px)] min-h-[min(680px,78dvh)] lg:h-full lg:min-h-[700px] lg:max-h-[960px]">
      <header className="an-panel-head">
        <span className="an-panel-ico" aria-hidden>
          <span className="material-symbols-outlined">bolt</span>
        </span>
        <div className="min-w-0 flex-1">
           <h2 className="an-panel-title">{translate("Live Request Feed")}</h2>
            <p className="an-panel-sub">{translate("Incoming requests")} · {feedState === "live" ? translate("Live") : feedState === "offline" ? translate("Connection unavailable") : translate("Connecting…")}</p>
        </div>
      </header>

      {!feedRequests.length ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-[var(--t-muted)]">
          <span className="material-symbols-outlined text-[32px] opacity-30">chat_bubble_outline</span>
           <span className="text-xs font-medium">{translate("No incoming requests yet")}</span>
        </div>
      ) : (
        <ul className="flex-1 overflow-y-auto divide-y divide-[var(--t-line-soft)]">
          {feedRequests.slice(0, 40).map((r, i) => {
            const ok = !r.status || r.status === "ok" || r.status === "success";
            return (
              <li
                key={r.id || i}
                className="flex flex-col gap-1 px-3 py-1.5 transition-colors hover:bg-[var(--t-raised)]/60 sm:px-4 sm:py-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`size-1.5 rounded-full shrink-0 ${ok ? "bg-[var(--t-ok)]" : "bg-[var(--t-danger)]"}`}
                    title={ok ? "OK" : String(r.status)}
                  />
                  <span className="flex-1 truncate font-mono text-xs text-[var(--t-text)]" title={r.model}>
                    {r.model}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--t-dim)]">
                    <TimeAgo timestamp={r.timestamp} />
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pl-3.5 min-w-0">
                  <div className="flex items-center gap-2.5 font-mono text-[10.5px] tabular-nums">
                    <span className="inline-flex items-center gap-0.5 text-[var(--t-danger)]" title={translate("Input tokens")}>
                      <span className="material-symbols-outlined" style={{ fontSize: 12, lineHeight: 1 }}>arrow_upward</span>
                      {fmt(r.promptTokens)}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[var(--t-ok)]" title={translate("Output tokens")}>
                      <span className="material-symbols-outlined" style={{ fontSize: 12, lineHeight: 1 }}>arrow_downward</span>
                      {fmt(r.completionTokens)}
                    </span>
                  </div>
                  <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5">
                    <RequestKey name={r.apiKeyName} masked={r.apiKeyMasked} fullKey={admin ? r.apiKeyFull : ""} />
                    <RequestIp
                      ip={r.clientIp}
                      geo={r.clientIp ? geo.get(r.clientIp) : null}
                      admin={admin}
                      blocked={admin && blockedIps.some((entry) => normalizeIp(entry) === normalizeIp(r.clientIp))}
                      onToggleBlock={toggleBlockIp}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RequestIpStats() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ ips: [], pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 0 } });
  const ips = useMemo(() => data.ips.map((item) => item.ip), [data.ips]);
  const geo = useIpGeo(ips);

  useEffect(() => {
    let active = true;
    const load = () => fetch(`/api/usage/ip-stats?page=${page}&pageSize=10`, { cache: "no-store" })
      .then((res) => res.ok ? res.json() : null)
      .then((next) => { if (active && next) setData(next); })
      .catch(() => {});
    load();
    const timer = setInterval(load, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [page]);

  return (
    <section className="an-panel flex min-w-0 flex-col overflow-hidden">
      <header className="an-panel-head">
        <span className="an-panel-ico" aria-hidden><span className="material-symbols-outlined">public</span></span>
        <div className="min-w-0 flex-1">
          <h2 className="an-panel-title">{translate("Requests by IP")}</h2>
          <p className="an-panel-sub">{translate("Most active client addresses")}</p>
        </div>
      </header>
      {!data.ips.length ? (
        <div className="px-4 py-8 text-center text-xs text-[var(--t-muted)]">{translate("No client IP data yet")}</div>
      ) : (
        <>
          <ol className="divide-y divide-[var(--t-line-soft)]">
            {data.ips.map((item, index) => (
              <li key={item.ip} className="flex items-center gap-3 px-4 py-2.5">
                <span className="w-6 shrink-0 text-center font-mono text-xs text-[var(--t-dim)]">{(page - 1) * data.pagination.pageSize + index + 1}</span>
                <div className="min-w-0 flex-1"><RequestIp ip={item.ip} geo={geo.get(item.ip)} /></div>
                <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--t-text)]">{Number(item.requests).toLocaleString()}</span>
                <span className="hidden shrink-0 text-[10px] text-[var(--t-dim)] sm:inline">{translate("requests")}</span>
              </li>
            ))}
          </ol>
          <Pagination
            currentPage={data.pagination.page}
            pageSize={data.pagination.pageSize}
            totalItems={data.pagination.totalItems}
            onPageChange={setPage}
            className="gap-2 py-2"
          />
        </>
      )}
    </section>
  );
}

function sortData(dataMap, pendingMap = {}, sortBy, sortOrder) {
  return Object.entries(dataMap || {})
    .map(([key, data]) => {
      const totalTokens = (data.promptTokens || 0) + (data.completionTokens || 0);
      const totalCost = data.cost || 0;
      const cachedTokens = data.cachedTokens || 0;
      const nonCachedInput = Math.max(0, (data.promptTokens || 0) - cachedTokens);
      const inputCost = totalTokens > 0 ? nonCachedInput * (totalCost / totalTokens) : 0;
      const cachedCost = totalTokens > 0 ? cachedTokens * (totalCost / totalTokens) : 0;
      const outputCost = totalTokens > 0 ? (data.completionTokens || 0) * (totalCost / totalTokens) : 0;
      return { ...data, key, totalTokens, totalCost, inputCost, cachedCost, outputCost, pending: pendingMap[key] || 0 };
    })
    .sort((a, b) => {
      let valA = a[sortBy];
      let valB = b[sortBy];
      if (typeof valA === "string") valA = valA.toLowerCase();
      if (typeof valB === "string") valB = valB.toLowerCase();
      if (valA < valB) return sortOrder === "asc" ? -1 : 1;
      if (valA > valB) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });
}

function getGroupKey(item, keyField) {
  switch (keyField) {
    case "rawModel": return item.rawModel || "Unknown Model";
    case "accountName": return item.accountName || `Account ${item.connectionId?.slice(0, 8)}...` || "Unknown Account";
    case "keyName": return item.apiKeyMasked ? `${item.keyName} (${item.apiKeyMasked})` : item.keyName || "Unknown Key";
    case "endpoint": return item.endpoint || "Unknown Endpoint";
    default: return item[keyField] || "Unknown";
  }
}

function groupDataByKey(data, keyField) {
  if (!Array.isArray(data)) return [];
  const groups = {};
  data.forEach((item) => {
    const gk = getGroupKey(item, keyField);
    if (!groups[gk]) {
      groups[gk] = {
        groupKey: gk,
        summary: { requests: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0, cost: 0, inputCost: 0, cachedCost: 0, outputCost: 0, lastUsed: null, pending: 0 },
        items: [],
      };
    }
    const s = groups[gk].summary;
    s.requests += item.requests || 0;
    s.promptTokens += item.promptTokens || 0;
    s.completionTokens += item.completionTokens || 0;
    s.cachedTokens += item.cachedTokens || 0;
    s.totalTokens += item.totalTokens || 0;
    s.cost += item.cost || 0;
    s.inputCost += item.inputCost || 0;
    s.cachedCost += item.cachedCost || 0;
    s.outputCost += item.outputCost || 0;
    s.pending += item.pending || 0;
    if (item.lastUsed && (!s.lastUsed || new Date(item.lastUsed) > new Date(s.lastUsed))) {
      s.lastUsed = item.lastUsed;
    }
    groups[gk].items.push(item);
  });
  return Object.values(groups);
}

const MODEL_COLUMNS = [
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const ACCOUNT_COLUMNS = [
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "accountName", label: "Account" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const API_KEY_COLUMNS = [
  { field: "keyName", label: "API Key Name" },
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const ENDPOINT_COLUMNS = [
  { field: "endpoint", label: "Endpoint" },
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const TABLE_OPTIONS = [
  { value: "model", label: "Usage per Model" },
  { value: "account", label: "Penggunaan per Akun" },
  { value: "apiKey", label: "Penggunaan per API Key" },
  { value: "endpoint", label: "Penggunaan per Endpoint" },
];

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "60d", label: "60D" },
  { value: "all", label: "All" },
];

export default function UsageStats({ period: periodProp, setPeriod: setPeriodProp, hidePeriodSelector = false, admin = false } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const sortBy = searchParams.get("sortBy") || "rawModel";
  const sortOrder = searchParams.get("sortOrder") || "asc";

  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  usePageReady(loading);
  const [fetching, setFetching] = useState(false);
  const [tableView, setTableView] = useState("model");
  const [viewMode, setViewMode] = useState("costs");
  const [providers, setProviders] = useState([]);
  const [extraProviders, setExtraProviders] = useState([]);
  const [periodLocal, setPeriodLocal] = useState("today");
  const isInitialLoad = useRef(true);
  const hasLoadedStats = useRef(false);
  const statsCache = useRef({});
  const period = periodProp ?? periodLocal;
  const setPeriod = setPeriodProp ?? setPeriodLocal;

  useEffect(() => {
    if (!stats) return;
    const known = new Set(
      [...providers, ...extraProviders].map((item) => String(item.provider || item.id || "").toLowerCase())
    );
    const additions = [];
    const remember = (provider) => {
      const key = String(provider || "").toLowerCase();
      if (!key || known.has(key)) return;
      known.add(key);
      additions.push({ provider, name: provider });
    };
    for (const request of (stats.activeRequests || [])) remember(request.provider);
    for (const request of (stats.recentRequests || [])) remember(request.provider);
    if (additions.length) setExtraProviders((previous) => [...previous, ...additions]);
  }, [stats, providers, extraProviders]);

  const topologyProviders = useMemo(
    () => [...extraProviders, ...providers],
    [extraProviders, providers]
  );

  useEffect(() => {
    Promise.all([
      fetch("/api/providers").then((r) => r.ok ? r.json() : null),
      fetch("/api/provider-nodes").then((r) => r.ok ? r.json() : null),
      fetch("/api/usage/providers").then((r) => r.ok ? r.json() : null),
    ])
      .then(([d, nodesData, usageProviders]) => {
        const nodeNameMap = {};
        for (const node of (nodesData?.nodes || [])) {
          nodeNameMap[node.id] = node.name;
        }
        const seen = new Set();
        const unique = (d?.connections || []).filter((c) => {
          if (c.isActive === false) return false;
          if (!isLLMProvider(c.provider)) return false;
          if (AI_PROVIDERS[c.provider]?.hidden) return false;
          if (seen.has(c.provider)) return false;
          seen.add(c.provider);
          return true;
        }).map((c) => ({
          ...c,
          nodeName: nodeNameMap[c.provider] || null,
        }));
        const noAuthProviders = Object.values(FREE_PROVIDERS)
          .filter((p) => p.noAuth && !p.hidden && !seen.has(p.id) && isLLMProvider(p.id))
          .map((p) => ({ provider: p.id, name: p.name }));
        const extras = (usageProviders?.providers || [])
          .filter((item) => item?.id && !seen.has(item.id))
          .map((item) => ({ provider: item.id, name: item.name || item.id }));
        const merged = [];
        const pushUnique = (entry) => {
          const id = String(entry.provider || entry.id || "").toLowerCase();
          if (!id || merged.some((existing) => String(existing.provider || existing.id || "").toLowerCase() === id)) return;
          merged.push(entry);
        };
        for (const entry of extras) pushUnique(entry);
        for (const entry of unique) pushUnique(entry);
        for (const entry of noAuthProviders) pushUnique(entry);
        setProviders(merged);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const periodsToPreload = ["24h", "7d", "30d", "60d"];
    const preloadTimer = setTimeout(() => {
      periodsToPreload.forEach(p => {
        if (p !== period && !statsCache.current[p]) {
          fetch(`/api/usage/stats?period=${encodeURIComponent(p)}`, { cache: "no-store" })
            .then(r => r.ok ? r.json() : null)
            .then(data => {
              if (data) statsCache.current[p] = data;
            })
            .catch(() => {});
        }
      });
    }, 1000);
    return () => clearTimeout(preloadTimer);
  }, [period]);

  useEffect(() => {
    const initial = isInitialLoad.current;
    if (initial) isInitialLoad.current = false;

    if (statsCache.current[period]) {
      setStats((prev) => ({ ...prev, ...statsCache.current[period] }));
      if (initial) setLoading(false);
      setFetching(false);
      hasLoadedStats.current = true;

      fetch(`/api/usage/stats?period=${period}`, { cache: "no-store" })
        .then((r) => r.ok ? r.json() : null)
        .then((data) => {
          if (data) {
            statsCache.current[period] = data;
            setStats((prev) => ({ ...prev, ...data }));
          }
        })
        .catch(() => {});

      return;
    }

    if (initial) {
      setLoading(true);
    } else {
      setFetching(true);
    }

    fetch(`/api/usage/stats?period=${period}`, { cache: "no-store" })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data) {
          hasLoadedStats.current = true;
          statsCache.current[period] = data;
          setStats((prev) => ({ ...prev, ...data }));
        }
      })
      .catch(() => {})
      .finally(() => {
        setLoading(false);
        setFetching(false);
      });
  }, [period]);

  useEffect(() => {
    const es = new EventSource("/api/usage/stream");

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        setStats((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            activeRequests: data.activeRequests,
            recentRequests: data.recentRequests,
            errorProvider: data.errorProvider,
            pending: data.pending,
          };
        });
        if (hasLoadedStats.current) setLoading(false);
      } catch (err) {
        console.error("[SSE CLIENT] parse error:", err);
      }
    };

    es.onerror = () => setLoading(false);

    return () => es.close();
  }, []);

  const toggleSort = useCallback((tableType, field) => {
    const params = new URLSearchParams(searchParams.toString());
    if (params.get("sortBy") === field) {
      params.set("sortOrder", params.get("sortOrder") === "asc" ? "desc" : "asc");
    } else {
      params.set("sortBy", field);
      params.set("sortOrder", "asc");
    }
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [searchParams, router]);

  const activeTableConfig = useMemo(() => {
    if (!stats) return null;
    switch (tableView) {
      case "model": {
        const pendingMap = stats.pending?.byModel || {};
        return {
          columns: MODEL_COLUMNS,
          groupedData: groupDataByKey(sortData(stats.byModel, pendingMap, sortBy, sortOrder), "rawModel"),
          storageKey: "usage-stats:expanded-models",
          emptyMessage: "No usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-text-muted">—</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className={`px-6 py-3 font-medium transition-colors ${item.pending > 0 ? "text-primary" : ""}`}>{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant={item.pending > 0 ? "primary" : "neutral"} size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      case "account": {
        const pendingMap = {};
        if (stats?.pending?.byAccount) {
          Object.entries(stats.byAccount || {}).forEach(([accountKey, data]) => {
            const connPending = stats.pending.byAccount[data.connectionId];
            if (connPending) {
              const modelKey = data.provider ? `${data.rawModel} (${data.provider})` : data.rawModel;
              pendingMap[accountKey] = connPending[modelKey] || 0;
            }
          });
        }
        return {
          columns: ACCOUNT_COLUMNS,
          groupedData: groupDataByKey(sortData(stats.byAccount, pendingMap, sortBy, sortOrder), "accountName"),
          storageKey: "usage-stats:expanded-accounts",
          emptyMessage: "No account-specific usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-text-muted">—</td>
              <td className="px-6 py-3 text-text-muted">—</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className={`px-6 py-3 font-medium transition-colors ${item.pending > 0 ? "text-primary" : ""}`}>{item.accountName || `Account ${item.connectionId?.slice(0, 8)}...`}</td>
              <td className={`px-6 py-3 font-medium transition-colors ${item.pending > 0 ? "text-primary" : ""}`}>{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant={item.pending > 0 ? "primary" : "neutral"} size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      case "apiKey": {
        return {
          columns: API_KEY_COLUMNS,
          groupedData: groupDataByKey(sortData(stats.byApiKey, {}, sortBy, sortOrder), "keyName"),
          storageKey: "usage-stats:expanded-apikeys",
          emptyMessage: "No API key usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-text-muted">—</td>
              <td className="px-6 py-3 text-text-muted">—</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className="px-6 py-3 font-medium font-mono text-xs">{item.apiKeyMasked || item.keyName}</td>
              <td className="px-6 py-3">{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant="neutral" size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      case "endpoint":
      default: {
        return {
          columns: ENDPOINT_COLUMNS,
          groupedData: groupDataByKey(sortData(stats.byEndpoint, {}, sortBy, sortOrder), "endpoint"),
          storageKey: "usage-stats:expanded-endpoints",
          emptyMessage: "No endpoint usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3 text-text-muted">—</td>
              <td className="px-6 py-3 text-text-muted">—</td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className="px-6 py-3 font-medium font-mono text-sm">{item.endpoint}</td>
              <td className="px-6 py-3">{item.rawModel}</td>
              <td className="px-6 py-3"><Badge variant="neutral" size="sm">{item.provider}</Badge></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
    }
  }, [stats, tableView, sortBy, sortOrder]);

  if (!stats && !loading) return <div className="text-text-muted">Failed to load usage statistics.</div>;

  const spinner = (
    <div className="flex items-center justify-center py-14 text-text-muted gap-2">
      <span className="material-symbols-outlined text-[28px] animate-spin text-primary">progress_activity</span>
      <span className="text-sm font-medium">Memuat data...</span>
    </div>
  );

  return (
    <div className="an-scope us-page-content">
      {}
      {!hidePeriodSelector && (
        <div className="flex w-full items-center gap-2 sm:w-auto sm:self-end">
          <AntaresSegmented
            options={PERIODS}
            value={period}
            onChange={setPeriod}
            size="sm"
            className="w-full sm:w-auto"
          />
          {fetching && (
            <span className="material-symbols-outlined text-[16px] text-primary animate-spin">progress_activity</span>
          )}
        </div>
      )}

      {}
      <section className="us-section">
        {loading ? spinner : <OverviewCards stats={stats} />}
      </section>

      {}
      <section className="us-section">
        {loading ? spinner : (
          <div className="grid min-w-0 grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
            <ProviderTopology
              providers={topologyProviders}
              activeRequests={stats.activeRequests || []}
              lastProvider={stats.recentRequests?.[0]?.provider || ""}
              errorProvider={stats.errorProvider || ""}
              pulseToken={`${stats.recentRequests?.[0]?.timestamp || ""}|${stats.recentRequests?.[0]?.provider || ""}`}
            />
            <RecentRequests requests={stats.recentRequests || []} admin={admin} />
          </div>
        )}
      </section>

      {}
      <section className="us-section">
        <RequestIpStats />
      </section>

      {}
      <section className="us-section">
        {loading ? spinner : <UsageChart period={period} />}
      </section>

      {}
      {!loading && (stats.byProvider || stats.byModel) && (
        <section className="us-section">
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
            <ProviderBarChart byProvider={stats.byProvider} />
            <TopModelsChart byModel={stats.byModel} />
          </div>
        </section>
      )}

      {}
      <section className="us-section">
        <div className="flex flex-col gap-3">
          <div className="us-table-toolbar">
            <AntaresSelect
              value={tableView}
              onChange={(e) => setTableView(e.target.value)}
              ariaLabel={translate("View")}
              className="w-full sm:w-auto"
              options={TABLE_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
            />
            <div className="flex items-center gap-2">
              <AntaresSegmented
                options={[
                  { value: "costs", label: translate("Cost") },
                  { value: "tokens", label: translate("Tokens") },
                ]}
                value={viewMode}
                onChange={setViewMode}
                size="sm"
              />
            </div>
          </div>
          {loading ? spinner : activeTableConfig && (
            <UsageTable
              title={TABLE_OPTIONS.find((opt) => opt.value === tableView)?.label || "Usage Breakdown"}
              columns={activeTableConfig.columns}
              groupedData={activeTableConfig.groupedData}
              tableType={tableView}
              sortBy={sortBy}
              sortOrder={sortOrder}
              onToggleSort={toggleSort}
              viewMode={viewMode}
              storageKey={activeTableConfig.storageKey}
              renderSummaryCells={activeTableConfig.renderSummaryCells}
              renderDetailCells={activeTableConfig.renderDetailCells}
              emptyMessage={activeTableConfig.emptyMessage}
            />
          )}
        </div>
      </section>
    </div>
  );
}
