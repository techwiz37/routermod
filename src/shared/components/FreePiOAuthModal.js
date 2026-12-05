"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Modal, Button, Input } from "./";

const AUTH_ENDPOINT = "/api/oauth/freepi/github-device";

const LOGIN_METHODS = [
  {
    id: "github",
    label: "GitHub",
    icon: "code",
    note: "Direkomendasikan · buka github.com/login/device",
    steps: [
      "Buka github.com/login/device (tab sudah dibuka)",
      "Tempel kode di bawah di halaman GitHub",
      "Setujui akses untuk FreePi",
      "Kembali ke sini — terdeteksi otomatis",
    ],
    hint: "Menambah akun GitHub lain? Sign out dulu di github.com (atau pakai private window), kalau tidak GitHub langsung memakai akun yang sedang aktif.",
  },
  {
    id: "google",
    label: "Akun Google",
    icon: "account_circle",
    note: "Buka halaman FreePi, pilih “Use Google or email”",
    steps: [
      "Di tab FreePi, pilih “Use Google or email”",
      "Masuk dengan akun Google kamu",
      "Cocokkan kode konfirmasi dengan yang tampil di sini",
      "Setujui akses — tab ini terdeteksi otomatis",
    ],
  },
];

export default function FreePiOAuthModal({ isOpen, onSuccess, onClose, defaultMethod = "github" }) {
  const [step, setStep] = useState("choose"); // choose, polling, success, error
  const [method, setMethod] = useState(defaultMethod);
  const [flow, setFlow] = useState(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [accountLabel, setAccountLabel] = useState(null);
  const [loading, setLoading] = useState(false);
  const flowRef = useRef(null);
  const handleCloseRef = useRef(null);

  const post = useCallback(async (body) => {
    const res = await fetch(AUTH_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }, []);

  const startConnect = useCallback(async (chosenMethod) => {
    const { res, data } = await post({ action: "start-connect-flow", provider: chosenMethod });
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return { ...data, kind: "connect", method: chosenMethod };
  }, [post]);

  const startDevice = useCallback(async () => {
    const { res, data } = await post({ action: "start-device-flow" });
    if (!res.ok) {
      const error = new Error(data.error || `HTTP ${res.status}`);
      if (data.canFallback) error.canFallback = true;
      throw error;
    }
    return { ...data, kind: "device", method: "github" };
  }, [post]);

  // GitHub signs in on github.com/login/device (exactly like `free-pi` CLI),
  // Google through the FreePi connect page, which is the only place that
  // offers "Use Google or email".
  const requestFlow = useCallback(async (chosenMethod) => {
    if (chosenMethod === "google") return startConnect("google");
    try {
      return await startDevice();
    } catch (error) {
      if (!error.canFallback) throw error;
      return startConnect("github");
    }
  }, [startConnect, startDevice]);

  const startLogin = useCallback(async (chosenMethod) => {
    setLoading(true);
    setError("");
    let loginTab = null;
    try {
      loginTab = window.open("about:blank", "_blank");
      if (loginTab) loginTab.document.title = "FreePi login";
    } catch {}

    try {
      const nextFlow = await requestFlow(chosenMethod);
      const targetUrl = nextFlow.kind === "device" ? nextFlow.verificationUrl : nextFlow.connectUrl;
      if (!targetUrl) throw new Error("FreePi tidak mengembalikan link login");

      if (!loginTab || loginTab.closed) {
        loginTab = window.open(targetUrl, "_blank");
      } else {
        loginTab.location.replace(targetUrl);
        loginTab.focus();
      }
      if (!loginTab) throw new Error("Browser memblokir tab login. Izinkan pop-up lalu coba lagi.");

      flowRef.current = nextFlow;
      setFlow(nextFlow);
      setStep("polling");
    } catch (e) {
      try { if (loginTab && !loginTab.closed) loginTab.close(); } catch {}
      setError(e.message || "Tidak dapat memulai login FreePi");
      setStep("error");
    } finally {
      setLoading(false);
    }
  }, [requestFlow]);

  useEffect(() => {
    if (step !== "polling" || !flow?.flowId) return undefined;

    let cancelled = false;
    let timer;
    const action = flow.kind === "device" ? "poll-device-flow" : "poll-connect-flow";

    const poll = async () => {
      try {
        const res = await fetch(AUTH_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, flowId: flow.flowId, deviceCode: flow.flowId }),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.success) {
          setAccountLabel(data.accountLabel || null);
          setStep("success");
          if (onSuccess) onSuccess();
          setTimeout(() => handleCloseRef.current?.(), 1500);
          return;
        }
        timer = setTimeout(poll, Math.max(3, Number(data.interval) || flow.interval || 5) * 1000);
      } catch (e) {
        if (cancelled) return;
        setError(e.message || "Polling failed");
        setStep("error");
      }
    };

    poll();

    return () => { cancelled = true; clearTimeout(timer); };
  }, [step, flow, onSuccess, onClose]);

  const copyCode = async () => {
    const code = flow?.confirmCode || flow?.userCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      console.error("Copy failed:", e);
    }
  };

  const openAgain = () => {
    const url = flow?.kind === "device" ? flow?.verificationUrl : flow?.connectUrl;
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleClose = () => {
    flowRef.current = null;
    setFlow(null);
    setStep("choose");
    setError("");
    setCopied(false);
    setAccountLabel(null);
    onClose();
  };
  useEffect(() => {
    handleCloseRef.current = handleClose;
  });

  if (!isOpen) return null;

  const code = flow?.confirmCode || flow?.userCode || null;
  const methodLabel = LOGIN_METHODS.find((m) => m.id === flow?.method)?.label || "FreePi";

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Login FreePi" size="md">
      <div className="space-y-4">
        {step === "choose" && (
          <>
            <p className="text-sm text-[var(--t-muted)]">
              Pilih metode akun FreePi. RouterMod membuka halaman verifikasi FreePi di tab baru lalu menyimpan token bridge di mesin ini.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {LOGIN_METHODS.map((option) => {
                const selected = option.id === method;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setMethod(option.id)}
                    className={`flex items-center gap-3 rounded-lg border p-3 text-left transition ${
                      selected
                        ? "border-[var(--t-ink)] bg-[var(--t-raised)]"
                        : "border-[var(--t-line)] hover:border-[var(--t-hover-line)]"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[20px] text-[var(--t-ink)]">{option.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[var(--t-ink)]">{option.label}</span>
                      <span className="block text-[11px] text-[var(--t-dim)]">{option.note}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {method === "github" && (
              <p className="text-[11px] leading-relaxed text-[var(--t-dim)]">
                {LOGIN_METHODS.find((m) => m.id === "github")?.hint}
              </p>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={handleClose} className="flex-1">Cancel</Button>
              <Button onClick={() => startLogin(method)} disabled={loading} icon="open_in_new" className="flex-1">
                {loading ? "Menyiapkan…" : "Lanjutkan"}
              </Button>
            </div>
          </>
        )}

        {step === "polling" && (
          <>
            <div className="rounded-lg border border-[var(--t-line)] bg-[var(--t-raised)] p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-[var(--t-ink)]">
                <span className="material-symbols-outlined text-[18px]">key</span>
                <span>{flow?.kind === "device" ? "Kode device GitHub" : "Kode konfirmasi"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Input value={code || "…"} readOnly className="flex-1 font-mono text-center text-lg tracking-wider" />
                <Button size="sm" variant="secondary" icon={copied ? "check" : "content_copy"} onClick={copyCode} disabled={!code}>
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>

            <div className="flex items-start gap-3 text-sm text-[var(--t-muted)]">
              <span className="material-symbols-outlined mt-0.5 text-[18px]">info</span>
              <div>
                <p className="mb-2">
                  {flow?.method === "github" ? "Langkah di github.com/login/device:" : "Langkah di halaman FreePi:"}
                </p>
                <ol className="ml-4 list-decimal space-y-1">
                  {(LOGIN_METHODS.find((m) => m.id === flow?.method) || LOGIN_METHODS[0]).steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>

            <Button onClick={openAgain} icon="open_in_new" className="w-full">Buka halaman FreePi</Button>

            <div className="flex items-center justify-center gap-2 text-sm text-[var(--t-muted)]">
              <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>
              <span>Menunggu persetujuan…</span>
            </div>
          </>
        )}

        {step === "success" && (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--t-ok-soft)]">
              <span className="material-symbols-outlined text-[28px] text-[var(--t-ok)]">check_circle</span>
            </div>
            <div>
              <p className="font-medium text-[var(--t-ink)]">Connected!</p>
              <p className="mt-1 text-sm text-[var(--t-muted)]">
                {accountLabel ? `${accountLabel} terhubung` : `Akun FreePi (${methodLabel}) berhasil dihubungkan`}
              </p>
              <p className="mt-1 text-[11px] text-[var(--t-dim)]">Akun ditambahkan ke pool FreePi — request dibagi otomatis antar akun.</p>
            </div>
          </div>
        )}

        {step === "error" && error && (
          <div className="space-y-3">
            <div className="rounded-lg border border-[var(--t-danger-line)] bg-[var(--t-danger-soft)] p-3 text-sm text-[var(--t-danger)]">
              <div className="flex items-start gap-2">
                <span className="material-symbols-outlined mt-0.5 text-[18px]">error</span>
                <span>{error}</span>
              </div>
            </div>
            {method === "github" && (
              <p className="text-[11px] leading-relaxed text-[var(--t-dim)]">
                {LOGIN_METHODS.find((m) => m.id === "github")?.hint}
              </p>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={handleClose} className="flex-1">Cancel</Button>
              <Button onClick={() => startLogin(method)} className="flex-1">Try Again</Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

FreePiOAuthModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onSuccess: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
  defaultMethod: PropTypes.oneOf(["github", "google"]),
};
