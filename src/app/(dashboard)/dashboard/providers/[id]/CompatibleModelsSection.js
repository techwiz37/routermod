"use client";

import { useState, useRef, useEffect } from "react";
import PropTypes from "prop-types";
import AntaresPanel from "@/shared/components/AntaresPanel";
import { Button, VisionSelector, visionFromCaps } from "@/shared/components";
import { getProviderCustomModelRows } from "@/shared/utils/providerCustomModels";
import { useNotificationStore } from "@/store/notificationStore";
import { translate } from "@/i18n/runtime";
import ModelListPagination from "./ModelListPagination";
import ModelSearchInput from "@/shared/components/ModelSearchInput";
import { publicModelId } from "@/shared/utils/publicModelId.js";
import ModelTestButton from "@/shared/components/ModelTestButton";
import { testModel } from "@/shared/utils/testModel";
import { importedModelCaps } from "@/shared/utils/modelCapabilities";
import { splitModelsByPrice } from "@/shared/utils/modelPricing";
import ModelCapabilities from "@/shared/components/ModelCapabilities";
import TestAllModelsButton from "@/shared/components/TestAllModelsButton";

const MODELS_PER_PAGE = 5;

function CompatibleModelRow({ modelId, modelName, fullModel, canonicalModel, copied, onCopy, onDeleteAlias, onRemoveTestedModel, onEdit, onTest, testStatus, isTesting, isFree, isPaid, prefix, aliasKey, isDisabled, onDisable, onEnable, caps, canEditCaps, baseUrl = "", fallbackBaseUrl = "" }) {
  const endpointUrl = baseUrl || fallbackBaseUrl;
  const [showEndpoint, setShowEndpoint] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftId,   setDraftId]   = useState(modelId);
  const [draftName, setDraftName] = useState(fullModel);
  const [draftVision, setDraftVision] = useState("auto");
  const [initialVision, setInitialVision] = useState("auto");
  const firstRef = useRef(null);

  const borderColor = testStatus === "ok" ? "border-green-500/40"
    : testStatus === "error" ? "border-red-500/40"
    : "border-border";
  const iconColor = testStatus === "ok" ? "#22c55e"
    : testStatus === "error" ? "#ef4444"
    : undefined;

  function startEdit() {
    setDraftId(modelId);
    setDraftName(fullModel);
    const initial = visionFromCaps(caps);
    setInitialVision(initial);
    setDraftVision(initial);
    setEditing(true);
  }
  useEffect(() => { if (editing) firstRef.current?.focus(); }, [editing]);

  function commitEdit(e) {
    e?.preventDefault();
    if (!onEdit) { setEditing(false); return; }
    const payload = { modelId: draftId.trim(), name: draftName.trim(), aliasKey: aliasKey };
    if (canEditCaps && draftVision !== initialVision) {
      payload.caps = { vision: draftVision === "yes" ? true : draftVision === "no" ? false : null };
    }
    onEdit(payload);
    setEditing(false);
  }

  return (
    <div className={`group flex flex-col gap-0 p-3 rounded-lg border ${borderColor} hover:bg-sidebar/50 ${isDisabled ? 'opacity-50' : ''}`}>
      <div className="flex min-w-0 items-start gap-3">
        <span className="material-symbols-outlined text-base text-text-muted shrink-0" style={iconColor ? { color: iconColor } : undefined}>
          {testStatus === "ok" ? "check_circle" : testStatus === "error" ? "cancel" : "smart_toy"}
        </span>
        <div className="flex-1 min-w-0">
          <div className="min-w-0">
            <p className="break-all text-sm font-medium"><span className="text-primary">#{prefix || "model"}</span><span className="px-1 text-text-muted">-</span>{fullModel || modelName || modelId}</p>
            <div className="flex flex-wrap items-center gap-1 mt-1">
              <ModelCapabilities model={canonicalModel || fullModel} caps={caps} />
              {isDisabled && (
                <span className="shrink-0 rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] font-bold text-red-500">
                  DISABLED
                </span>
              )}
              {isFree === true && (
                <span className="shrink-0 rounded bg-green-500/10 px-1.5 py-0.5 text-[10px] font-bold text-green-500">
                  FREE
                </span>
              )}
              {isPaid === true && (
                <span className="shrink-0 rounded bg-sidebar px-1.5 py-0.5 text-[10px] font-bold text-text-muted/70">
                  PAID
                </span>
              )}
            </div>
          </div>
          {modelId && modelId !== fullModel && (
            <div className="mt-1 flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 text-[10px] uppercase tracking-wide text-text-muted/70">{translate("Original")}</span>
              <code className="min-w-0 break-all font-mono text-[10px] text-text-muted">{modelId}</code>
              <button
                type="button"
                onClick={() => onCopy(modelId, `original-${modelId}`)}
                className="shrink-0 rounded p-0.5 text-text-muted hover:bg-sidebar hover:text-primary"
                title={translate("Copy original ID")}
              >
                <span className={`material-symbols-outlined text-[12px] ${copied === `original-${modelId}` ? "text-green-500" : ""}`}>
                  {copied === `original-${modelId}` ? "check" : "content_copy"}
                </span>
              </button>
            </div>
          )}
          <code className="mt-1 block break-all text-xs text-text-muted font-mono bg-sidebar px-1.5 py-0.5 rounded">{fullModel}</code>
          {showEndpoint && endpointUrl ? (
            <div className="mt-1 flex flex-wrap items-center gap-1 rounded border border-border/60 bg-bg/40 px-1.5 py-1">
              <span className="material-symbols-outlined text-[12px] text-text-muted">link</span>
              <a
                href={endpointUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="break-all font-mono text-[10px] text-primary underline-offset-2 hover:underline"
                title={translate("Endpoint this model is sent to")}
              >
                {endpointUrl}
              </a>
              {!baseUrl && <span className="text-[10px] text-text-muted">({translate("provider default")})</span>}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-2 flex min-h-7 flex-wrap items-center justify-end gap-1 border-t border-border/60 pt-1.5">
         <ModelTestButton model={fullModel} resultModel={canonicalModel || fullModel} disabled={isDisabled} hideControl={!onTest} onRemove={onRemoveTestedModel || onDeleteAlias} />
         {endpointUrl ? (
           <button
             type="button"
             onClick={() => setShowEndpoint((value) => !value)}
             className={`rounded p-1 hover:bg-sidebar hover:text-primary ${showEndpoint ? "text-primary" : "text-text-muted"}`}
             title={translate(showEndpoint ? "Hide endpoint" : "Show endpoint")}
             aria-expanded={showEndpoint}
           >
             <span className="material-symbols-outlined text-sm">link</span>
           </button>
         ) : null}
         <button onClick={() => onCopy(fullModel, `model-${modelId}`)} className="rounded p-1 text-text-muted hover:bg-sidebar hover:text-primary" title={copied === `model-${modelId}` ? translate("Copied!") : translate("Copy")}><span className="material-symbols-outlined text-sm">{copied === `model-${modelId}` ? "check" : "content_copy"}</span></button>
         {onEdit && !isDisabled && <button onClick={() => editing ? setEditing(false) : startEdit()} className={`rounded p-1 ${editing ? "text-primary" : "text-text-muted hover:bg-sidebar hover:text-primary"}`} title={translate("Edit")}><span className="material-symbols-outlined text-sm">edit</span></button>}
         {isDisabled && onEnable ? (
           <button onClick={onEnable} className="rounded p-1 text-text-muted hover:bg-green-500/10 hover:text-green-500" title={translate("Enable")}><span className="material-symbols-outlined text-sm">restart_alt</span></button>
         ) : onDisable ? (
           <button onClick={onDisable} className="rounded p-1 text-text-muted hover:bg-orange-500/10 hover:text-orange-500" title={translate("Disable")}><span className="material-symbols-outlined text-sm">block</span></button>
         ) : null}
         <button onClick={onDeleteAlias} className="rounded p-1 text-red-500 hover:bg-red-500/10" title={translate("Delete model")}><span className="material-symbols-outlined text-sm">delete</span></button>
      </div>

      {editing && (
        <form
          onSubmit={commitEdit}
          className="mt-2 flex flex-col gap-2 rounded-lg border-2 border-border bg-surface p-3 shadow-[3px_3px_0px_var(--color-border)]"
        >
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{translate("Original ID")}</span>
            <input
              ref={firstRef}
              value={draftId}
              required
              onChange={(e) => setDraftId(e.target.value)}
              className="rounded border border-border bg-bg px-2 py-1 font-mono text-xs text-text-main outline-none focus:border-primary/70 focus:ring-1 focus:ring-primary/30"
              placeholder={translate("e.g. gpt-4o-mini")}
            />
            <span className="text-[10px] text-text-muted/60 mt-0.5">{translate("The provider's original ID — change only if needed.")}</span>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{translate("Custom ID")}</span>
            <input
              value={draftName}
              required
              onChange={(e) => setDraftName(e.target.value)}
              className="rounded border border-border bg-bg px-2 py-1 text-xs text-text-main outline-none focus:border-primary/70 focus:ring-1 focus:ring-primary/30"
              placeholder={translate("e.g. gpt-4o-mini or myalias/gpt4")}
            />
            <span className="text-[10px] text-text-muted/60 mt-0.5">{translate("The ID used by the API. Can include alias (e.g. coa/gpt4) or just the name.")}</span>
          </label>
          {canEditCaps && (
            <div className="rounded border border-border/60 bg-bg/40 p-2">
              <VisionSelector value={draftVision} onChange={setDraftVision} hint={translate("Auto keeps the catalog default.")} />
            </div>
          )}
          <div className="flex items-center gap-1.5 justify-end">
            <button type="button" onClick={() => setEditing(false)} className="px-2.5 py-1 rounded border border-border text-[11px] text-text-muted hover:bg-surface-2 transition-colors">
               {translate("Cancel")}
            </button>
            <button type="submit" className="px-2.5 py-1 rounded border-2 border-primary bg-primary text-[11px] font-bold text-white hover:bg-primary-hover transition-colors shadow-[1.5px_1.5px_0px_var(--color-border)]">
               {translate("Save")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function CompatibleModelsSection({ providerStorageAlias, providerDisplayAlias, modelAliases, modelNames, customModels, copied, onCopy, onSetAlias, onDeleteAlias, onAddCustomModel, onEditAlias, onEditCustomModel, onEditBuiltinModel, onDeleteCustomModel, onRemoveTestedModel, onDeleteAllModels, connections, isAnthropic, modelPrefix, onAdd, onImport, onImporting = false, disabledModelIds = [], onDisable, onEnable, testModels, onModelsDeleted, showSearch = true, hideModelList = false, nodeBaseUrls = [] }) {
  const defaultBaseUrl = Array.isArray(nodeBaseUrls) ? (nodeBaseUrls.find((url) => typeof url === "string" && url.trim()) || "") : "";
  const availableEndpoints = (() => {
    const list = [];
    const push = (value) => {
      const url = typeof value === "string" ? value.trim() : "";
      if (!url) return;
      if (list.some((entry) => entry.toLowerCase() === url.toLowerCase())) return;
      list.push(url);
    };
    (Array.isArray(nodeBaseUrls) ? nodeBaseUrls : []).forEach(push);
    (connections || []).forEach((conn) => push(conn?.providerSpecificData?.baseUrl));
    return list;
  })();
  const [newModel, setNewModel] = useState("");
  const [newVision, setNewVision] = useState("auto");
  const [newModelBaseUrl, setNewModelBaseUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importFlow, setImportFlow] = useState(null);
  const [testingModelId, setTestingModelId] = useState(null);
  const [modelTestResults, setModelTestResults] = useState({});
  const [modelsPage, setModelsPage] = useState(1);
  const [modelQuery, setModelQuery] = useState("");
  const [endpointFilter, setEndpointFilter] = useState("");
  const [revealTargets, setRevealTargets] = useState(null);
  const listRef = useRef(null);
  const addNotification = useNotificationStore((s) => s.addNotification);

  const handleTestModel = async (modelId, requestModel = `${providerStorageAlias}/${modelId}`) => {
    if (testingModelId) return;
    setTestingModelId(modelId);
    try {
      const data = await testModel(requestModel);
      setModelTestResults((prev) => ({ ...prev, [modelId]: data.ok ? "ok" : "error" }));
      if (data.ok) {
        addNotification({
          type: "success",
          title: translate("Test Sukses"),
          message: `${modelId} ${translate("responded successfully")} (${data.latencyMs || data.latency || 0}ms)`,
          duration: 4000,
        });
      } else {
        addNotification({
          type: "error",
          title: translate("Test Failed"),
          message: `${modelId}: ${data.error || translate("Model did not respond")}`,
          duration: 6000,
        });
      }
    } catch {
      setModelTestResults((prev) => ({ ...prev, [modelId]: "error" }));
      addNotification({
        type: "error",
        title: translate("Test Failed"),
        message: `${modelId}: ${translate("Network error")}`,
        duration: 6000,
      });
    } finally {
      setTestingModelId(null);
    }
  };

  const allModels = getProviderCustomModelRows({
    customModels,
    modelAliases,
    providerAlias: providerStorageAlias,
    type: "llm",
  }).map((row) => {
    const customName =
      modelNames?.[`${providerStorageAlias}/${row.id}`] ||
      modelNames?.[`${providerDisplayAlias}/${row.id}`] ||
      null;
    return customName ? { ...row, name: customName } : row;
  });

  const endpointFilterActive = availableEndpoints.length > 1 && endpointFilter !== "";
  const visibleModels = (modelQuery.trim() || endpointFilterActive)
    ? allModels.filter((model) => {
        if (endpointFilterActive) {
          const modelUrl = String(model.baseUrl || "").trim();
          if (endpointFilter === "__default__") {
            // Models without an explicit baseUrl are served by the primary endpoint.
            if (modelUrl) return false;
          } else if (modelUrl.toLowerCase() !== endpointFilter.toLowerCase()) {
            return false;
          }
        }
        if (!modelQuery.trim()) return true;
        const needle = modelQuery.trim().toLowerCase();
        return [model.id, model.name, model.alias, model.fullModel]
          .some((value) => String(value ?? "").toLowerCase().includes(needle));
      })
    : allModels;

  const totalPages = Math.max(1, Math.ceil(visibleModels.length / MODELS_PER_PAGE));
  const safePage = Math.min(modelsPage, totalPages);
  const pagedModels = visibleModels.slice((safePage - 1) * MODELS_PER_PAGE, safePage * MODELS_PER_PAGE);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setModelsPage(1);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRevealTargets(null);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEndpointFilter("");
  }, [providerStorageAlias]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setModelsPage(1);
  }, [modelQuery, endpointFilter]);

  const modelIdSignature = visibleModels.map((model) => model.id).join("\u0000");
  useEffect(() => {
    if (!revealTargets?.length) return;
    const indexes = revealTargets
      .map((token) => visibleModels.findIndex((model) => model.id === token || model.alias === token))
      .filter((index) => index >= 0);
    if (indexes.length === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRevealTargets(null);
    const targetPage = Math.floor(Math.min(...indexes) / MODELS_PER_PAGE) + 1;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setModelsPage(targetPage);
    requestAnimationFrame(() => {
      listRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTargets, modelIdSignature]);

  const handleAdd = async () => {
    if (!newModel.trim() || adding) return;
    const modelId = newModel.trim();
    if (allModels.some((model) => model.id === modelId)) {
      addNotification({ type: "warning", title: translate("Already exists"), message: translate("Model already exists for this provider."), duration: 3000 });
      return;
    }

    const caps = newVision === "auto" ? undefined : { vision: newVision === "yes" };
    const baseUrl = availableEndpoints.length > 1 ? (newModelBaseUrl || undefined) : undefined;
    setAdding(true);
    try {
      const saved = await (onAdd || onAddCustomModel)(modelId, caps, baseUrl);
      if (saved === false) return;
      setModelQuery("");
      setRevealTargets([modelId]);
      setNewModel("");
      setNewVision("auto");
    } catch (error) {
      console.log("Error adding model:", error);
      addNotification({ type: "error", title: translate("Error"), message: translate("Failed to add model"), duration: 5000 });
    } finally {
      setAdding(false);
    }
  };

  const canImport = connections.some((conn) => conn.isActive !== false);
  const isCustomNode = /^(openai-compatible-|anthropic-compatible-|custom-embedding-)/.test(String(providerStorageAlias || ""));
  const distinctConnectionEndpoints = [...new Set(
    (connections || [])
      .filter((conn) => conn.isActive !== false)
      .map((conn) => (typeof conn.providerSpecificData?.baseUrl === "string"
        ? conn.providerSpecificData.baseUrl.trim()
        : ""))
      .filter(Boolean),
  )];

  const fetchCatalogue = async (baseUrl) => {
    if (isCustomNode && baseUrl) {
      const res = await fetch(`/api/provider-nodes/${encodeURIComponent(providerStorageAlias)}/endpoints`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || translate("Failed to fetch models"));
      return { models: data.models || [], baseUrl: data.baseUrl || baseUrl };
    }
    const connection = (connections || []).find((conn) => conn.isActive !== false && (conn.providerSpecificData?.baseUrl || "") === baseUrl)
      || (connections || []).find((conn) => conn.isActive !== false);
    if (!connection) throw new Error(translate("Add a connection first to enable import."));
    const res = await fetch(`/api/providers/${connection.id}/models`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || translate("Failed to fetch models"));
    return { models: data.models || [], baseUrl };
  };

  const openImportMode = async (baseUrl, endpoints = distinctConnectionEndpoints) => {
    if (!isCustomNode) {
      setImportFlow(null);
      if (onImport) {
        setImporting(true);
        try {
          const addedIds = await onImport(baseUrl);
          if (Array.isArray(addedIds) && addedIds.length > 0) {
            setModelQuery("");
            setRevealTargets(addedIds);
          }
        } finally {
          setImporting(false);
        }
      }
      return;
    }

    setImportFlow({ step: "mode", endpoints, baseUrl, models: null, buckets: null, loading: true, error: "" });
    try {
      const data = await fetchCatalogue(baseUrl);
      setImportFlow({
        step: "mode",
        endpoints,
        baseUrl: data.baseUrl,
        models: data.models,
        buckets: splitModelsByPrice(data.models),
        loading: false,
        error: "",
      });
    } catch (error) {
      setImportFlow({ step: "mode", endpoints, baseUrl, models: null, buckets: null, loading: false, error: error.message || translate("Failed to fetch models") });
    }
  };

  const startImport = () => {
    if (importing || onImporting || !canImport) return;
    if (distinctConnectionEndpoints.length > 1) {
      setImportFlow({ step: "endpoint", endpoints: distinctConnectionEndpoints, baseUrl: "", models: null, buckets: null, loading: false, error: "" });
      return;
    }
    openImportMode(distinctConnectionEndpoints[0] || "");
  };

  const runImport = async (mode) => {
    const flow = importFlow;
    if (!flow?.models || importing) return;
    const chosen = mode === "free" ? flow.buckets.free : mode === "paid" ? flow.buckets.paid : flow.models;
    if (!chosen.length) {
      addNotification({
        type: "info",
        title: translate("No models"),
        message: mode === "free"
          ? translate("This provider does not publish any free model.")
          : translate("This provider does not publish any paid model."),
        duration: 4000,
      });
      return;
    }

    setImporting(true);
    try {
      if (onImport) {
        const addedIds = await onImport(flow.baseUrl, mode, flow.models);
        if (Array.isArray(addedIds) && addedIds.length > 0) {
          setModelQuery("");
          setRevealTargets(addedIds);
        }
        setImportFlow(null);
        return;
      }

      let importedCount = 0;
      const addedIds = [];
      for (const model of chosen) {
        const modelId = model.id || model.name || model.model;
        if (!modelId) continue;
        if (allModels.some((entry) => entry.id === modelId)) continue;
        const saved = await onAddCustomModel(modelId, importedModelCaps(model), flow.baseUrl);
        if (saved === false) continue;
        importedCount += 1;
        addedIds.push(modelId);
      }
      if (importedCount === 0) {
        addNotification({ type: "info", title: translate("No new models"), message: translate("No new models were added."), duration: 4000 });
      } else {
        setModelQuery("");
        setRevealTargets(addedIds);
        addNotification({ type: "success", title: translate("Imported"), message: `${importedCount} ${translate("models")}`, duration: 3000 });
      }
      setImportFlow(null);
    } catch (error) {
      console.log("Error importing models:", error);
      addNotification({ type: "error", title: translate("Error"), message: translate("Failed to import models"), duration: 5000 });
    } finally {
      setImporting(false);
    }
  };

  const onAddLocal = async () => {
    await handleAdd();
  };

  const onImportLocal = async () => {
    startImport();
  };

  return (
    <AntaresPanel
      icon="list_alt"
      title={translate("Models")}
      subtitle={translate("Add, import and manage model IDs for this provider")}
    >
    <div className="flex flex-col gap-4">
      {}
      <div>
        <div className="mb-3 flex items-center gap-2">
          <span className="material-symbols-outlined text-base text-primary">add</span>
          <span className="text-xs font-bold uppercase tracking-wide text-text-muted">{translate("Add Model")}</span>
        </div>

        <div className="flex items-center gap-2">
          <input
            id="new-compatible-model-input"
            type="text"
            value={newModel}
            onChange={(e) => setNewModel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && onAddLocal()}
            placeholder={isAnthropic ? "claude-3-opus-20240229" : "gpt-4o"}
            title={translate("Model ID")}
            className="h-10 min-w-0 flex-1 rounded border border-border bg-bg px-3 font-mono text-sm text-text-main outline-none transition-colors focus:border-primary/70 focus:ring-1 focus:ring-primary/30"
          />
          <button
            onClick={onAddLocal}
            disabled={!newModel.trim() || adding}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded border border-primary bg-primary px-4 text-xs font-bold text-white transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="material-symbols-outlined text-[16px]">{adding ? "progress_activity" : "add"}</span>
            {adding ? translate("Adding...") : translate("Add")}
          </button>
        </div>
        {availableEndpoints.length > 1 && (
          <div className="mt-2 flex flex-col gap-1.5">
            <label htmlFor="new-compatible-model-endpoint" className="text-xs font-medium text-text-muted">
              {translate("Endpoint")}
            </label>
            <select
              id="new-compatible-model-endpoint"
              value={newModelBaseUrl}
              onChange={(e) => setNewModelBaseUrl(e.target.value)}
              className="h-10 w-full rounded border border-border bg-bg px-2 font-mono text-xs text-text-main outline-none transition-colors focus:border-primary/70 focus:ring-1 focus:ring-primary/30"
            >
              <option value="">{translate("Primary endpoint (default)")}</option>
              {availableEndpoints.map((url) => (
                <option key={url} value={url}>{url}</option>
              ))}
            </select>
            <p className="text-xs text-text-muted">
              {translate("Requests for this model will be sent to the selected endpoint.")}
            </p>
          </div>
        )}
        <div className="mt-2">
          <VisionSelector value={newVision} onChange={setNewVision} hint={translate("Auto keeps the catalog default.")} />
        </div>
      </div>

      {}
      <div className="flex flex-col gap-2">
        <button
          onClick={onImportLocal}
          disabled={!canImport || importing || !!onImporting}
          className="flex h-10 w-full items-center justify-center gap-1.5 rounded border border-border bg-surface px-4 text-xs font-bold text-text-main transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span className="material-symbols-outlined text-[16px]">{(importing || onImporting) ? "progress_activity" : "download"}</span>
          {importing ? translate("Importing...") : translate("Import from /models")}
        </button>

        <button
          onClick={onDeleteAllModels}
          disabled={!allModels.length}
          className="flex h-10 w-full items-center justify-center gap-1.5 rounded border border-red-500/40 bg-red-500/5 px-4 text-xs font-bold text-red-500 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span className="material-symbols-outlined text-[16px]">delete_sweep</span>
          {translate("Delete All Models")}
        </button>
        <TestAllModelsButton key={providerStorageAlias} providerAlias={providerStorageAlias} models={testModels || allModels} onModelsDeleted={onModelsDeleted} baseUrls={nodeBaseUrls} />

        {!canImport && !onAdd && (
          <p className="text-xs text-text-muted">
            {translate("Add a connection to enable importing models.")}{" "}
            {translate("Auto-detect Models works without one if this endpoint allows anonymous access.")}
          </p>
        )}
      </div>

      {!hideModelList && allModels.length > 0 && (
        <div className="flex flex-col gap-3" ref={listRef}>
          {showSearch && (
            <div className="flex flex-wrap items-center gap-2">
              <ModelSearchInput
                value={modelQuery}
                onChange={setModelQuery}
                count={visibleModels.length}
                total={allModels.length}
                className="min-w-0 flex-1 basis-full sm:basis-auto"
              />
              {availableEndpoints.length > 1 && (
                <label className="flex min-w-0 items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-text-muted" aria-hidden="true">link</span>
                  <span className="sr-only">{translate("Filter by endpoint")}</span>
                  <select
                    value={endpointFilter}
                    onChange={(e) => setEndpointFilter(e.target.value)}
                    aria-label={translate("Filter by endpoint")}
                    className="h-10 max-w-full min-w-0 rounded border border-border bg-bg px-2 font-mono text-xs text-text-main outline-none transition-colors focus:border-primary/70 focus:ring-1 focus:ring-primary/30"
                  >
                    <option value="">{translate("All endpoints")}</option>
                    {availableEndpoints.map((url) => (
                      <option key={url} value={url}>{url}</option>
                    ))}
                    <option value="__default__">{translate("Primary endpoint (default)")}</option>
                  </select>
                </label>
              )}
            </div>
          )}
          <div className="flex flex-col gap-3">
            {pagedModels.map(({ id, alias, source, name, isFree, caps, baseUrl }) => {
              const isDisabled = disabledModelIds.includes(id);
              return (
                <CompatibleModelRow
                   key={`${source}-${providerStorageAlias}/${alias || id}`}
                  modelId={id}
                  modelName={name}
                   canonicalModel={`${providerStorageAlias}/${id}`}
                    fullModel={source === "legacyAlias" ? (alias || `${modelPrefix || providerDisplayAlias}/${id}`) : publicModelId(modelPrefix || providerDisplayAlias, id, name || alias)}
                  copied={copied}
                  onCopy={onCopy}
                  isFree={isFree === true}
                  isPaid={isFree === false}
                    onDeleteAlias={() => source === "legacyAlias" ? onDeleteAlias?.(alias) : onDeleteCustomModel(id)}
                   onRemoveTestedModel={() => source === "legacyAlias" ? onDeleteAlias?.(alias) : (onRemoveTestedModel ? onRemoveTestedModel(id) : onDeleteCustomModel(id))}
                   onEdit={(vals) => source === "legacyAlias"
                     ? onEditBuiltinModel?.({ modelId: vals.modelId, customId: vals.name, aliasKey: alias, prefix: providerDisplayAlias, providerAlias: providerDisplayAlias })
                     : source === "custom"
                     ? onEditCustomModel?.({ modelId: id, newId: vals.modelId, name: vals.name, aliasKey: alias, prefix: providerDisplayAlias, providerAlias: providerDisplayAlias, caps: vals.caps })
                    : onEditBuiltinModel?.({ modelId: id, name: vals.name, aliasKey: alias, prefix: providerDisplayAlias, providerAlias: providerDisplayAlias })}
                   onTest={connections.length > 0 ? () => handleTestModel(source === "legacyAlias" ? alias : id, source === "legacyAlias" ? alias : `${providerStorageAlias}/${id}`) : undefined}
                   testStatus={modelTestResults[source === "legacyAlias" ? alias : id]}
                   isTesting={testingModelId === (source === "legacyAlias" ? alias : id)}
                  prefix={modelPrefix || providerDisplayAlias}
                  aliasKey={alias}
                  isDisabled={isDisabled}
                  onDisable={() => onDisable?.(id)}
                  onEnable={() => onEnable?.(id)}
                  caps={caps}
                  canEditCaps={source === "custom"}
                  baseUrl={baseUrl || ""}
                  fallbackBaseUrl={defaultBaseUrl}
                />
              );
            })}
            {pagedModels.length === 0 && (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-text-muted">
                {translate("No models match this filter")}
              </p>
            )}
          </div>

          <ModelListPagination
            page={safePage}
            totalPages={totalPages}
            onPageChange={setModelsPage}
          />
        </div>
      )}
    </div>

    {importFlow && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-flow-title"
        onClick={(e) => { if (e.target === e.currentTarget && !importing) setImportFlow(null); }}
      >
        <div className="w-full max-w-md rounded-lg border border-border bg-surface p-4 shadow-xl">
          <h2 id="import-flow-title" className="text-sm font-bold text-text-main">
            {importFlow.step === "endpoint"
              ? translate("Choose endpoint to import from")
              : translate("Choose which models to import")}
          </h2>
          <p className="mt-1 text-xs text-text-muted">
            {importFlow.step === "endpoint"
              ? translate("Each endpoint has its own API key and model list.")
              : <span className="break-all font-mono">{importFlow.baseUrl}</span>}
          </p>

          {importFlow.step === "endpoint" && (
            <div className="mt-3 flex flex-col gap-2">
              {importFlow.endpoints.map((url) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => openImportMode(url, importFlow.endpoints)}
                  disabled={importing}
                  className="flex w-full items-center gap-2 rounded border border-border bg-bg px-3 py-2 text-left font-mono text-xs text-text-main transition-colors hover:border-primary/60 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[16px] text-primary">cloud_download</span>
                  <span className="min-w-0 flex-1 break-all">{url}</span>
                </button>
              ))}
            </div>
          )}

          {importFlow.step === "mode" && (
            <div className="mt-3 flex flex-col gap-2">
              {importFlow.loading && (
                <div className="flex items-center gap-2 rounded border border-border bg-bg px-3 py-2 text-xs text-text-muted">
                  <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>
                  {translate("Fetching model catalogue...")}
                </div>
              )}

              {!importFlow.loading && importFlow.error && (
                <p className="rounded border border-red-500/40 bg-red-500/5 px-3 py-2 text-xs text-red-500">
                  {importFlow.error}
                </p>
              )}

              {!importFlow.loading && !importFlow.error && importFlow.buckets && (
                <>
                  <button
                    type="button"
                    onClick={() => runImport("free")}
                    disabled={importing || importFlow.buckets.free.length === 0}
                    className="flex w-full items-start gap-2 rounded border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-left transition-colors hover:border-emerald-500/70 hover:bg-emerald-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[18px] text-emerald-500">money_off</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-text-main">{translate("Free models")}</span>
                      <span className="block text-[11px] leading-snug text-text-muted">
                        {translate("Ends with :free, or priced 0 per 1M tokens for input, output and cache.")}
                      </span>
                    </span>
                    <span className="ml-auto shrink-0 rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] font-bold text-text-muted">
                      {importFlow.buckets.free.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => runImport("paid")}
                    disabled={importing || importFlow.buckets.paid.length === 0}
                    className="flex w-full items-start gap-2 rounded border border-border bg-bg px-3 py-2 text-left transition-colors hover:border-primary/60 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[18px] text-primary">payments</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-text-main">{translate("Paid models")}</span>
                      <span className="block text-[11px] leading-snug text-text-muted">
                        {translate("Everything without a free price: billed models and catalogues without pricing.")}
                      </span>
                    </span>
                    <span className="ml-auto shrink-0 rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] font-bold text-text-muted">
                      {importFlow.buckets.paid.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => runImport("all")}
                    disabled={importing || importFlow.buckets.all.length === 0}
                    className="flex w-full items-start gap-2 rounded border border-border bg-bg px-3 py-2 text-left transition-colors hover:border-primary/60 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[18px] text-text-muted">select_all</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-text-main">{translate("All models")}</span>
                      <span className="block text-[11px] leading-snug text-text-muted">
                        {translate("Import the whole catalogue, free and paid.")}
                      </span>
                    </span>
                    <span className="ml-auto shrink-0 rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] font-bold text-text-muted">
                      {importFlow.buckets.all.length}
                    </span>
                  </button>
                </>
              )}
            </div>
          )}

          <div className="mt-3 flex justify-end gap-2">
            {importFlow.step === "mode" && importFlow.endpoints.length > 1 && !importing && (
              <button
                type="button"
                onClick={() => setImportFlow({ step: "endpoint", endpoints: importFlow.endpoints, baseUrl: "", models: null, buckets: null, loading: false, error: "" })}
                className="rounded border border-border px-3 py-1.5 text-xs font-bold text-text-main transition-colors hover:bg-surface-2"
              >
                {translate("Back")}
              </button>
            )}
            <button
              type="button"
              onClick={() => setImportFlow(null)}
              disabled={importing}
              className="rounded border border-border px-3 py-1.5 text-xs font-bold text-text-main transition-colors hover:bg-surface-2 disabled:opacity-50"
            >
              {translate("Cancel")}
            </button>
          </div>
        </div>
      </div>
    )}
    </AntaresPanel>
  );
}

CompatibleModelsSection.propTypes = {
  providerStorageAlias: PropTypes.string.isRequired,
  providerDisplayAlias: PropTypes.string.isRequired,
  modelAliases: PropTypes.object.isRequired,
  modelNames: PropTypes.object,
  customModels: PropTypes.arrayOf(PropTypes.object),
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  onDeleteAlias: PropTypes.func.isRequired,
  onEditAlias: PropTypes.func,
  onEditCustomModel: PropTypes.func,
  onEditBuiltinModel: PropTypes.func,
  onAddCustomModel: PropTypes.func.isRequired,
  onDeleteCustomModel: PropTypes.func.isRequired,
  onRemoveTestedModel: PropTypes.func,
  onDeleteAllModels: PropTypes.func.isRequired,
  testModels: PropTypes.array,
  onModelsDeleted: PropTypes.func,
  connections: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    isActive: PropTypes.bool,
  })).isRequired,
  isAnthropic: PropTypes.bool,
  onAdd: PropTypes.func,
  onImport: PropTypes.func,
  onImporting: PropTypes.bool,
  modelPrefix: PropTypes.string,
  onSetAlias: PropTypes.func,
  disabledModelIds: PropTypes.arrayOf(PropTypes.string),
  onDisable: PropTypes.func,
  onEnable: PropTypes.func,
  showSearch: PropTypes.bool,
  hideModelList: PropTypes.bool,
};
