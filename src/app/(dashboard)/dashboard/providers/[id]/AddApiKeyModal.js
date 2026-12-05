"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Badge, Input } from "@/shared/components";
import AntaresModal from "@/shared/components/AntaresModal";
import AntaresSelect from "@/shared/components/AntaresSelect";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { planBulkAdd } from "@/shared/utils/bulkAdd";
import { useNotificationStore } from "@/store/notificationStore";
import { translate } from "@/i18n/runtime";

const BULK_PLACEHOLDER = `name1|sk-key1\nname2|sk-key2\nsk-key-only-auto-named`;

export default function AddApiKeyModal({ isOpen, provider, providerName, isCompatible, isAnthropic, baseUrls, authType, authHint, website, proxyPools, error, existingNames, onSave, onBulkDone, onClose }) {
  const NONE_PROXY_POOL_VALUE = "__none__";
  const isOllamaLocal = provider === "ollama-local";
  const isCookie = authType === "cookie";
  const isXaiApiKey = provider === "xai" && !isCookie;
  const credentialLabel = isCookie ? "Cookie Value" : provider === "qoder" || provider === "qoder-cn" ? "Personal Access Token (PAT)" : "API Key";
  const credentialPlaceholder = isCookie
    ? (provider === "grok-web" ? "sso=xxxxx... or just the raw value" : "eyJhbGciOi...")
    : (isXaiApiKey ? "xai-..." : provider === "qoder" || provider === "qoder-cn" ? "pt-..." : "");

  const isAzure = provider === "azure";
  const isCloudflareAi = provider === "cloudflare-ai";
  const usesAwsCredentialForm =
    AI_PROVIDERS?.[provider]?.credentialForm === "aws";
  const apiKeyOptionalWith = AI_PROVIDERS?.[provider]?.apiKeyOptionalWith || null;
  const providerRegions = AI_PROVIDERS?.[provider]?.regions || null;
  const defaultRegion = AI_PROVIDERS?.[provider]?.defaultRegion || providerRegions?.[0]?.id || "";

  const compatibleBaseUrls = Array.isArray(baseUrls) ? baseUrls.filter((url) => typeof url === "string" && url.trim()) : [];
  const showEndpointSelect = isCompatible && compatibleBaseUrls.length > 1;

  const [formData, setFormData] = useState({
    name: "",
    apiKey: "",
    priority: 1,
    proxyPoolId: NONE_PROXY_POOL_VALUE,
    ollamaHostUrl: "",
    baseUrl: "",
  });
  const [azureData, setAzureData] = useState({
    azureEndpoint: "",
    apiVersion: "2024-10-01-preview",
    deployment: "",
    organization: "",
  });
  const [cloudflareData, setCloudflareData] = useState({ accountId: "" });
  const [bedrockData, setBedrockData] = useState({
    profile: "",
    region: "",
    accessKeyId: "",
    sessionToken: "",
  });
  const [region, setRegion] = useState(defaultRegion);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [cliDetecting, setCliDetecting] = useState(false);
  const [cliDetectError, setCliDetectError] = useState(null);

  const handleCommandCodeAutoImport = async () => {
    setCliDetecting(true);
    setCliDetectError(null);
    try {
      const res = await fetch("/api/oauth/commandcode/auto-import");
      const data = await res.json();
      if (data.found && data.apiKey) {
        setFormData((prev) => ({
          ...prev,
          name: prev.name || data.userName || data.keyName || "CommandCode CLI",
          apiKey: data.apiKey,
        }));
      } else {
        setCliDetectError(data.error || "Could not find Command Code credentials");
      }
    } catch {
      setCliDetectError("Failed to auto-import from Command Code CLI");
    } finally {
      setCliDetecting(false);
    }
  };
  const bulkPlaceholder = isCloudflareAi
    ? `name1|sk-key1|acc123456\nname2|sk-key2|def789012\nsk-key-only-auto-named`
    : provider === "qoder" || provider === "qoder-cn"
      ? `name1|pt-xxxxx\nname2|pt-yyyyy\npt-only-auto-named`
      : BULK_PLACEHOLDER;

  const [mode, setMode] = useState("single");
  const [bulkText, setBulkText] = useState("");
  const [bulkProgress, setBulkProgress] = useState(null);
  const addNotification = useNotificationStore((s) => s.addNotification);

  const selectedBaseUrl = compatibleBaseUrls.includes(formData.baseUrl)
    ? formData.baseUrl
    : (compatibleBaseUrls[0] || "");

  const buildProviderSpecificData = () => {
    if (isOllamaLocal && formData.ollamaHostUrl.trim()) {
      return { baseUrl: formData.ollamaHostUrl.trim() };
    }
    if (isCompatible) {
      return selectedBaseUrl ? { baseUrl: selectedBaseUrl } : undefined;
    }
    if (isAzure) {
      return {
        azureEndpoint: azureData.azureEndpoint,
        apiVersion: azureData.apiVersion,
        deployment: azureData.deployment,
        organization: azureData.organization,
      };
    }
    if (isCloudflareAi) {
      return { accountId: cloudflareData.accountId };
    }
    if (usesAwsCredentialForm) {
      const data = {};
      if (bedrockData.profile.trim()) data.profile = bedrockData.profile.trim();
      if (bedrockData.region.trim()) data.region = bedrockData.region.trim();
      if (bedrockData.accessKeyId.trim()) data.accessKeyId = bedrockData.accessKeyId.trim();
      if (bedrockData.sessionToken.trim()) data.sessionToken = bedrockData.sessionToken.trim();
      return Object.keys(data).length ? data : undefined;
    }
    if (providerRegions && region) {
      return { region };
    }
    return undefined;
  };

  const apiKeySatisfied = () => {
    const psd = buildProviderSpecificData();
    if (apiKeyOptionalWith && psd?.[apiKeyOptionalWith]) return true;
    if (usesAwsCredentialForm) return !!formData.apiKey && !!psd?.accessKeyId;
    return !!formData.apiKey;
  };

  const handleValidate = async () => {
    setValidating(true);
    try {
      const res = await fetch("/api/providers/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey: formData.apiKey, providerSpecificData: buildProviderSpecificData() }),
      });
      const data = await res.json();
      setValidationResult(data.valid ? "success" : "failed");
    } catch {
      setValidationResult("failed");
    } finally {
      setValidating(false);
    }
  };

  const handleSubmit = async () => {
    if (!provider) return;
    if (!isOllamaLocal && !apiKeySatisfied()) return;
    if (!isOllamaLocal) {
      if (!formData.name) return;
    }

    setSaving(true);
    try {
      let isValid = false;
      try {
        setValidating(true);
        setValidationResult(null);
        const res = await fetch("/api/providers/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider, apiKey: formData.apiKey, providerSpecificData: buildProviderSpecificData() }),
        });
        const data = await res.json();
        isValid = !!data.valid;
        setValidationResult(isValid ? "success" : "failed");
      } catch {
        setValidationResult("failed");
      } finally {
        setValidating(false);
      }

      await onSave({
        name: formData.name || (isOllamaLocal ? "Ollama Local" : ""),
        apiKey: formData.apiKey,
        priority: formData.priority,
        proxyPoolId: formData.proxyPoolId === NONE_PROXY_POOL_VALUE ? null : formData.proxyPoolId,
        testStatus: isValid ? "active" : "unknown",
        providerSpecificData: buildProviderSpecificData()
      });
    } finally {
      setSaving(false);
    }
  };

  const handleBulkSubmit = async () => {
    const lines = bulkText.split("\n");
    if (!lines.length) return;
    const plan = planBulkAdd(lines, existingNames, { isCloudflareAi });
    if (!plan.length) return;

    setSaving(true);
    setBulkProgress({ done: 0, total: plan.length, success: 0, failed: 0 });

    let success = 0;
    let failed = 0;

    const CONCURRENCY = 5;
    let idx = 0;
    const runNext = async () => {
      while (idx < plan.length) {
        const entry = plan[idx++];
        try {
          const vres = await fetch("/api/providers/validate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider, apiKey: entry.apiKey }),
          });
          const vdata = await vres.json().catch(() => ({}));
          const isValid = !!vdata.valid;

          const res = await fetch("/api/providers", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              provider,
              apiKey: entry.apiKey,
              name: entry.name,
              priority: 1,
              testStatus: isValid ? "active" : "unknown",
              ...(() => {
              const specific = { ...(entry.providerSpecificData || {}) };
              if (isCompatible && selectedBaseUrl) specific.baseUrl = selectedBaseUrl;
              return Object.keys(specific).length ? { providerSpecificData: specific } : {};
            })(),
            }),
          });
          if (res.ok) success++; else failed++;
        } catch {
          failed++;
        }
        setBulkProgress((p) => ({ ...p, done: p.done + 1, success, failed }));
      }
    };

    await Promise.all(Array.from({ length: CONCURRENCY }, runNext));

    setSaving(false);
    setBulkProgress(null);

    addNotification({
      type: failed === 0 ? "success" : success > 0 ? "info" : "error",
      title: "Bulk Add Selesai",
      message: `${success} added successfully${failed > 0 ? `, ${failed} failed` : ""}`,
      duration: 5000,
    });
    if (success > 0 && onBulkDone) onBulkDone();
    if (success > 0) onClose();
  };

  if (!provider) return null;

  return (
    <AntaresModal
      isOpen={isOpen}
      title={`Add ${providerName || provider} ${credentialLabel}`}
      subtitle={translate("Add a credential for this provider")}
      size="lg"
      hideScrollbar
      onClose={onClose}
      footer={
        mode === "bulk" ? (
          <div className="flex w-full gap-2">
            <Button skin="antares" onClick={handleBulkSubmit} fullWidth disabled={saving || !bulkText.trim()}>
              {saving ? `Processing ${bulkProgress?.done ?? 0}/${bulkProgress?.total ?? "..."}...` : "Add All Keys"}
            </Button>
            <Button skin="antares" variant="ghost" onClick={onClose} fullWidth>Cancel</Button>
          </div>
        ) : (
          <div className="flex w-full gap-2">
            <Button
              skin="antares"
              onClick={handleSubmit}
              fullWidth
              disabled={saving || (!isOllamaLocal && (!formData.name || !apiKeySatisfied())) || (isAzure && (!azureData.azureEndpoint || !azureData.deployment || !azureData.organization)) || (isCloudflareAi && !cloudflareData.accountId)}
            >
              {saving ? "Saving..." : "Save"}
            </Button>
            <Button skin="antares" variant="ghost" onClick={onClose} fullWidth>Cancel</Button>
          </div>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {}
        {!usesAwsCredentialForm && (
          <div className="flex gap-2">
            <Button size="sm" variant={mode === "single" ? "primary" : "ghost"} onClick={() => { setMode("single"); setBulkProgress(null); }}>Single</Button>
            <Button size="sm" variant={mode === "bulk" ? "primary" : "ghost"} onClick={() => { setMode("bulk"); setBulkProgress(null); }}>Bulk Add</Button>
          </div>
        )}

        {}
        {showEndpointSelect && (
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-[var(--t-ink)]">{translate("Endpoint")}</label>
            <AntaresSelect
              value={selectedBaseUrl}
              onChange={(e) => setFormData({ ...formData, baseUrl: e.target.value })}
              ariaLabel={translate("Endpoint")}
              portal
              maxVisible={10}
              buttonClassName="h-[42px] font-mono"
              options={compatibleBaseUrls.map((url) => ({ value: url, label: url }))}
            />
            <p className="text-xs text-text-muted">
              {translate("This connection will route through the selected base URL.")}
            </p>
          </div>
        )}

        {isCompatible && !showEndpointSelect && compatibleBaseUrls.length === 1 && (
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-[var(--t-ink)]">{translate("Endpoint")}</label>
            <div className="rounded-lg border border-[var(--t-line)] bg-[var(--t-raised)] px-3 py-2 font-mono text-xs text-text-muted">
              {compatibleBaseUrls[0]}
            </div>
          </div>
        )}

        {mode === "bulk" && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-text-muted">
              {isCloudflareAi
                ? <>One key per line. Format: <code>name|apiKey|accountId</code> or just <code>apiKey</code> (auto-named by index).</>
                : provider === "qoder" || provider === "qoder-cn"
                  ? <>One PAT per line. Format: <code>name|pt-...</code> or just <code>pt-...</code> (auto-named by index).</>
                  : <>One key per line. Format: <code>name|apiKey</code> or just <code>apiKey</code> (auto-named by index).</>
              }
            </p>
            {isCompatible && selectedBaseUrl && (
              <p className="text-xs text-text-muted">
                {translate("Bulk added keys will use endpoint")} <code className="font-mono text-[var(--t-ink)]">{selectedBaseUrl}</code>
              </p>
            )}
            <textarea
              className="w-full rounded border border-accent/30 bg-sidebar p-2 text-sm font-mono resize-y min-h-[140px] focus:outline-none focus:ring-1 focus:ring-primary"
              placeholder={bulkPlaceholder}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
            />
            {bulkProgress && (
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-[11px] font-mono font-bold text-[var(--color-text-muted)]">
                  <span>{bulkProgress.done}/{bulkProgress.total} processed</span>
                  <span className="flex gap-3">
                    <span className="text-[var(--color-success)]">✓ {bulkProgress.success}</span>
                    {bulkProgress.failed > 0 && <span className="text-[#ef4444]">✗ {bulkProgress.failed}</span>}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--color-surface-2)] border border-[var(--color-border)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--color-primary)] transition-all duration-200"
                    style={{ width: `${Math.round((bulkProgress.done / bulkProgress.total) * 100)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {mode === "single" && (<>
        <Input
          label="Name"
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          placeholder={isOllamaLocal ? "Ollama Local" : "Production Key"}
        />
        {isOllamaLocal && (
          <div className="flex items-end gap-2">
            <Input
              label="Ollama Host URL"
              value={formData.ollamaHostUrl}
              onChange={(e) => setFormData({ ...formData, ollamaHostUrl: e.target.value })}
              placeholder="http://localhost:11434"
              className="min-w-0 flex-1"
              inputClassName="!h-[42px] !py-0"
            />
            <Button
              onClick={handleValidate}
              disabled={validating || saving}
              variant="secondary"
              className="!h-[42px] shrink-0"
            >
              {validating ? "Checking..." : "Check"}
            </Button>
          </div>
        )}
        {provider === "commandcode" && (
          <div className="flex items-center justify-between p-3 rounded bg-accent/10 border border-accent/20">
            <div>
              <div className="text-xs font-medium text-text">Command Code CLI detected?</div>
              <div className="text-xs text-text-muted">Import API key directly from ~/.commandcode/auth.json</div>
              {cliDetectError && <div className="text-xs text-red-400 mt-1">{cliDetectError}</div>}
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={handleCommandCodeAutoImport}
              disabled={cliDetecting || saving}
            >
              {cliDetecting ? "Importing..." : "Import from CLI"}
            </Button>
          </div>
        )}
        {!isOllamaLocal && (
          <div className="flex items-end gap-2">
            <Input
              label={credentialLabel}
              type={isCookie ? "text" : "password"}
              value={formData.apiKey}
              onChange={(e) => setFormData({ ...formData, apiKey: e.target.value })}
              placeholder={credentialPlaceholder}
              className="min-w-0 flex-1"
              inputClassName="!h-[42px] !py-0"
            />
            <Button
              onClick={handleValidate}
              disabled={!apiKeySatisfied() || validating || saving}
              variant="secondary"
              className="!h-[42px] shrink-0"
            >
              {validating ? "Checking..." : "Check"}
            </Button>
          </div>
        )}
        {isXaiApiKey && (
          <p className="text-xs text-text-muted">
            Use a direct xAI API key from console.x.ai. This is separate from Grok Build OAuth.
          </p>
        )}
        {isCookie && authHint && (
          <p className="text-xs text-text-muted">
            {authHint}
            {website && (
              <>
                {" "}
                <a href={website} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                  Open {website.replace(/^https?:\/\//, "")}
                </a>
              </>
            )}
          </p>
        )}
        {providerRegions && (
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-[var(--t-ink)]">{translate("Region")}</label>
            <AntaresSelect
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              ariaLabel={translate("Region")}
              buttonClassName="h-[42px] font-mono"
              options={providerRegions.map((r) => ({ value: r.id, label: r.label }))}
            />
          </div>
        )}
        {isOllamaLocal && (
          <p className="text-xs text-text-muted">
            Leave blank to use <code>http://localhost:11434</code>. For remote Ollama, enter the full host URL (e.g. <code>http://192.168.1.10:11434</code>).
          </p>
        )}
        {validationResult && (
          <Badge variant={validationResult === "success" ? "success" : "error"}>
            {validationResult === "success" ? "Valid" : "Invalid"}
          </Badge>
        )}
        {error && (
          <p className="text-xs text-red-500 break-words">{error}</p>
        )}
        {isCloudflareAi && (
          <div className="bg-sidebar/50 p-4 rounded-lg border border-accent/20">
            <h3 className="font-semibold mb-3 text-sm">Cloudflare Workers AI</h3>
            <Input
              label="Account ID"
              value={cloudflareData.accountId}
              onChange={(e) => setCloudflareData({ ...cloudflareData, accountId: e.target.value })}
              placeholder="abc123def456..."
            />
            <p className="text-xs text-text-muted mt-2">
              Find your Account ID in the right sidebar of <a href="https://dash.cloudflare.com" target="_blank" rel="noopener noreferrer" className="text-primary underline">dash.cloudflare.com</a>
            </p>
          </div>
        )}
        {usesAwsCredentialForm && (
          <div className="bg-sidebar/50 p-4 rounded-lg border border-accent/20">
            <h3 className="font-semibold mb-3 text-sm">AWS Bedrock Credentials</h3>
            <div className="flex flex-col gap-3">
              <Input
                label="AWS Profile (SSO — recommended)"
                value={bedrockData.profile}
                onChange={(e) => setBedrockData({ ...bedrockData, profile: e.target.value })}
                placeholder="my-sso-profile"
              />
              <Input
                label="Region"
                value={bedrockData.region}
                onChange={(e) => setBedrockData({ ...bedrockData, region: e.target.value })}
                placeholder="us-east-1"
              />
            </div>
            <p className="text-xs text-text-muted mt-2">
              Set a profile from <code>~/.aws/config</code> and leave the API key empty, then run
              {" "}<code>aws sso login --profile {bedrockData.profile || "my-sso-profile"}</code>.
              Credentials refresh automatically.
            </p>
            <div className="flex flex-col gap-3 mt-4">
              <Input
                label="Access Key ID (only for static keys)"
                value={bedrockData.accessKeyId}
                onChange={(e) => setBedrockData({ ...bedrockData, accessKeyId: e.target.value })}
                placeholder="AKIA..."
              />
              <Input
                label="Session Token (only for temporary ASIA… keys)"
                type="password"
                value={bedrockData.sessionToken}
                onChange={(e) => setBedrockData({ ...bedrockData, sessionToken: e.target.value })}
                placeholder="FwoGZXIvYXdz..."
              />
            </div>
            <p className="text-xs text-text-muted mt-2">
              For static keys instead: put the AWS <strong>secret</strong> access key in the API Key
              field above and the access key id here. A profile, if set, takes precedence.
            </p>
          </div>
        )}
        {isAzure && (
          <div className="bg-sidebar/50 p-4 rounded-lg border border-accent/20">
            <h3 className="font-semibold mb-3 text-sm">Azure OpenAI Configuration</h3>
            <div className="flex flex-col gap-3">
              <Input
                label="Azure Endpoint"
                value={azureData.azureEndpoint}
                onChange={(e) => setAzureData({ ...azureData, azureEndpoint: e.target.value })}
                placeholder="https://your-resource.openai.azure.com"
              />
              <Input
                label="Deployment Name"
                value={azureData.deployment}
                onChange={(e) => setAzureData({ ...azureData, deployment: e.target.value })}
                placeholder="gpt-4"
              />
              <Input
                label="API Version"
                value={azureData.apiVersion}
                onChange={(e) => setAzureData({ ...azureData, apiVersion: e.target.value })}
                placeholder="2024-10-01-preview"
              />
              <Input
                label="Organization"
                value={azureData.organization}
                onChange={(e) => setAzureData({ ...azureData, organization: e.target.value })}
                placeholder="Organization ID"
              />
            </div>
          </div>
        )}

        <Input
          label="Priority"
          type="number"
          value={formData.priority}
          onChange={(e) => setFormData({ ...formData, priority: Number.parseInt(e.target.value) || 1 })}
        />

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-[var(--t-ink)]">{translate("Proxy Pool")}</label>
          <AntaresSelect
            value={formData.proxyPoolId}
            onChange={(e) => setFormData({ ...formData, proxyPoolId: e.target.value })}
            ariaLabel={translate("Proxy Pool")}
            portal
            placement="top"
            maxVisible={5}
            buttonClassName="h-[42px] font-mono"
            options={[
              { value: NONE_PROXY_POOL_VALUE, label: translate("None") },
              ...(proxyPools || []).map((pool) => ({ value: pool.id, label: pool.name })),
            ]}
            placeholder={translate("None")}
          />
        </div>

        {(proxyPools || []).length === 0 && (
          <p className="text-xs text-text-muted">
            No active proxy pools available. Create one in Proxy Pools page first.
          </p>
        )}

        <p className="text-xs text-text-muted">
          Legacy manual proxy fields are still accepted by API for backward compatibility.
        </p>

        </>)}
      </div>
    </AntaresModal>
  );
}

AddApiKeyModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  provider: PropTypes.string,
  providerName: PropTypes.string,
  isCompatible: PropTypes.bool,
  isAnthropic: PropTypes.bool,
  baseUrls: PropTypes.arrayOf(PropTypes.string),
  authType: PropTypes.string,
  authHint: PropTypes.string,
  website: PropTypes.string,
  proxyPools: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    name: PropTypes.string,
  })),
  error: PropTypes.string,
  existingNames: PropTypes.arrayOf(PropTypes.string),
  onSave: PropTypes.func.isRequired,
  onBulkDone: PropTypes.func,
  onClose: PropTypes.func.isRequired,
};
