"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { getProviderIconSrc, markProviderIconMissing } from "@/shared/utils/providerIcon";
import Soft3DLogo from "@/shared/components/Soft3DLogo";

const ACTIVE_TIMEOUT_MS = 60000;
const ACTIVE_TICK_MS = 1000;
const PULSE_LIFETIME_MS = 1500;
const MAX_NODES = 14;

function getProviderConfig(id) {
  return AI_PROVIDERS[id] || { color: "#6b7280", name: id };
}

function getProviderImageUrl(provider) {
  return getProviderIconSrc(provider.provider)
    || getProviderIconSrc(provider.nodeName)
    || getProviderIconSrc(provider.providerType === "anthropic-compatible" ? "anthropic" : "openai");
}

function ProviderIcon({ providerId, imageUrl, color, size = 18 }) {
  const [failed, setFailed] = useState(false);
  const src = imageUrl || getProviderIconSrc(providerId);
  const config = getProviderConfig(providerId);
  const textIcon = config.textIcon || (providerId || "?").slice(0, 2).toUpperCase();
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={providerId}
        style={{ width: size, height: size, objectFit: "contain" }}
        onError={() => {
          const match = src.match(/^\/providers\/([^/]+)\.png$/i);
          if (match) markProviderIconMissing(match[1]);
          setFailed(true);
        }}
      />
    );
  }
  return <span style={{ fontSize: size * 0.62, fontWeight: 900, color, lineHeight: 1 }}>{textIcon}</span>;
}

ProviderIcon.propTypes = {
  providerId: PropTypes.string,
  imageUrl: PropTypes.string,
  color: PropTypes.string,
  size: PropTypes.number,
};

function clampLabel(value, max) {
  const text = String(value || "");
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function cablePath(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const c1 = horizontal ? { x: a.x + dx * 0.45, y: a.y } : { x: a.x, y: a.y + dy * 0.45 };
  const c2 = horizontal ? { x: b.x - dx * 0.45, y: b.y } : { x: b.x, y: b.y - dy * 0.45 };
  return `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`;
}

function providerMatches(provider, key) {
  if (!key) return false;
  const needle = String(key).toLowerCase();
  const values = [provider.provider, provider.id, provider.nodeName, provider.name]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  if (values.some((value) => value === needle)) return true;
  return values.some((value) => value.startsWith(needle) || needle.startsWith(value));
}

export default function ProviderTopology({
  providers = [],
  activeRequests = [],
  lastProvider = "",
  errorProvider = "",
  pulseToken = "",
}) {
  const uniqueProviders = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const provider of providers) {
      const key = String(provider.provider || provider.id || provider.name || "").toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(provider);
    }
    return list;
  }, [providers]);

  const shown = uniqueProviders.slice(0, MAX_NODES);
  const hiddenCount = Math.max(0, uniqueProviders.length - shown.length);
  const displayKey = useMemo(
    () => shown.map((provider) => String(provider.provider || provider.id || provider.name)).join(","),
    [shown]
  );

  const lastKey = lastProvider?.toLowerCase() || "";
  const errorKey = errorProvider?.toLowerCase() || "";

  const rawActive = useMemo(() => {
    const counts = new Map();
    for (const request of activeRequests) {
      const key = request.provider?.toLowerCase();
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [activeRequests]);

  const firstSeenRef = useRef({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const seen = firstSeenRef.current;
    const now = Date.now();
    for (const key of rawActive.keys()) if (!seen[key]) seen[key] = now;
    for (const key of Object.keys(seen)) if (!rawActive.has(key)) delete seen[key];
  }, [rawActive]);

  const activeCount = rawActive.size;

  useEffect(() => {
    if (activeCount === 0) return;
    const timer = setInterval(() => setTick((value) => value + 1), ACTIVE_TICK_MS);
    return () => clearInterval(timer);
  }, [activeCount]);

  const activeSet = useMemo(() => {
    const now = Date.now();
    const set = new Set();
    for (const key of rawActive.keys()) {
      const seenAt = firstSeenRef.current[key];
      if (!seenAt || now - seenAt < ACTIVE_TIMEOUT_MS) set.add(key);
    }
    return set;
  }, [rawActive, tick]);

  const layout = useMemo(() => {
    const total = shown.length;
    const width = 560;
    const rowsPerColumn = Math.ceil(total / 2);
    const height = total <= 8 ? 300 : Math.max(300, 56 + Math.max(0, rowsPerColumn - 1) * 42 + 56);
    const hubX = width / 2;
    const hubY = height / 2 - 2;

    if (total === 0) return { width, height, hubX, hubY, nodes: [] };
    if (total <= 2) {
      return {
        width,
        height,
        hubX,
        hubY,
        nodes: shown.map((provider, index) => ({ provider, x: index === 0 ? 96 : width - 96, y: hubY })),
      };
    }
    if (total <= 4) {
      const positions = [
        { x: 104, y: hubY - 78 },
        { x: width - 104, y: hubY - 78 },
        { x: 104, y: hubY + 78 },
        { x: width - 104, y: hubY + 78 },
      ];
      return { width, height, hubX, hubY, nodes: shown.map((provider, index) => ({ provider, ...positions[index] })) };
    }
    const leftCount = Math.ceil(total / 2);
    const rightCount = total - leftCount;
    const top = height <= 300 ? 52 : 44;
    const bottom = height - top;
    const yFor = (count, index) => (count <= 1 ? hubY : top + ((bottom - top) * index) / (count - 1));
    return {
      width,
      height,
      hubX,
      hubY,
      nodes: shown.map((provider, index) => (
        index < leftCount
          ? { provider, x: 100, y: yFor(leftCount, index) }
          : { provider, x: width - 100, y: yFor(rightCount, index - leftCount) }
      )),
    };
  }, [shown]);

  const { width: W, height: H, hubX, hubY, nodes } = layout;

  const [pulses, setPulses] = useState([]);
  const lastTokenRef = useRef("");

  useEffect(() => {
    if (!pulseToken || pulseToken === lastTokenRef.current) return;
    lastTokenRef.current = pulseToken;
    const providerKey = pulseToken.split("|").slice(1).join("|");
    const index = shown.findIndex((provider) => providerMatches(provider, providerKey));
    if (index < 0) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPulses((previous) => [...previous.slice(-6), { id, index }]);
    setTimeout(() => setPulses((previous) => previous.filter((pulse) => pulse.id !== id)), PULSE_LIFETIME_MS);
  }, [pulseToken, displayKey, shown]);

  const nodeWidth = 138;
  const nodeHeight = 36;
  const hubWidth = 96;
  const hubHeight = 66;

  return (
    <section className="an-panel flex min-w-0 flex-col overflow-hidden">
      <header className="an-panel-head">
        <span className="an-panel-ico" aria-hidden>
          <span className="material-symbols-outlined">device_hub</span>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="an-panel-title">Provider Topology</h2>
          <p className="an-panel-sub">
            <span>{uniqueProviders.length}</span> <span>provider terhubung</span>
            {hiddenCount > 0 && <span className="ml-1 text-[var(--t-dim)]">· +{hiddenCount} lainnya</span>}
          </p>
        </div>
        <div className="an-panel-actions">
          {activeCount > 0 && (
            <span className="an-chip ok">
              <span className="size-1.5 shrink-0 rounded-full bg-[var(--t-ok)] animate-pulse" />
              <span>{activeCount}</span> <span>active</span>
            </span>
          )}
        </div>
      </header>

      {uniqueProviders.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 py-10 text-[var(--t-muted)]">
          <span className="material-symbols-outlined text-[32px] opacity-25">device_hub</span>
          <span className="text-xs font-mono">No provider connected</span>
        </div>
      ) : (
        <div className="relative flex flex-1 items-center justify-center border-t border-[var(--t-line-soft)] bg-[var(--t-bg)] p-0">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse 60% 70% at 50% 50%, color-mix(in srgb, var(--t-accent) 7%, transparent), transparent 70%)",
            }}
          />
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="relative z-10 block h-auto w-full"
            style={{ maxHeight: H }}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Provider topology diagram"
          >
            <defs>
              <pattern id="topo-grid" width="28" height="28" patternUnits="userSpaceOnUse">
                <path d="M28 0H0V28" fill="none" stroke="var(--t-line)" strokeOpacity="0.28" strokeWidth="1" />
              </pattern>
              <radialGradient id="topo-hub-fill" cx="50%" cy="35%" r="75%">
                <stop offset="0%" stopColor="var(--t-card)" />
                <stop offset="100%" stopColor="var(--t-bg)" />
              </radialGradient>
              <radialGradient id="topo-hub-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--t-accent)" stopOpacity="0.24" />
                <stop offset="100%" stopColor="var(--t-accent)" stopOpacity="0" />
              </radialGradient>
              <filter id="topo-soft-glow" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            <rect width={W} height={H} fill="url(#topo-grid)" />

            <circle cx={hubX} cy={hubY} r={120} fill="none" stroke="var(--t-line)" strokeOpacity="0.22" />
            <circle cx={hubX} cy={hubY} r={82} fill="none" stroke="var(--t-line)" strokeOpacity="0.16" strokeDasharray="2 8" />

            {nodes.map((node, index) => {
              const providerKey = String(node.provider.provider || node.provider.id || node.provider.name || "").toLowerCase();
              const active = activeSet.has(providerKey);
              const isLast = !active && (providerMatches(node.provider, lastKey) || providerKey === lastKey);
              const hasError = !active && (providerMatches(node.provider, errorKey) || providerKey === errorKey);
              const config = getProviderConfig(node.provider.provider);
              const color = config.color || "#6b7280";
              const hubEdgeX = node.x < hubX ? hubX - hubWidth / 2 : hubX + hubWidth / 2;
              const hubEdgeY = hubY + (node.y < hubY ? -hubHeight / 2 : hubHeight / 2);
              const from = { x: node.x + (node.x < hubX ? nodeWidth / 2 + 4 : -nodeWidth / 2 - 4), y: node.y };
              const to = { x: hubEdgeX + (node.x < hubX ? 6 : -6), y: hubEdgeY + (node.y < hubY ? -4 : 4) };
              const d = cablePath(from, to);
              const pathId = `topo-cable-${index}`;
              return (
                <g key={`cable-${providerKey}-${index}`}>
                  <path id={pathId} d={d} fill="none" stroke={active ? "var(--t-line)" : color} strokeWidth={1.3} strokeOpacity={active ? 0.2 : 0.3} />
                  {active && (
                    <>
                      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeOpacity={0.55} strokeLinecap="round" />
                      <path
                        d={d}
                        fill="none"
                        stroke={color}
                        strokeWidth={2.4}
                        strokeOpacity={0.95}
                        strokeLinecap="round"
                        strokeDasharray="10 14"
                        style={{ animation: "topo-flow 1s linear infinite" }}
                      />
                    </>
                  )}
                </g>
              );
            })}

            {pulses.map((pulse) => {
              const node = nodes[pulse.index];
              if (!node) return null;
              const color = getProviderConfig(node.provider.provider).color || "#6b7280";
              return (
                <circle key={pulse.id} r={3.4} fill={color} filter="url(#topo-soft-glow)">
                  <animateMotion dur="0.9s" begin="0s" fill="freeze">
                    <mpath href={`#topo-cable-${pulse.index}`} />
                  </animateMotion>
                  <animate attributeName="r" values="4;3;2" dur="0.9s" fill="freeze" />
                  <animate attributeName="opacity" values="1;1;0.4" dur="0.9s" fill="freeze" />
                </circle>
              );
            })}

            <g transform={`translate(${hubX}, ${hubY})`}>
              {activeCount > 0 && <circle r={70} fill="url(#topo-hub-glow)" />}
              <rect
                x={-hubWidth / 2}
                y={-hubHeight / 2}
                width={hubWidth}
                height={hubHeight}
                rx={16}
                fill="url(#topo-hub-fill)"
                stroke={activeCount > 0 ? "var(--t-accent)" : "var(--t-line)"}
                strokeWidth={1.6}
                style={{
                  filter: activeCount > 0
                    ? "drop-shadow(0 0 12px color-mix(in srgb, var(--t-accent) 30%, transparent))"
                    : "drop-shadow(0 2px 6px rgba(0,0,0,0.35))",
                }}
              />
              <foreignObject x={-15} y={-24} width={30} height={30}>
                <div style={{ width: "100%", height: "100%" }}>
                  <Soft3DLogo className="size-[30px]" />
                </div>
              </foreignObject>
              <text
                x={0}
                y={20}
                textAnchor="middle"
                fontSize={9}
                fontWeight={700}
                fill="var(--t-muted)"
                style={{ fontFamily: "var(--t-mono)", letterSpacing: "0.08em" }}
              >
                ROUTERMOD
              </text>
              {activeCount > 0 && (
                <g transform={`translate(${hubWidth / 2 - 10}, ${-hubHeight / 2 + 6})`}>
                  <rect x={-10} y={-6} width={20} height={13} rx={6.5} fill="var(--t-accent)" />
                  <text x={0} y={3.4} textAnchor="middle" fontSize={8} fontWeight={800} fill="#fff" style={{ fontFamily: "var(--t-mono)" }}>
                    {activeCount}
                  </text>
                </g>
              )}
            </g>

            {nodes.map((node, index) => {
              const providerKey = String(node.provider.provider || node.provider.id || node.provider.name || "").toLowerCase();
              const active = activeSet.has(providerKey);
              const isLast = !active && (providerMatches(node.provider, lastKey) || providerKey === lastKey);
              const hasError = !active && (providerMatches(node.provider, errorKey) || providerKey === errorKey);
              const config = getProviderConfig(node.provider.provider);
              const color = config.color || "#6b7280";
              const label = (config.name !== node.provider.provider ? config.name : null)
                || node.provider.nodeName
                || node.provider.name
                || node.provider.provider;
              const statusColor = active ? "#22c55e" : hasError ? "#ef4444" : isLast ? "#f59e0b" : color;
              const pulsing = pulses.some((pulse) => pulse.index === index);
              return (
                <g key={`node-${providerKey}-${index}`} transform={`translate(${node.x}, ${node.y})`}>
                  {pulsing && (
                    <rect
                      x={-nodeWidth / 2 - 3}
                      y={-nodeHeight / 2 - 3}
                      width={nodeWidth + 6}
                      height={nodeHeight + 6}
                      rx={14}
                      fill="none"
                      stroke={color}
                      strokeWidth={1.4}
                    >
                      <animate attributeName="stroke-opacity" values="0.9;0" dur="1.1s" fill="freeze" />
                    </rect>
                  )}
                  <rect
                    x={-nodeWidth / 2}
                    y={-nodeHeight / 2}
                    width={nodeWidth}
                    height={nodeHeight}
                    rx={12}
                    fill="var(--t-card)"
                    stroke={active ? color : hasError ? "#ef444488" : "var(--t-line)"}
                    strokeWidth={active ? 1.6 : 1.1}
                    style={{
                      filter: active
                        ? `drop-shadow(0 0 8px ${color}55)`
                        : "drop-shadow(0 1px 3px rgba(0,0,0,0.3))",
                    }}
                  />
                  <circle cx={-nodeWidth / 2 + 20} cy={0} r={12} fill={`${color}1f`} stroke={`${color}66`} strokeWidth={1} />
                  <foreignObject x={-nodeWidth / 2 + 11} y={-9} width={18} height={18}>
                    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <ProviderIcon
                        providerId={node.provider.provider}
                        imageUrl={getProviderImageUrl(node.provider)}
                        color={color}
                        size={13}
                      />
                    </div>
                  </foreignObject>
                  <text
                    x={-nodeWidth / 2 + 38}
                    y={4}
                    fontSize={11.5}
                    fontWeight={600}
                    fill="var(--t-ink)"
                    style={{ fontFamily: "var(--t-mono)" }}
                  >
                    {clampLabel(label, 13)}
                    <title>{label}</title>
                  </text>
                  <circle cx={nodeWidth / 2 - 11} cy={-nodeHeight / 2 + 11} r={2.8} fill={statusColor}>
                    {active && <animate attributeName="opacity" values="1;0.45;1" dur="1.6s" repeatCount="indefinite" />}
                  </circle>
                </g>
              );
            })}
          </svg>
        </div>
      )}
      {uniqueProviders.length > 0 && (
        <div className="flex flex-wrap items-center gap-4 border-t border-[var(--t-line-soft)] px-4 py-2.5 text-[10.5px] text-[var(--t-dim)]">
          <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[var(--t-ok)]" /> Active</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#f59e0b]" /> Last used</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#ef4444]" /> Error</span>
          <span className="ml-auto font-mono">{shown.length}/{uniqueProviders.length} nodes</span>
        </div>
      )}
      <style>{`
        @keyframes topo-flow { to { stroke-dashoffset: -24; } }
        @media (prefers-reduced-motion: reduce) {
          animateMotion, set, circle animate { display: none; }
        }
      `}</style>
    </section>
  );
}

ProviderTopology.propTypes = {
  providers: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    provider: PropTypes.string,
    name: PropTypes.string,
    nodeName: PropTypes.string,
  })),
  activeRequests: PropTypes.arrayOf(PropTypes.shape({
    provider: PropTypes.string,
    model: PropTypes.string,
    account: PropTypes.string,
  })),
  lastProvider: PropTypes.string,
  errorProvider: PropTypes.string,
  pulseToken: PropTypes.string,
};
