"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import KeyDashboardLayout from "../KeyDashboardLayout";
import StarField from "@/shared/components/StarField";
import { onLocaleChange, translate } from "@/i18n/runtime";


function MethodBadge({ method }) {
  const map = {
    GET:    "bg-emerald-500/10 text-emerald-500 ring-emerald-500/20",
    POST:   "bg-blue-500/10   text-blue-500   ring-blue-500/20",
    DELETE: "bg-rose-500/10   text-rose-500   ring-rose-500/20",
    PATCH:  "bg-amber-500/10  text-amber-500  ring-amber-500/20",
  };
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ring-1 ring-inset ${map[method] ?? "bg-[var(--t-raised)] text-[var(--t-muted)]"}`}>
      {method}
    </span>
  );
}

function Tag({ children, variant = "default" }) {
  const cls = {
    default:  "bg-[var(--t-raised)] text-[var(--t-muted)]",
    required: "bg-rose-500/10 text-rose-500",
    optional: "bg-[var(--t-raised)] text-[var(--t-dim)]",
    ok:       "bg-emerald-500/10 text-emerald-500",
    warn:     "bg-amber-500/10 text-amber-500",
  }[variant];
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none ${cls}`}>{children}</span>;
}

function Pre({ children }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(children).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); });
  };
  return (
    <div className="group relative">
      <pre className="overflow-x-auto rounded-xl border border-[var(--t-line)] bg-[#0d1117] p-4 font-mono text-[11.5px] leading-relaxed text-[#e6edf3]">
        <code>{children}</code>
      </pre>
      <button
        type="button"
        onClick={copy}
        className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-lg border border-[var(--t-line)] bg-[#161b22] px-2 py-1 text-[10px] text-[#8b949e] opacity-0 transition-opacity group-hover:opacity-100 hover:text-white"
      >
        <span className="material-symbols-outlined text-[13px]">{copied ? "check" : "content_copy"}</span>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Param({ name, type, required, children }) {
  return (
    <div className="flex gap-3 border-b border-[var(--t-line-soft)] py-2.5 last:border-0">
      <div className="w-36 shrink-0">
        <code className="text-[12px] font-semibold text-[var(--t-ink)]">{name}</code>
        {required
          ? <Tag variant="required" children="required" />
          : <Tag variant="optional" children="optional" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="mb-0.5 font-mono text-[11px] text-[var(--t-dim)]">{type}</p>
        <p className="text-[12.5px] text-[var(--t-muted)]">{children}</p>
      </div>
    </div>
  );
}


function LiveTester({ endpoint }) {
  const [open, setOpen] = useState(false);
  const [params, setParams]   = useState(() => Object.fromEntries((endpoint.testParams || []).map((p) => [p.name, p.default ?? ""])));
  const [result, setResult]   = useState(null);
  const [loading, setLoading] = useState(false);
  const [latency, setLatency] = useState(null);
  const abortRef = useRef(null);

  const run = async () => {
    setLoading(true);
    setResult(null);
    setLatency(null);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const isModelById = endpoint.path === "/v1/models/{model}";
      const proxyPayload = {
        path: isModelById ? "/v1/models" : endpoint.path,
        method: endpoint.method,
        ...(isModelById ? { modelId: params["model"] ?? "" } : {}),
      };

      if (endpoint.method === "POST") {
        const bodyObj = {};
        for (const p of (endpoint.testParams || [])) {
          const v = params[p.name];
          if (v === "" || v === undefined) continue;
          if (p.type === "integer" || p.type === "number") bodyObj[p.name] = Number(v);
          else if (p.type === "boolean") bodyObj[p.name] = v === "true";
          else if (p.type === "array") { try { bodyObj[p.name] = JSON.parse(v); } catch { bodyObj[p.name] = v; } }
          else bodyObj[p.name] = v;
        }
        proxyPayload.body = bodyObj;
      }

      const res = await fetch("/api/public/api-docs-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(proxyPayload),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      setLatency(data.latencyMs ?? null);
      const pretty = data.body && typeof data.body === "object"
        ? JSON.stringify(data.body, null, 2)
        : String(data.body ?? "");
      setResult({ status: data.status ?? res.status, ok: data.ok ?? res.ok, body: pretty });
    } catch (e) {
      if (e.name !== "AbortError") setResult({ status: 0, ok: false, body: e.message });
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-lg border border-[var(--t-accent)] px-3 py-1.5 text-xs font-medium text-[var(--t-accent)] transition-colors hover:bg-[var(--t-accent-soft)]"
      >
        <span className="material-symbols-outlined text-[14px]">play_circle</span>
        Try it
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-[var(--t-accent)]/40 bg-[var(--t-raised)] p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-[var(--t-accent)]">Live Test</p>
        <button type="button" onClick={() => setOpen(false)} className="text-[var(--t-dim)] hover:text-[var(--t-ink)]">
          <span className="material-symbols-outlined text-[16px]">close</span>
        </button>
      </div>

      {(endpoint.testParams || []).length > 0 && (
        <div className="space-y-2">
          {endpoint.testParams.map((p) => (
            <div key={p.name}>
              <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wider text-[var(--t-dim)]">
                {p.name}{p.required && <span className="ml-1 text-rose-500">*</span>}
                <span className="ml-1 normal-case font-normal text-[var(--t-dim)]">({p.type})</span>
              </label>
              {p.type === "textarea" ? (
                <textarea
                  rows={3}
                  value={params[p.name] ?? ""}
                  onChange={(e) => setParams((prev) => ({ ...prev, [p.name]: e.target.value }))}
                  placeholder={p.placeholder ?? ""}
                  className="w-full resize-none rounded-lg border border-[var(--t-line)] bg-[var(--t-field)] px-2.5 py-2 font-mono text-xs text-[var(--t-ink)] outline-none focus:border-[var(--t-accent)] placeholder:text-[var(--t-dim)]"
                />
              ) : (
                <input
                  type="text"
                  value={params[p.name] ?? ""}
                  onChange={(e) => setParams((prev) => ({ ...prev, [p.name]: e.target.value }))}
                  placeholder={p.placeholder ?? ""}
                  className="w-full rounded-lg border border-[var(--t-line)] bg-[var(--t-field)] px-2.5 py-1.5 font-mono text-xs text-[var(--t-ink)] outline-none focus:border-[var(--t-accent)] placeholder:text-[var(--t-dim)]"
                />
              )}
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={run}
        disabled={loading}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--t-accent)] px-3 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {loading
          ? <><span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span> Running…</>
          : <><span className="material-symbols-outlined text-[14px]">send</span> Send Request</>}
      </button>

      {result && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Tag variant={result.ok ? "ok" : "warn"}>{result.status || "ERR"}</Tag>
            {latency !== null && <span className="font-mono text-[10px] text-[var(--t-dim)]">{latency}ms</span>}
          </div>
          <pre className="max-h-64 overflow-auto rounded-xl border border-[var(--t-line)] bg-[#0d1117] p-3 font-mono text-[11px] leading-relaxed text-[#e6edf3]">
            {result.body?.slice(0, 4000)}
          </pre>
        </div>
      )}
    </div>
  );
}


function EndpointCard({ method, path, title, description, params, body, response, testParams }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl border border-[var(--t-line)] bg-[var(--t-card)] overflow-hidden transition-shadow hover:shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-[var(--t-raised)]"
      >
        <MethodBadge method={method} />
        <span className="min-w-0 flex-1 font-mono text-[13px] font-medium text-[var(--t-ink)] truncate">{path}</span>
        <span className="hidden sm:block max-w-xs shrink-0 truncate text-xs text-[var(--t-muted)]">{title}</span>
        <span
          className="material-symbols-outlined shrink-0 text-[18px] text-[var(--t-dim)] transition-transform duration-200"
          style={{ transform: open ? "rotate(180deg)" : undefined }}
        >expand_more</span>
      </button>

      {open && (
        <div className="border-t border-[var(--t-line)] px-5 py-5 space-y-5">
          <p className="text-sm text-[var(--t-muted)]">{description}</p>

          {}
          {params?.length > 0 && (
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-[var(--t-dim)]">Parameters</p>
              <div className="rounded-xl border border-[var(--t-line)] divide-y divide-[var(--t-line-soft)]">
                {params.map((p) => (
                  <div key={p.name} className="flex flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:gap-3">
                    <div className="flex items-center gap-2 w-full sm:w-40 shrink-0">
                      <code className="text-[12.5px] font-semibold text-[var(--t-ink)]">{p.name}</code>
                      <Tag variant={p.required ? "required" : "optional"}>{p.required ? "required" : "optional"}</Tag>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-[10.5px] text-[var(--t-dim)]">{p.type}</p>
                      <p className="text-[12.5px] text-[var(--t-muted)]">{p.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {}
          {body && (
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-[var(--t-dim)]">Request body</p>
              <Pre>{body}</Pre>
            </div>
          )}

          {}
          {response && (
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-[var(--t-dim)]">Response</p>
              <Pre>{response}</Pre>
            </div>
          )}

          {}
          <LiveTester endpoint={{ method, path, testParams }} />
        </div>
      )}
    </div>
  );
}


const SECTIONS = [
  { id: "quickstart", label: "Quick Start" },
  { id: "auth",       label: "Authentication" },
  { id: "chat",       label: "Chat Completions" },
  { id: "models",     label: "Models" },
  { id: "pricing",    label: "Pricing" },
  { id: "streaming",  label: "Streaming" },
  { id: "sdks",       label: "SDK Examples" },
  { id: "errors",     label: "Error Codes" },
];


export default function ApiDocsPage() {
  const router = useRouter();
  const [origin, setOrigin] = useState("");
  const [maskedKey, setMaskedKey] = useState("rmod-xxxxxxxxxxxxxxxx");
  const [activeSection, setActiveSection] = useState("quickstart");
  const [, setLocaleVersion] = useState(0);

  useEffect(() => onLocaleChange(() => setLocaleVersion((v) => v + 1)), []);

  useEffect(() => {
    setOrigin(window.location.origin);
    fetch("/api/public/key-dashboard", { cache: "no-store" })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d?.key?.masked) setMaskedKey(d.key.masked); })
      .catch(() => {});
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/public/key-dashboard", { method: "DELETE", cache: "no-store" }).catch(() => {});
    router.replace("/login-key");
  }, [router]);

  const base = origin || "https://your-gateway.com";

  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter(Boolean);
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible.length) setActiveSection(visible[0].target.id);
      },
      { rootMargin: "-20% 0px -70% 0px" }
    );
    els.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, []);

  return (
    <KeyDashboardLayout onLogout={logout}>
      <div className="an-scope an-shell key-dashboard-page">
        <div className="an-shell-bg" aria-hidden><StarField /></div>

        <div className="key-dashboard-main">

          {}
          <header className="key-dashboard-title-row">
            <div className="key-dashboard-title-copy">
              <p className="an-eyebrow">
                <span className="an-num">10</span><span className="an-rule" />
                <span>{translate("RouterMod · AI Gateway")}</span>
              </p>
              <h1 className="an-h1">{translate("API Documentation")}</h1>
              <p className="an-hint key-dashboard-intro">
                {translate("OpenAI-compatible REST API. Change the base URL and your key — everything else stays the same.")}
              </p>
            </div>
            {}
            <div className="flex items-center gap-2 rounded-xl border border-[var(--t-line)] bg-[var(--t-raised)] px-3 py-2 self-start mt-1">
              <span className="material-symbols-outlined text-[13px] text-[var(--t-accent)]">link</span>
              <code className="font-mono text-[11.5px] text-[var(--t-ink)] break-all">{base}/v1</code>
            </div>
          </header>

          {}
          <div className="flex flex-wrap gap-2 mb-5 -mt-2">
            <span className="flex items-center gap-1.5 rounded-full border border-[var(--t-line)] bg-[var(--t-raised)] px-3 py-1 text-[11px] font-medium text-[var(--t-muted)]">
              <span className="material-symbols-outlined text-[13px] text-[var(--t-accent)]">verified</span>
              OpenAI-compatible
            </span>
            <span className="flex items-center gap-1.5 rounded-full border border-[var(--t-line)] bg-[var(--t-raised)] px-3 py-1 text-[11px] font-medium text-[var(--t-muted)]">
              <span className="material-symbols-outlined text-[13px] text-emerald-500">bolt</span>
              REST API v1
            </span>
            <span className="flex items-center gap-1.5 rounded-full border border-[var(--t-line)] bg-[var(--t-raised)] px-3 py-1 text-[11px] font-medium text-[var(--t-muted)]">
              <span className="material-symbols-outlined text-[13px] text-amber-500">key</span>
              {maskedKey}
            </span>
          </div>

          {}
          <div className="mb-5 flex flex-wrap gap-1.5 xl:hidden">
            {SECTIONS.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${activeSection === s.id ? "border-[var(--t-accent)] bg-[var(--t-accent-soft)] text-[var(--t-accent)]" : "border-[var(--t-line)] bg-[var(--t-raised)] text-[var(--t-muted)] hover:text-[var(--t-ink)]"}`}
              >
                {s.label}
              </a>
            ))}
          </div>

          <div className="flex gap-6 items-start">

            {}
            <nav className="sticky top-4 hidden w-40 shrink-0 self-start xl:block" aria-label="On this page">
              <p className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-widest text-[var(--t-dim)]">On this page</p>
              <ul className="space-y-0.5">
                {SECTIONS.map((s) => (
                  <li key={s.id}>
                    <a
                      href={`#${s.id}`}
                      className={`flex rounded-lg px-3 py-1.5 text-xs transition-colors ${activeSection === s.id ? "bg-[var(--t-accent-soft)] font-medium text-[var(--t-accent)]" : "text-[var(--t-muted)] hover:bg-[var(--t-raised)] hover:text-[var(--t-ink)]"}`}
                    >
                      {s.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            {}
            <div className="min-w-0 flex-1 space-y-10">

              {}
              <section id="quickstart" className="scroll-mt-4">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">Quick Start</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { icon: "key",            step: "1", label: "Get your key",    desc: "Login with your API key — shown as masked on the Dashboard." },
                    { icon: "link",           step: "2", label: "Set base URL",    desc: `Point your SDK or HTTP client to ${base}/v1.` },
                    { icon: "model_training", step: "3", label: "Pick a model",   desc: "Call /v1/models to list models available to your key." },
                    { icon: "send",           step: "4", label: "Send a request",  desc: "Same OpenAI request shape — no other changes needed." },
                  ].map((item) => (
                    <div key={item.step} className="flex gap-3 rounded-2xl border border-[var(--t-line)] bg-[var(--t-card)] p-4">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--t-accent-soft)] text-[var(--t-accent)] font-bold text-xs">
                        {item.step}
                      </div>
                      <div>
                        <p className="font-semibold text-[13px] text-[var(--t-ink)]">{item.label}</p>
                        <p className="mt-0.5 text-[11.5px] text-[var(--t-muted)]">{item.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {}
              <section id="auth" className="scroll-mt-4">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">Authentication</h2>
                <p className="mb-3 text-sm text-[var(--t-muted)]">
                  Every request must include an <code className="rounded border border-[var(--t-line)] bg-[var(--t-raised)] px-1.5 py-0.5 font-mono text-[11.5px]">Authorization</code> header with a Bearer token.
                </p>
                <Pre>{`Authorization: Bearer YOUR_API_KEY`}</Pre>
              </section>

              {}
              <section id="chat" className="scroll-mt-4">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">Chat Completions</h2>
                <div className="space-y-3">
                  <EndpointCard
                    method="POST"
                    path="/v1/chat/completions"
                    title="Create chat completion"
                    description="Send a conversation and get a model-generated reply. Supports streaming via SSE."
                    params={[
                      { name: "model",       type: "string",  required: true,  desc: "Model ID, e.g. member/gpt-6-luna" },
                      { name: "messages",    type: "array",   required: true,  desc: "Array of {role, content} message objects. Roles: system, user, assistant." },
                      { name: "stream",      type: "boolean", required: false, desc: "Stream tokens using Server-Sent Events (default: false)" },
                      { name: "max_tokens",  type: "integer", required: false, desc: "Maximum number of tokens to generate" },
                      { name: "temperature", type: "number",  required: false, desc: "Sampling temperature 0–2. Higher = more random." },
                      { name: "top_p",       type: "number",  required: false, desc: "Nucleus sampling: consider tokens with top_p probability mass" },
                    ]}
                    body={`{
  "model": "member/gpt-6-luna",
  "messages": [
    { "role": "system", "content": "You are a helpful assistant." },
    { "role": "user",   "content": "What is the capital of France?" }
  ],
  "max_tokens": 256,
  "temperature": 0.7
}`}
                    response={`{
  "id": "chatcmpl-abc123",
  "object": "chat.completion",
  "model": "member/gpt-6-luna",
  "choices": [{
    "index": 0,
    "message": { "role": "assistant", "content": "The capital of France is Paris." },
    "finish_reason": "stop"
  }],
  "usage": { "prompt_tokens": 24, "completion_tokens": 9, "total_tokens": 33 }
}`}
                    testParams={[
                      { name: "model",       type: "string",  required: true,  placeholder: "member/gpt-6-luna",   default: "member/gpt-6-luna" },
                      { name: "messages",    type: "array",   required: true,  placeholder: '[{"role":"user","content":"Hello!"}]', default: '[{"role":"user","content":"Hello, what can you do?"}]' },
                      { name: "max_tokens",  type: "integer", required: false, placeholder: "256",   default: "256" },
                      { name: "temperature", type: "number",  required: false, placeholder: "0.7",   default: "0.7" },
                      { name: "stream",      type: "boolean", required: false, placeholder: "false", default: "false" },
                    ]}
                  />
                </div>
              </section>

              {}
              <section id="models" className="scroll-mt-4">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">Models</h2>
                <div className="space-y-3">
                  <EndpointCard
                    method="GET"
                    path="/v1/models"
                    title="List models"
                    description="Returns all models your API key is authorised to use."
                    response={`{
  "object": "list",
  "data": [
    { "id": "member/gpt-6-luna",          "object": "model", "owned_by": "member" },
    { "id": "member/deepseek-v4.1-flash", "object": "model", "owned_by": "member" },
    { "id": "local/techwiz",              "object": "model", "owned_by": "local" }
  ]
}`}
                    testParams={[]}
                  />
                  <EndpointCard
                    method="GET"
                    path="/v1/models/{model}"
                    title="Retrieve model"
                    description="Retrieve metadata for a single model. URL-encode the model ID if it contains a slash."
                    params={[
                      { name: "model", type: "path string", required: true, desc: "Full model ID, e.g. member/gpt-6-luna" },
                    ]}
                    response={`{ "id": "member/gpt-6-luna", "object": "model", "owned_by": "member" }`}
                    testParams={[
                      { name: "model", type: "string", required: true, placeholder: "member/gpt-6-luna", default: "member/gpt-6-luna" },
                    ]}
                  />
                </div>
              </section>

              {}
              <section id="pricing" className="scroll-mt-4">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">Pricing</h2>
                <p className="mb-3 text-sm text-[var(--t-muted)]">
                  Prices are in USD per 1M tokens. Use the optional <code className="rounded border border-[var(--t-line)] bg-[var(--t-raised)] px-1.5 py-0.5 font-mono text-[11.5px]">model</code> or
                  <code className="ml-1 rounded border border-[var(--t-line)] bg-[var(--t-raised)] px-1.5 py-0.5 font-mono text-[11.5px]">provider</code> query to narrow the list.
                </p>
                <div className="space-y-3">
                  <EndpointCard
                    method="GET"
                    path="/v1/pricing"
                    title="List model prices"
                    description="Returns the price list for every model configured on the gateway, expressed in USD per 1M tokens."
                    params={[
                      { name: "model",    type: "query string", required: false, desc: "Filter by full or partial model ID, e.g. member/gpt-6-luna" },
                      { name: "provider", type: "query string", required: false, desc: "Filter by provider prefix, e.g. member" },
                    ]}
                    response={`{
  "object": "list",
  "currency": "USD",
  "unit": "per_1m_tokens",
  "count": 2,
  "data": [
    {
      "id": "member/gpt-6-luna",
      "object": "model_pricing",
      "provider": "member",
      "model": "gpt-6-luna",
      "currency": "USD",
      "unit": "per_1m_tokens",
      "input": 1.2,
      "output": 4.8,
      "cached": 0.3
    },
    {
      "id": "member/deepseek-v4.1-flash",
      "object": "model_pricing",
      "provider": "member",
      "model": "deepseek-v4.1-flash",
      "currency": "USD",
      "unit": "per_1m_tokens",
      "input": 0.27,
      "output": 1.1,
      "cached": 0.07
    }
  ]
}`}
                    testParams={[]}
                  />
                  <Pre>{`curl ${base}/v1/pricing?provider=member \\
  -H "Authorization: Bearer ${maskedKey}"`}</Pre>
                </div>
              </section>

              <section id="streaming" className="scroll-mt-4">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">Streaming</h2>
                <p className="mb-3 text-sm text-[var(--t-muted)]">
                  Set <code className="rounded border border-[var(--t-line)] bg-[var(--t-raised)] px-1.5 py-0.5 font-mono text-[11.5px]">stream: true</code>. The gateway returns SSE frames — each with a delta content field. The stream ends with <code className="rounded border border-[var(--t-line)] bg-[var(--t-raised)] px-1.5 py-0.5 font-mono text-[11.5px]">data: [DONE]</code>.
                </p>
                <Pre>{`const res = await fetch("${base}/v1/chat/completions", {
  method: "POST",
  headers: {
    "Authorization": "Bearer YOUR_API_KEY",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "member/gpt-6-luna",
    messages: [{ role: "user", content: "Tell me a joke." }],
    stream: true,
  }),
});

const reader = res.body.getReader();
const decoder = new TextDecoder();
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  for (const line of decoder.decode(value).split("\\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const chunk = JSON.parse(line.slice(6));
    process.stdout.write(chunk.choices[0]?.delta?.content ?? "");
  }
}`}</Pre>
              </section>

              {}
              <section id="sdks" className="scroll-mt-4">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">SDK Examples</h2>
                <div className="space-y-4">
                  <div>
                    <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--t-dim)]">
                      <span className="material-symbols-outlined text-[13px]">terminal</span>Node.js / TypeScript
                    </p>
                    <Pre>{`import OpenAI from "openai"; // npm i openai

const client = new OpenAI({
  apiKey: "YOUR_API_KEY",
  baseURL: "${base}/v1",
});

const res = await client.chat.completions.create({
  model: "member/gpt-6-luna",
  messages: [{ role: "user", content: "Hello!" }],
});
console.log(res.choices[0].message.content);`}</Pre>
                  </div>
                  <div>
                    <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--t-dim)]">
                      <span className="material-symbols-outlined text-[13px]">terminal</span>Python
                    </p>
                    <Pre>{`from openai import OpenAI  # pip install openai

client = OpenAI(
    api_key="YOUR_API_KEY",
    base_url="${base}/v1",
)
res = client.chat.completions.create(
    model="member/gpt-6-luna",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(res.choices[0].message.content)`}</Pre>
                  </div>
                  <div>
                    <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--t-dim)]">
                      <span className="material-symbols-outlined text-[13px]">terminal</span>cURL
                    </p>
                    <Pre>{`curl ${base}/v1/chat/completions \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "member/gpt-6-luna",
    "messages": [{"role":"user","content":"Hello!"}]
  }'`}</Pre>
                  </div>
                </div>
              </section>

              {}
              <section id="errors" className="scroll-mt-4 pb-6">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-[var(--t-dim)]">Error Codes</h2>
                <div className="overflow-hidden rounded-2xl border border-[var(--t-line)]">
                  <table className="w-full text-xs">
                    <thead className="bg-[var(--t-raised)]">
                      <tr>
                        <th className="px-4 py-2.5 text-left font-semibold text-[var(--t-muted)]">HTTP</th>
                        <th className="px-4 py-2.5 text-left font-semibold text-[var(--t-muted)]">Code</th>
                        <th className="px-4 py-2.5 text-left font-semibold text-[var(--t-muted)]">Meaning</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--t-line-soft)]">
                      {[
                        ["400", "bad_request",          "Malformed request body or missing required field"],
                        ["401", "unauthorized",          "Missing, invalid, or expired API key"],
                        ["403", "forbidden",             "Key does not have access to this provider or model"],
                        ["404", "model_not_found",       "Model or provider not found in the catalogue"],
                        ["429", "rate_limit_exceeded",   "Per-minute, hourly, or daily limit reached"],
                        ["500", "server_error",          "Internal gateway error — try again"],
                        ["502", "bad_gateway",           "Upstream provider returned an error"],
                        ["503", "service_unavailable",   "All upstream accounts are locked or unavailable"],
                      ].map(([status, code, msg]) => (
                        <tr key={code}>
                          <td className="px-4 py-2.5 font-mono font-semibold text-[var(--t-ink)]">{status}</td>
                          <td className="px-4 py-2.5 font-mono text-[var(--t-accent)]">{code}</td>
                          <td className="px-4 py-2.5 text-[var(--t-muted)]">{msg}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3">
                  <Pre>{`{
  "error": {
    "message": "Invalid API key.",
    "type": "invalid_request_error",
    "code": "unauthorized"
  }
}`}</Pre>
                </div>
              </section>

            </div>
          </div>
        </div>
      </div>
    </KeyDashboardLayout>
  );
}
