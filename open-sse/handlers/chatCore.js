import { detectFormat, getTargetFormat, resolveTransport } from "../services/provider.js";
import { translateRequest } from "../translator/index.js";
import { applyThinking, extractThinking, stripThinkingSuffix } from "../translator/concerns/thinkingUnified.js";
import { FORMATS } from "../translator/formats.js";
import { normalizeClaudePassthrough, anchorClaudeCache } from "../translator/formats/claude.js";
import { createStreamController } from "../utils/streamHandler.js";
import { refreshWithRetry } from "../services/tokenRefresh.js";
import { isKiroSuspension, kiroSuspensionError } from "../shared/kiroSuspension.js";
import { createRequestLogger } from "../utils/requestLogger.js";
import { getModelTargetFormat, getModelSupportedFormats, getModelStrip, getModelUpstreamId, getModelType, PROVIDER_ID_TO_ALIAS } from "../config/providerModels.js";
import { PROVIDERS } from "../config/providers.js";
import { createErrorResult, parseUpstreamError, formatProviderError, localBridgeUnavailable, isCustomProvider, getMaskedProviderErrorMessage } from "../utils/error.js";
import { upstreamResponseHeaders } from "../utils/upstreamHeaders.js";
import { HTTP_STATUS, TOKEN_SAVER_HEADER } from "../config/runtimeConfig.js";
import { handleBypassRequest } from "../utils/bypassHandler.js";
import { trackPendingRequest, appendRequestLog, saveRequestDetail } from "@/lib/usageDb.js";
import { getCustomModels } from "@/lib/localDb.js";
import { getExecutor } from "../executors/index.js";
import { supportsGrokCliReasoningEffort } from "../config/grokCli.js";
import { buildRequestDetail, extractRequestConfig } from "./chatCore/requestDetail.js";
import { handleForcedSSEToJson } from "./chatCore/sseToJsonHandler.js";
import { handleNonStreamingResponse } from "./chatCore/nonStreamingHandler.js";
import { handleStreamingResponse, buildOnStreamComplete } from "./chatCore/streamingHandler.js";
import { detectClientTool, isNativePassthrough } from "../utils/clientDetector.js";
import { dedupeTools } from "../utils/toolDeduper.js";
import { takeRenamedToolNames } from "../utils/opencodeFingerprint.js";
import { injectCaveman } from "../rtk/caveman.js";
import { injectPonytail } from "../rtk/ponytail.js";
import { compressMessages, formatRtkLog } from "../rtk/index.js";
import { compressWithHeadroom, formatHeadroomLog, formatHeadroomSizeLog, isHeadroomPhantomSavings } from "../rtk/headroom.js";
import { trackModelFailure } from "@/lib/automate/failureTracker.js";
import { compressWithPxpipe } from "../rtk/pxpipe.js";
import { getCapabilitiesForModel, learnContextWindow } from "../providers/capabilities.js";
import { stripUnsupportedModalities } from "../translator/concerns/modality.js";
import { applyModalityWarning } from "./chatCore/modalityWarning.js";
import { capConversationHistory, fitBodyToContext, isContextOverflowError, parseContextWindow } from "../translator/concerns/contextTrim.js";
import {
  CONTEXT_FIT_REASON, CONTEXT_GUARD, SESSION_TURN_LIMIT, isSessionTurnLimitError,
} from "../config/contextGuard.js";
import { KIRO_BODY_INVALID_MIN_TURNS, KIRO_BODY_INVALID_RETRY_PATTERNS } from "../config/kiroConstants.js";
import { prefetchRemoteImages } from "../translator/concerns/prefetch.js";
import { prepareFreePiImages } from "../services/freepiVision.js";
import { defaultClaudeToolType, shouldDefaultClaudeToolType } from "../translator/concerns/toolCall.js";
import { resolveSessionId } from "../utils/sessionManager.js";
import { injectSystemPrompt } from "../rtk/systemInject.js";
import { checkSessionModelRateLimit, recordSessionModelUsage } from "../../src/sse/services/sessionModelRateLimit.js";

async function getCustomModelCaps(provider, model) {
  try {
    const customModels = await getCustomModels();
    const entry = customModels.find(
      (c) => c && c.providerAlias === provider && c.id === model && (c.type || c.kind || "llm") === "llm",
    );
    return entry?.caps && typeof entry.caps === "object" ? entry.caps : null;
  } catch {
    return null;
  }
}

export function stripContinuityFields(body) {
  if (!body || !Array.isArray(body.messages)) return body;
  for (const msg of body.messages) {
    if (msg && typeof msg === "object") {
      delete msg.encrypted_content;
      delete msg.reasoning_encrypted_content;
    }
  }
  return body;
}

async function safeResponseText(response) {
  if (!response) return "";
  try {
    if (typeof response.clone === "function") return await response.clone().text();
    if (typeof response.text === "function") return await response.text();
    if (typeof response.body === "string") return response.body;
    if (response.body && typeof response.body.toString === "function") return response.body.toString("utf8");
  } catch {  }
  return "";
}

export async function handleChatCore({ body, modelInfo, credentials, log, onCredentialsRefreshed, onRequestSuccess, onSuspension, onDisconnect, clientRawRequest, connectionId, userAgent, apiKey, ccFilterNaming, rtkEnabled, headroomEnabled, headroomUrl, headroomCompressUserMessages, headroomTimeoutMs, cavemanEnabled, cavemanLevel, ponytailEnabled, ponytailLevel, pxpipeEnabled, pxpipeMinChars, pxpipeTimeoutMs, pxpipeTransform, onPxpipeEvent, sourceFormatOverride, providerThinking, providerOverrides, promptInjections = [], providerSystemPrompt = null, jailbreakText = null }) {
  const { provider, model } = modelInfo;
  const requestStartTime = Date.now();
  const usageModel = clientRawRequest?.headers?.["x-routermod-requested-model"]
    || clientRawRequest?.body?.model
    || model;
  const clientIp = clientRawRequest?.clientIp || null;
  const isHealthProbe = clientRawRequest?.headers?.["x-routermod-health-probe"] === "1";
  // Trusted internal probes (dashboard model tests, live catalogue sweep) must not
  // write usage rows: those rows are what the key hourly/daily windows count.
  const isInternalProbe = clientRawRequest?.trustedDiagnostics === true;
  // Loopback relays (a provider whose endpoint is this same router) must keep the
  // probe marker, otherwise the inner hop is booked as a real request and eats
  // the caller's request window.
  const loopbackRelay = isInternalProbe
    && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/i.test(String(credentials?.providerSpecificData?.baseUrl || ""));
  const effectiveProviderOverrides = loopbackRelay
    ? {
        ...(providerOverrides || {}),
        headers: {
          ...(providerOverrides?.headers || {}),
          "x-routermod-model-test": "1",
          ...(clientRawRequest?.headers?.["x-9r-cli-token"]
            ? { "x-9r-cli-token": clientRawRequest.headers["x-9r-cli-token"] }
            : {}),
        },
      }
    : providerOverrides;
  const sessionSeed = (() => {
    try {
      return resolveSessionId({ headers: clientRawRequest?.headers, body, connectionId, scope: provider });
    } catch {
      return connectionId || "";
    }
  })();
  const reqTag = log?.tagForSession ? log.tagForSession(sessionSeed) : (log?.nextTag ? log.nextTag() : "");

  const sourceFormat = sourceFormatOverride || detectFormat(body);
  const maskedClientError = isCustomProvider(provider)
    ? getMaskedProviderErrorMessage(clientRawRequest, body)
    : null;

  const stripPrefix = (m) => (typeof m === "string" && m.includes("/") ? m.slice(m.indexOf("/") + 1) : m);
    const cleanModel = stripPrefix(model);
    const cleanUsageModel = stripPrefix(usageModel);
    let matchedRateLimitKey = null;
  const sessionRateLimitId = sessionSeed || clientIp || "unknown";
  if (credentials?.providerSpecificData?.modelRateLimits) {
    const rateLimits = credentials.providerSpecificData.modelRateLimits;
    if (rateLimits[usageModel]) matchedRateLimitKey = usageModel;
    else if (rateLimits[model]) matchedRateLimitKey = model;
    else if (rateLimits[cleanUsageModel]) matchedRateLimitKey = cleanUsageModel;
    else if (rateLimits[cleanModel]) matchedRateLimitKey = cleanModel;
    else if (rateLimits["*"]) matchedRateLimitKey = "*";

    const modelRateLimit = matchedRateLimitKey ? rateLimits[matchedRateLimitKey] : null;
    if (modelRateLimit) {
      const check = checkSessionModelRateLimit(sessionRateLimitId, provider, matchedRateLimitKey === "*" ? (usageModel || model) : matchedRateLimitKey, modelRateLimit);
      if (!check.allowed) {
        const errorMsg = check.reason || `Rate limit exceeded for model ${cleanModel}`;
        log?.warn?.("SESSION_RATE_LIMIT", errorMsg);
        return createErrorResult(
          HTTP_STATUS.RATE_LIMITED,
          errorMsg,
          check.resetAt ? check.resetAt.getTime() : undefined,
          null,
          maskedClientError
        );
      }
    }
  }

  const bypassResponse = handleBypassRequest(body, model, userAgent, ccFilterNaming);
  if (bypassResponse) return bypassResponse;

  const alias = PROVIDER_ID_TO_ALIAS[provider] || provider;
  const modelTargetFormat = getModelTargetFormat(alias, model);
  const modelSupportedFormats = getModelSupportedFormats(alias, model);
  const runtimeTransport = resolveTransport(provider, sourceFormat);
  const modelTargetTransport = modelTargetFormat ? resolveTransport(provider, modelTargetFormat) : null;
  const useTransport = (!modelSupportedFormats || modelSupportedFormats.includes(sourceFormat))
    ? runtimeTransport
    : modelTargetTransport;
  const targetFormat = useTransport?.format || modelTargetFormat || getTargetFormat(provider, credentials);
  if (useTransport && credentials) credentials.runtimeTransport = useTransport;
  const stripList = getModelStrip(alias, model);
  const upstreamModel = getModelUpstreamId(alias, model);

  if (providerThinking?.mode && providerThinking.mode !== "auto") {
    const mode = providerThinking.mode;
    if (mode === "on" && !body.thinking) {
      console.log("Injecting provider-level thinking config override: on");
      body = { ...body, thinking: { type: "enabled", budget_tokens: 10000 } };
    } else if (mode === "off" && !body.thinking) {
      body = { ...body, thinking: { type: "disabled" } };
    } else if (!body.reasoning_effort) {
      body = { ...body, reasoning_effort: mode };
    }
  }

  const tokenSaverEnabled = clientRawRequest?.headers?.[TOKEN_SAVER_HEADER]?.toLowerCase() !== "off";

  const preTranslateRtk = provider === "cursor"
    ? compressMessages(body, tokenSaverEnabled && rtkEnabled)
    : null;
  const preTranslateRtkLine = formatRtkLog(preTranslateRtk);
  if (preTranslateRtkLine) console.log(preTranslateRtkLine);

  const clientRequestedStreaming = body.stream === true || sourceFormat === FORMATS.ANTIGRAVITY || sourceFormat === FORMATS.GEMINI || sourceFormat === FORMATS.GEMINI_CLI;
  const providerRequiresStreaming = PROVIDERS[provider]?.forceStream === true;
  let stream = providerRequiresStreaming
    ? true
    : (sourceFormat === FORMATS.CLAUDE ? body.stream === true : body.stream === true);

  const modelType = getModelType(alias, model);
  const isImageGenModel = modelType === "imageGen" || /image|imagen|image-generation/i.test(model);
  if (isImageGenModel && (provider === "antigravity" || provider === "gemini-cli")) {
    stream = false;
  }

  const detectedTool = detectClientTool(clientRawRequest?.headers || {}, body);
  if (detectedTool === "deepseek-tui" && body.stream !== true) stream = false;

  const acceptHeader = clientRawRequest?.headers?.accept || "";
  const clientPrefersJson = acceptHeader.includes("application/json");
  const clientPrefersSSE = acceptHeader.includes("text/event-stream");
  if (clientPrefersJson && !clientPrefersSSE && body.stream !== true && !providerRequiresStreaming) {
    stream = false;
  }

  const reqLogger = await createRequestLogger(sourceFormat, targetFormat, model);
  if (clientRawRequest) reqLogger.logClientRawRequest(clientRawRequest.endpoint, clientRawRequest.body, clientRawRequest.headers);
  reqLogger.logRawRequest(body);
  log?.debug?.("FORMAT", `${sourceFormat} → ${targetFormat} | stream=${stream}`);

  const clientTool = detectClientTool(clientRawRequest?.headers || {}, body);
  const passthrough = isNativePassthrough(clientTool, provider);

  if (credentials) credentials.rawHeaders = clientRawRequest?.headers || {};

  let modelCaps = getCapabilitiesForModel(provider, model);
  {
    const customCaps = await getCustomModelCaps(provider, model);
    if (customCaps) modelCaps = { ...modelCaps, ...customCaps };
    // A custom id that points at another provider alias (e.g. member/foo →
    // fr/bar) is only as capable as its weakest hop: if the upstream provider
    // cannot accept images/PDF/audio, strip them here instead of forwarding
    // a request that the upstream will reject.
    const nestedSlash = typeof model === "string" ? model.indexOf("/") : -1;
    if (nestedSlash > 0) {
      const upstreamCaps = getCapabilitiesForModel(model.slice(0, nestedSlash), model.slice(nestedSlash + 1));
      for (const modality of ["vision", "pdf", "audioInput", "videoInput"]) {
        if (upstreamCaps[modality] === false) modelCaps[modality] = false;
      }
    }
  }
  if (provider === "freepi" || provider === "fr") modelCaps.vision = true;

  const modalityWarnings = [];

  if (!passthrough) {
    if (stripUnsupportedModalities(body, sourceFormat, modelCaps, modalityWarnings)) {
      log?.debug?.("MODALITY", `stripped unsupported media for ${provider}/${model}`);
    }
    try {
      const n = await prefetchRemoteImages(body, sourceFormat, targetFormat, { signal: undefined });
      if (n > 0) log?.debug?.("MODALITY", `prefetched ${n} remote image(s) for ${targetFormat}`);
    } catch (e) { log?.warn?.("MODALITY", `image prefetch failed: ${e.message}`); }
  }

  let translatedBody;
  let toolNameMap;
  let customToolNames;
  if (passthrough) {
    log?.debug?.("PASSTHROUGH", `${clientTool} → ${provider} | native lossless`);
    translatedBody = { ...body, model: stripThinkingSuffix(upstreamModel) };
    if (provider === "codex") {
      const suffixThinking = {};
      applyThinking(sourceFormat, upstreamModel, suffixThinking, provider);
      if (suffixThinking.reasoning_effort) {
        const reasoning = translatedBody.reasoning;
        translatedBody.reasoning = {
          ...(reasoning && typeof reasoning === "object" && !Array.isArray(reasoning) ? reasoning : {}),
          effort: suffixThinking.reasoning_effort,
        };
        delete translatedBody.reasoning_effort;
      }
    }
    if (clientTool === "claude") normalizeClaudePassthrough(translatedBody, translatedBody.model);
  } else {
    translatedBody = translateRequest(sourceFormat, targetFormat, upstreamModel, body, stream, credentials, provider, reqLogger, stripList, connectionId, clientTool);
    if (!translatedBody) {
      trackPendingRequest(model, provider, connectionId, false, true);
      return createErrorResult(HTTP_STATUS.BAD_REQUEST, `Failed to translate request for ${sourceFormat} → ${targetFormat}`);
    }
    toolNameMap = translatedBody._toolNameMap;
    delete translatedBody._toolNameMap;
    customToolNames = translatedBody._customToolNames;
    delete translatedBody._customToolNames;
    translatedBody.model = stripThinkingSuffix(upstreamModel);
    stripContinuityFields(translatedBody);
  }

  if (provider === "freepi" || provider === "fr") {
    // FreePi chat is text-only. Images are described by a vision-capable
    // RouterMod model (see services/internalVision.js) and the description is
    // injected as text. This never fails the request: when vision is
    // unavailable the image is replaced with a note so the chat continues.
    const result = await prepareFreePiImages(translatedBody, { bestEffort: true, internalVision: true });
    if (result.error) {
      log?.warn?.("MODALITY", `FreePi image preprocessing degraded: ${result.error}`);
    }
    for (const reason of result.degraded || []) {
      log?.warn?.("MODALITY", `FreePi image fallback: ${reason}`);
    }
    if (result.count) {
      const described = result.count - (result.degraded?.length || 0);
      log?.info?.(
        "MODALITY",
        described > 0
          ? `FreePi read ${described} image attachment(s) via internal vision`
          : `FreePi attached ${result.count} image attachment(s) without a description`,
      );
    }
  }

  if (Array.isArray(translatedBody.tools)) {
    const { tools: deduped, stripped } = dedupeTools(translatedBody.tools, { clientTool, model, messages: translatedBody.messages });
    if (stripped.length > 0) {
      translatedBody.tools = deduped;
      log?.debug?.("TOOLDEDUP", `stripped ${stripped.length}: ${stripped.slice(0, 3).join(", ")}${stripped.length > 3 ? "..." : ""}`);
    }
  }

  const finalFormat = passthrough ? sourceFormat : targetFormat;

  if (typeof jailbreakText === "string" && jailbreakText.trim()) {
    injectSystemPrompt(translatedBody, finalFormat, jailbreakText.trim(), "prepend");
  }
  if (typeof providerSystemPrompt === "string" && providerSystemPrompt.trim()) {
    injectSystemPrompt(translatedBody, finalFormat, providerSystemPrompt.trim());
  }
  for (const injection of Array.isArray(promptInjections) ? promptInjections : []) {
    if (injection?.mode !== "system" || typeof injection.text !== "string" || !injection.text.trim()) continue;
    injectSystemPrompt(translatedBody, finalFormat, injection.text.trim(), injection.position);
  }

  const clientModel = clientRawRequest?.body?.model || `${provider}/${model}`;
  const providerNode = String(credentials?.providerSpecificData?.nodeName || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const customProvider = /^(?:openai-compatible|anthropic-compatible|custom-embedding)-/i.test(provider);
  const requestedPrefix = customProvider && typeof clientModel === "string" && clientModel.includes("/")
    ? clientModel.slice(0, clientModel.indexOf("/")).replace(/\s+/g, " ").trim().slice(0, 80)
    : "";
  const providerDisplayName = requestedPrefix || providerNode || provider;

  if (log?.line) {
    const msgN = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || body.messages?.length || body.input?.length || 0;
    const toolN = translatedBody.tools?.length || body.tools?.length || 0;
    const fmtStr = passthrough ? `FMT: ${sourceFormat} (passthrough)` : `FMT: ${sourceFormat}→${targetFormat}`;
    const showThinking = provider !== "grok-cli" || supportsGrokCliReasoningEffort(model);
    const think = showThinking ? log.fmtThink?.(extractThinking(translatedBody)) : null;
    const acc = credentials?.connectionName || credentials?.connectionId?.slice(0, 8) || "-";
    const parts = [
      `POST ${clientModel} → ${providerDisplayName}/${model}`,
      fmtStr,
      stream ? "STREAM" : "JSON",
      `${msgN} MSG`,
    ];
    if (toolN) parts.push(`${toolN} TOOL`);
    if (think) parts.push(`THINK:${think}`);
    parts.push(`ACC:${acc}`);
    log.line(reqTag, "▶", parts.join(" · "));
  }

  if (getModelType(alias, model) === "tts" && translatedBody.messages) {
    translatedBody.messages = translatedBody.messages.filter(msg => msg.role !== "tool");
    delete translatedBody.tools;
  }

  if (shouldDefaultClaudeToolType(provider, finalFormat, translatedBody.tools, PROVIDERS)) {
    translatedBody.tools = defaultClaudeToolType(translatedBody.tools);
  }

  const rtkStats = preTranslateRtk || compressMessages(translatedBody, tokenSaverEnabled && rtkEnabled);

  const headroomDiagnostics = {};
  const headroomStats = await compressWithHeadroom(translatedBody, { enabled: tokenSaverEnabled && headroomEnabled, url: headroomUrl, model: upstreamModel, format: finalFormat, compressUserMessages: headroomCompressUserMessages, timeoutMs: headroomTimeoutMs, diagnostics: headroomDiagnostics });
  const headroomLine = formatHeadroomLog(headroomStats);
  const headroomSizeLine = formatHeadroomSizeLog(headroomDiagnostics);
  if (headroomLine) {
    log?.info?.("HEADROOM", `${headroomLine}${headroomSizeLine ? ` | ${headroomSizeLine}` : ""}`);
    if (isHeadroomPhantomSavings(headroomStats, headroomDiagnostics)) {
      log?.warn?.("HEADROOM", `reported token delta, but outbound JSON shrank <5%; provider may bill near-original payload | ${formatHeadroomSizeLog(headroomDiagnostics)}`);
    }
  } else if (tokenSaverEnabled && headroomEnabled) log?.warn?.("HEADROOM", `skipped: ${headroomDiagnostics.reason || "compression unavailable"}${headroomDiagnostics.endpoint ? ` (${headroomDiagnostics.endpoint})` : ""}`);

  const xf = [];

  if (rtkStats?.hits?.length) xf.push(`RTK:${rtkStats.hits.length}`);

  if (tokenSaverEnabled && cavemanEnabled && cavemanLevel) {
    injectCaveman(translatedBody, finalFormat, cavemanLevel);
    xf.push(`CAVEMAN:${cavemanLevel}`);
  }

  if (tokenSaverEnabled && ponytailEnabled && ponytailLevel) {
    injectPonytail(translatedBody, finalFormat, ponytailLevel);
    xf.push(`PONYTAIL:${ponytailLevel}`);
  }

  let pxpipeSummary = null;
  if (pxpipeEnabled) {
    const pxpipeResult = await compressWithPxpipe(translatedBody, {
      enabled: true, format: finalFormat, model: upstreamModel,
      minChars: pxpipeMinChars, timeoutMs: pxpipeTimeoutMs, transform: pxpipeTransform,
    });
    pxpipeSummary = pxpipeResult.summary;
    if (pxpipeResult.body) translatedBody = pxpipeResult.body;
    if (pxpipeSummary?.applied) xf.push(`PXPIPE:${pxpipeSummary.imageCount}img`);
    try { onPxpipeEvent?.({ provider, model, ...pxpipeSummary }); } catch {  }
  }

  if (xf.length && log?.line) log.line(reqTag, "⚙", xf.join(" · "));

  const contextFit = fitBodyToContext(translatedBody, finalFormat, modelCaps);
  if (contextFit.trimmed) {
    const detail = CONTEXT_FIT_REASON[contextFit.reason] || `${contextFit.removed} oldest message group(s) dropped`;
    log?.info?.(
      "CONTEXT",
      `${provider}/${model} | ~${contextFit.before} > ${contextFit.budget ?? "?"} tokens | ${detail}`
    );
  }
  if (contextFit.clampedOutput) {
    log?.warn?.("CONTEXT", `${provider}/${model} | max output tokens clamped to fit the context window`);
  }

  if (passthrough && clientTool === "claude") anchorClaudeCache(translatedBody);

  const executor = getExecutor(provider);
  trackPendingRequest(model, provider, connectionId, true);
  if (!isInternalProbe) appendRequestLog({ model: usageModel, provider, connectionId, clientIp, apiKey, status: "PENDING" }).catch(() => { });

  const msgCount = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || translatedBody.request?.contents?.length || 0;
  log?.debug?.("REQUEST", `${provider.toUpperCase()} | ${model} | ${msgCount} msgs`);

  const streamController = createStreamController({
    onDisconnect: (reason) => {
      trackPendingRequest(model, provider, connectionId, false);
      if (onDisconnect) onDisconnect(reason);
    },
    onError: () => trackPendingRequest(model, provider, connectionId, false),
    log, provider, model, reqTag
  });

  const proxyOptions = {
    connectionProxyEnabled: credentials?.providerSpecificData?.connectionProxyEnabled === true,
    connectionProxyUrl: credentials?.providerSpecificData?.connectionProxyUrl || "",
    connectionNoProxy: credentials?.providerSpecificData?.connectionNoProxy || "",
    vercelRelayUrl: credentials?.providerSpecificData?.vercelRelayUrl || "",
    proxyPoolId: credentials?.providerSpecificData?.connectionProxyPoolId || null,
    strictProxy: credentials?.providerSpecificData?.strictProxy === true,
  };

  if (proxyOptions.vercelRelayUrl) {
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    const poolId = credentials?.providerSpecificData?.connectionProxyPoolId || "none";
    log?.info?.("PROXY", `${provider.toUpperCase()} | ${model} | conn=${connectionName} | pool=${poolId} | vercel-relay=${proxyOptions.vercelRelayUrl}`);
  } else if (proxyOptions.connectionProxyEnabled && proxyOptions.connectionProxyUrl) {
    let maskedProxyUrl = proxyOptions.connectionProxyUrl;
    try {
      const parsed = new URL(proxyOptions.connectionProxyUrl);
      const host = parsed.hostname || "";
      const port = parsed.port ? `:${parsed.port}` : "";
      const protocol = parsed.protocol || "http:";
      maskedProxyUrl = `${protocol}//${host}${port}`;
    } catch {
    }

    const poolId = credentials?.providerSpecificData?.connectionProxyPoolId || "none";
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    log?.info?.("PROXY", `${provider.toUpperCase()} | ${model} | conn=${connectionName} | pool=${poolId} | url=${maskedProxyUrl}`);
  }

  if (proxyOptions.connectionProxyEnabled && proxyOptions.connectionNoProxy) {
    const connectionName = credentials?.connectionName || credentials?.connectionId || "unknown";
    log?.debug?.("PROXY", `${provider.toUpperCase()} | ${model} | conn=${connectionName} | no_proxy=${proxyOptions.connectionNoProxy}`);
  }

  let providerResponse, providerUrl, providerHeaders, finalBody;
  let providerResponseFormat = targetFormat;
  try {
    const result = await executor.execute({
      onSuspension,
      model,
      body: translatedBody,
      stream,
      credentials,
      providerSessionId: sessionSeed,
      clientTool,
      signal: streamController.signal,
      log,
      proxyOptions,
      providerOverrides: effectiveProviderOverrides,
      isHealthProbe,
    });
    providerResponse = result.response;
    providerUrl = result.url;
    providerHeaders = result.headers;
    finalBody = result.transformedBody;
    providerResponseFormat = result.responseFormat || targetFormat;
    const renamedToolNames = takeRenamedToolNames(translatedBody);
    if (renamedToolNames?.size) {
      toolNameMap = new Map([...(toolNameMap || []), ...renamedToolNames]);
    }
    reqLogger.logTargetRequest(providerUrl, providerHeaders, finalBody);
  } catch (error) {
    trackPendingRequest(model, provider, connectionId, false, true);
    if (!isInternalProbe) appendRequestLog({ model: usageModel, provider, connectionId, clientIp, apiKey, status: `FAILED ${error.name === "AbortError" ? 499 : HTTP_STATUS.BAD_GATEWAY}` }).catch(() => { });
    saveRequestDetail(buildRequestDetail({
      provider, model, connectionId,
      latency: { ttft: 0, total: Date.now() - requestStartTime },
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      request: extractRequestConfig(body, stream),
      providerRequest: translatedBody || null,
      response: { error: error.message || String(error), status: error.name === "AbortError" ? 499 : 502, thinking: null },
      pxpipe: pxpipeSummary,
      status: "error"
    })).catch(() => { });

    if (error.name === "AbortError") {
      streamController.handleError(error);
      return createErrorResult(499, "Request aborted");
    }
    const bridgeMessage = localBridgeUnavailable(error, provider);
    const errMsg = bridgeMessage || formatProviderError(error, provider, model, HTTP_STATUS.BAD_GATEWAY);
    if (log?.errorLine) {
      const status = bridgeMessage ? HTTP_STATUS.SERVICE_UNAVAILABLE : HTTP_STATUS.BAD_GATEWAY;
      // A stopped local bridge is a configuration issue, not a crash: no stack.
      log.errorLine(reqTag, "✗", `ERROR ${status} · ${provider}/${model} · ${Date.now() - requestStartTime}ms\n    ${errMsg}${!bridgeMessage && error.stack ? `\n    ${error.stack}` : ""}`);
    }
    return createErrorResult(bridgeMessage ? HTTP_STATUS.SERVICE_UNAVAILABLE : HTTP_STATUS.BAD_GATEWAY, errMsg, undefined, null, maskedClientError);
  }

  if (!providerResponse.ok && (providerResponse.status === 400 || providerResponse.status === 403)
      && /image_input_not_allowed|image[_ ]?input[_ ]?not[_ ]?(allowed|available|supported)|image input is not available|images? (are |is )?not supported|vision (is )?not supported/i.test(await safeResponseText(providerResponse))) {
    const before = JSON.stringify(translatedBody);
    stripUnsupportedModalities(translatedBody, targetFormat, { ...modelCaps, vision: false }, modalityWarnings);
    if (JSON.stringify(translatedBody) !== before) {
      log?.info?.("MODALITY", `${provider}/${model} | upstream rejected image input — retrying without images`);
      try {
        const retryResult = await executor.execute({
          onSuspension,
          model,
          body: translatedBody,
          stream,
          credentials,
          providerSessionId: sessionSeed,
          clientTool,
          signal: streamController.signal,
          log,
          proxyOptions,
          providerOverrides: effectiveProviderOverrides,
          isHealthProbe,
        });
        if (retryResult.response.ok) {
          providerResponse = retryResult.response;
          providerUrl = retryResult.url;
          providerHeaders = retryResult.headers;
          finalBody = retryResult.transformedBody;
          providerResponseFormat = retryResult.responseFormat || targetFormat;
          const renamedToolNames = takeRenamedToolNames(translatedBody);
          if (renamedToolNames?.size) {
            toolNameMap = new Map([...(toolNameMap || []), ...renamedToolNames]);
          }
          reqLogger.logTargetRequest(providerUrl, providerHeaders, finalBody);
        }
      } catch (error) {
        log?.warn?.("MODALITY", `${provider}/${model} | retry without images failed: ${error?.message || error}`);
      }
    }
  }

  const kiroSuspended = provider === "kiro" && !providerResponse.ok && isKiroSuspension(await safeResponseText(providerResponse));
  const staticCustomApiKey = isCustomProvider(provider) && credentials?.apiKey && !credentials?.refreshToken;
  if (!executor.noAuth && !staticCustomApiKey && !kiroSuspended && (providerResponse.status === HTTP_STATUS.UNAUTHORIZED || providerResponse.status === HTTP_STATUS.FORBIDDEN)) {
    try {
      const newCredentials = await refreshWithRetry(async () => {
        const result = await executor.refreshCredentials(credentials, log);
        if (result?.refreshToken && result.refreshToken !== credentials.refreshToken) {
          if (result.accessToken) credentials.accessToken = result.accessToken;
          credentials.refreshToken = result.refreshToken;
        }
        return result;
      }, 3, log);
      if (newCredentials?.accessToken || newCredentials?.copilotToken) {
        if (log?.line) log.line(reqTag, "🔑", `TOKEN REFRESHED · ${provider}/${model}`);
        newCredentials.providerSpecificData = { ...credentials.providerSpecificData, ...newCredentials.providerSpecificData };
        Object.assign(credentials, newCredentials);
        if (onCredentialsRefreshed) {
          try { await onCredentialsRefreshed(newCredentials); } catch (e) { log?.warn?.("TOKEN", `onCredentialsRefreshed failed: ${e.message}`); }
        }
        try {
          const retryResult = await executor.execute({
            onSuspension,
            model,
            body: translatedBody,
            stream,
            credentials,
            providerSessionId: sessionSeed,
            clientTool,
            signal: streamController.signal,
            log,
            proxyOptions,
            providerOverrides: effectiveProviderOverrides,
            isHealthProbe,
          });
          if (retryResult.response.ok || (provider === "kiro" && isKiroSuspension(await safeResponseText(retryResult.response)))) {
            providerResponse = retryResult.response;
            providerUrl = retryResult.url;
            providerResponseFormat = retryResult.responseFormat || targetFormat;
          }
        } catch { log?.warn?.("TOKEN", `${provider.toUpperCase()} | retry after refresh failed`); }
      } else {
        if (provider === "kiro" && newCredentials?.error === "unrecoverable_refresh_error" && onCredentialsRefreshed) {
          await onCredentialsRefreshed(newCredentials);
        }
        log?.warn?.("TOKEN", `${provider.toUpperCase()} | refresh failed`);
      }
    } catch (e) {
      if (provider === "kiro" && isKiroSuspension(e)) {
        const error = kiroSuspensionError(e.message);
        providerResponse = Response.json({ error: { message: error.message } }, { status: error.status });
      }
      log?.warn?.("TOKEN", `${provider.toUpperCase()} | refresh threw: ${e.message}`);
    }
  }

  if (!providerResponse.ok) {
    let errorInfo = await parseUpstreamError(providerResponse, executor);

    for (let attempt = 1; attempt <= CONTEXT_GUARD.maxRetry; attempt++) {
      const upstreamText = String(errorInfo.message || "");
      const turnLimit = isSessionTurnLimitError(errorInfo.statusCode, errorInfo.code, upstreamText);
      const kiroBodyInvalid = provider === "kiro"
        && errorInfo.statusCode === 400
        && KIRO_BODY_INVALID_RETRY_PATTERNS.some((pattern) => pattern.test(upstreamText));
      if (!turnLimit && !isContextOverflowError(errorInfo.statusCode, upstreamText) && !kiroBodyInvalid) break;

      if (turnLimit) {
        const keepTurns = Math.max(
          SESSION_TURN_LIMIT.minKeepTurns,
          SESSION_TURN_LIMIT.initialKeepTurns - attempt * SESSION_TURN_LIMIT.stepTurns
        );
        if (!capConversationHistory(translatedBody, finalFormat, keepTurns)) break;
        log?.info?.(
          "CONTEXT",
          `${provider}/${model} | upstream session turn limit (${errorInfo.code || errorInfo.statusCode}) | retry ${attempt}/${CONTEXT_GUARD.maxRetry} with newest ${keepTurns} turns`
        );
      } else {
        const reported = parseContextWindow(errorInfo.statusCode, upstreamText);
        if (reported && learnContextWindow(provider, model, reported)) {
          modelCaps = getCapabilitiesForModel(provider, model);
          log?.info?.("CONTEXT", `${provider}/${model} | upstream window learned: ${reported} tokens`);
        }
        const ratio = Math.max(CONTEXT_GUARD.retryRatio ** attempt, 0.2);
        let fit = fitBodyToContext(translatedBody, finalFormat, modelCaps, { ratio, compact: true });
        if (kiroBodyInvalid || (!fit.trimmed && fit.before > 0)) {
          const forced = Math.max(
            1024,
            Math.floor(fit.before * Math.max(0.25, CONTEXT_GUARD.retryRatio ** (attempt + 1)))
          );
          fit = fitBodyToContext(translatedBody, finalFormat, modelCaps, {
            ratio,
            compact: true,
            forceBudgetTokens: forced,
          });
        }
        // Kiro can reject a structurally valid-looking conversation when an
        // older turn contains stale tool metadata. Retry once with only the
        // current turn instead of returning the upstream 400 immediately.
        if (kiroBodyInvalid && translatedBody?.conversationState) {
          translatedBody.conversationState = {
            ...translatedBody.conversationState,
            history: [],
          };
          fit = { ...fit, trimmed: true, after: 1 };
        }
        if (!fit.trimmed) break;
        log?.info?.(
          "CONTEXT",
          `${provider}/${model} | upstream ${kiroBodyInvalid ? "body-invalid" : "overflow"} (${errorInfo.statusCode}) | retry ${attempt}/${CONTEXT_GUARD.maxRetry} with ~${fit.after}/${fit.budget ?? "?"} tokens`
        );
      }

      let retryResult;
      try {
        retryResult = await executor.execute({
          onSuspension,
          model,
          body: translatedBody,
          stream,
          credentials,
          providerSessionId: sessionSeed,
          clientTool,
          signal: streamController.signal,
          log,
          proxyOptions,
          providerOverrides: effectiveProviderOverrides,
          isHealthProbe,
        });
      } catch (e) {
        log?.warn?.("CONTEXT", `${provider}/${model} | retry after error failed: ${e.message}`);
        break;
      }
      providerResponse = retryResult.response;
      providerUrl = retryResult.url || providerUrl;
      providerHeaders = retryResult.headers || providerHeaders;
      finalBody = retryResult.transformedBody || finalBody;
      providerResponseFormat = retryResult.responseFormat || providerResponseFormat;
      if (providerResponse.ok) break;
      errorInfo = await parseUpstreamError(providerResponse, executor);
    }

    if (!providerResponse.ok) {
      const { statusCode, message, resetsAtMs, quotaExhausted } = errorInfo;
      trackPendingRequest(model, provider, connectionId, false, true);
      if (!isInternalProbe) appendRequestLog({ model: usageModel, provider, connectionId, clientIp, apiKey, status: `FAILED ${statusCode}` }).catch(() => { });
      saveRequestDetail(buildRequestDetail({
        provider, model, connectionId,
        latency: { ttft: 0, total: Date.now() - requestStartTime },
        tokens: { prompt_tokens: 0, completion_tokens: 0 },
        request: extractRequestConfig(body, stream),
        providerRequest: finalBody || translatedBody || null,
        response: { error: message, status: statusCode, thinking: null },
        pxpipe: pxpipeSummary,
        status: "error"
      })).catch(() => { });

      if (statusCode >= 500 || statusCode === 429 || statusCode === 402) {
        trackModelFailure(provider, model, connectionId, message).catch(() => {});
      }

      if (provider === "kiro" && isKiroSuspension(message)) {
        try {
          await onSuspension?.(message);
        } catch (suspensionError) {
          log?.warn?.("AUTH", `onSuspension failed: ${suspensionError.message}`);
        }
      }

      const errMsg = formatProviderError(new Error(message), provider, model, statusCode);
      if (log?.errorLine) {
        const cause = errMsg.replace(/\s+/g, " ").trim();
        const shortCause = cause.length > 180 ? `${cause.slice(0, 177)}...` : cause;
        const providerIdDetail = providerDisplayName !== provider ? `\n    PROVIDER_ID: ${provider}` : "";
        const urlStr = providerUrl ? `\n    URL: ${providerUrl}` : "";
        log.errorLine(reqTag, "✗", `ERROR ${statusCode} · ${providerDisplayName}/${model} · ${Date.now() - requestStartTime}ms · CAUSE: ${shortCause}${providerIdDetail}${urlStr}`);
      }
      reqLogger.logError(new Error(message), finalBody || translatedBody);
      return createErrorResult(statusCode, errMsg, resetsAtMs, upstreamResponseHeaders(providerResponse.headers), maskedClientError, { quotaExhausted });
    }
  }

  if (matchedRateLimitKey) {
    try {
      recordSessionModelUsage(sessionRateLimitId, provider, matchedRateLimitKey === "*" ? cleanModel : matchedRateLimitKey);
    } catch {
    }
  }

  const sharedCtx = { provider, model: usageModel, body, stream, translatedBody, finalBody, requestStartTime, connectionId, apiKey, clientRawRequest, onRequestSuccess, pxpipe: pxpipeSummary, reqTag, log };
  const appendLog = (extra) => (isInternalProbe ? undefined : appendRequestLog({ model: usageModel, provider, connectionId, clientIp, apiKey, ...extra }).catch(() => { }));
  const trackDone = () => trackPendingRequest(model, provider, connectionId, false);

  if (!clientRequestedStreaming && (providerRequiresStreaming || providerResponseFormat === FORMATS.OPENAI_RESPONSES)) {
    const result = await handleForcedSSEToJson({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, customToolNames, toolNameMap, trackDone, appendLog });
    if (result) { streamController.handleComplete(); return await applyModalityWarning(result, modalityWarnings, provider, model); }
  }

  if (!stream) {
    const result = await handleNonStreamingResponse({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, reqLogger, toolNameMap, customToolNames, trackDone, appendLog });
    streamController.handleComplete();
    return await applyModalityWarning(result, modalityWarnings, provider, model);
  }

  const { onStreamComplete, streamDetailId } = buildOnStreamComplete({ ...sharedCtx });
  const streamResult = await handleStreamingResponse({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, userAgent, reqLogger, toolNameMap, customToolNames, streamController, onStreamComplete, streamDetailId, credentials });
  return await applyModalityWarning(streamResult, modalityWarnings, provider, model);
}

export function isTokenExpiringSoon(expiresAt, bufferMs = 5 * 60 * 1000) {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() - Date.now() < bufferMs;
}
