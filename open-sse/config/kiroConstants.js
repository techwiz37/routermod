
import { extractThinking, parseSuffix } from "../translator/concerns/thinkingUnified.js";
import { effortToBudget } from "../translator/concerns/thinking.js";

export const KIRO_AGENTIC_SUFFIX = "-agentic";
export const KIRO_THINKING_SUFFIX = "-thinking";
export const KIRO_TOOL_NAME_MAX_LENGTH = 64;
export const KIRO_TOOL_DESCRIPTION_MAX_LENGTH = 10237;
export const KIRO_TOOL_ID_MAX_LENGTH = 64;
export const KIRO_CODEWHISPERER_TARGET =
  "AmazonCodeWhispererStreamingService.GenerateAssistantResponse";
export const KIRO_ENDPOINT_FALLBACK_STATUSES = new Set([400, 401, 403, 404]);
export const KIRO_BODY_INVALID_RETRY_PATTERNS = Object.freeze([
  /REQUEST_BODY_INVALID/i,
  /improperly formed request/i,
]);
export const KIRO_BODY_INVALID_MIN_TURNS = 8;
export const KIRO_MACHINE_ID = "kiro-desktop";
export const KIRO_RUNTIME_REGIONS = new Set(["us-east-1", "eu-central-1"]);

export const KIRO_UNSUPPORTED_THINKING_FIELDS = Object.freeze([
  "thinking", "reasoning", "reasoning_effort", "thinkingConfig",
  "enable_thinking", "thinking_budget", "output_config", "think",
]);

export const KIRO_DEFAULT_PROFILE_ARNS = {
  "builder-id": "arn:aws:codewhisperer:us-east-1:638616132270:profile/AAAACCCCXXXX",
  social: "arn:aws:codewhisperer:us-east-1:699475941385:profile/EHGA3GRVQMUK",
};

export const KIRO_DEFAULT_PROFILE_ARN = KIRO_DEFAULT_PROFILE_ARNS["builder-id"];

export function resolveDefaultProfileArn(authMethod) {
  const social = authMethod === "google" || authMethod === "github";
  return social ? KIRO_DEFAULT_PROFILE_ARNS.social : KIRO_DEFAULT_PROFILE_ARNS["builder-id"];
}

export const KIRO_IDE_VERSION = process.env.KIRO_IDE_VERSION || "1.5.11";
export const KIRO_STREAMING_SDK_VERSION = "1.0.39";
export const KIRO_UA_OS = "win32#10.0.26200";
export const KIRO_UA_NODE = "22.21.1";

export function buildKiroUserAgentHeaders(machineId) {
  const ide = `KiroIDE-${KIRO_IDE_VERSION}-${machineId}`;
  return {
    "User-Agent": `aws-sdk-js/${KIRO_STREAMING_SDK_VERSION} ua/2.1 os/${KIRO_UA_OS} lang/js md/nodejs#${KIRO_UA_NODE} api/codewhispererstreaming#${KIRO_STREAMING_SDK_VERSION} m/E ${ide}`,
    "X-Amz-User-Agent": `aws-sdk-js/${KIRO_STREAMING_SDK_VERSION} ${ide}`,
  };
}

export const KIRO_THINKING_BUDGET_DEFAULT = 16000;

const ANTHROPIC_SNAPSHOT_SUFFIX = /-\d{8}$/;

export function normalizeKiroUpstreamModelId(model) {
  if (typeof model !== "string" || model === "") return model;

  if (/^(?:(?:deepseek|glm|kimi|gpt|grok|minimax)[-/]?[a-z-]*\d|qwen\d)/i.test(model)) return model;

  const id = model.toLowerCase().replace(ANTHROPIC_SNAPSHOT_SUFFIX, "");

  if (id.includes("sonnet")) {
    if (id.includes("5.5") || id.includes("5-5")) return "claude-sonnet-5.5";
    if (id.includes("4.6") || id.includes("4-6")) return "claude-sonnet-4.6";
    if (id.includes("sonnet-5") || id.includes("sonnet.5")) return "claude-sonnet-5";
    if (id.includes("4.5") || id.includes("4-5")) return "claude-sonnet-4.5";
    if (id.includes("sonnet-4") || id.includes("sonnet.4")) return "claude-sonnet-4";
    return "claude-sonnet-4.5";
  }
  if (id.includes("fable")) return "claude-fable-5";
  if (id.includes("opus")) {
    if (id.includes("5.5") || id.includes("5-5")) return "claude-opus-5.5";
    if (id.includes("opus-5") || id.includes("opus.5") || id.includes("opus 5")) return "claude-opus-5";
    if (id.includes("4.8") || id.includes("4-8")) return "claude-opus-4.8";
    if (id.includes("4.7") || id.includes("4-7")) return "claude-opus-4.7";
    if (id.includes("4.5") || id.includes("4-5")) return "claude-opus-4.5";
    return "claude-opus-4.6";
  }
  if (id.includes("haiku")) {
    return id.includes("5.5") || id.includes("5-5") ? "claude-haiku-5.5" : "claude-haiku-4.5";
  }
  if (id === "auto") return "auto";
  if (id.includes("deepseek")) return "deepseek-3.2";
  if (id.includes("glm")) return "glm-5";
  if (id.includes("minimax")) {
    return id.includes("2.5") || id.includes("2-5") ? "minimax-m2.5" : "minimax-m2.1";
  }
  if (id.includes("qwen")) return "qwen3-coder-next";
  if (id.includes("kimi")) return "kimi-k3";
  if (id.includes("gpt")) {
    if (id.includes("terra")) return "gpt-5.6-terra";
    if (id.includes("luna")) return "gpt-5.6-luna";
    if (id.includes("sol") || id.includes("5.6") || id.includes("5-6")) return "gpt-5.6-sol";
    return model;
  }
  return model;
}

export function resolveKiroModelIntent(model) {
  const { cleanModel, override } = parseSuffix(model);
  return {
    model: cleanModel,
    ...resolveKiroModel(cleanModel),
    thinkingOverride: override,
  };
}

export function applyKiroThinkingOverride(body, override) {
  if (!override) return body;

  const next = { ...body };
  if (override.mode === "budget") {
    delete next.output_config;
    delete next.reasoning_effort;
    delete next.reasoning;
    next.thinking = { type: "enabled", budget_tokens: override.budget };
    return next;
  }

  next.output_config = {
    ...(body.output_config || {}),
    effort: override.mode === "level" ? override.level : override.mode,
  };
  return next;
}

function kiroEnvFlag(name) {
  return /^(1|on|true|yes)$/i.test(String(process.env[name] || ""));
}
export function kiroTimeContextEnabled() {
  return kiroEnvFlag("KIRO_TIME_CONTEXT");
}
export function kiroAgenticPromptEnabled() {
  return kiroEnvFlag("KIRO_AGENTIC_PROMPT");
}

export const KIRO_AGENTIC_SYSTEM_PROMPT = `
# CRITICAL: CHUNKED WRITE PROTOCOL (MANDATORY)

You MUST follow these rules for ALL file operations. Violation causes server timeouts and task failure.

## ABSOLUTE LIMITS
- **MAXIMUM 350 LINES** per single write/edit operation - NO EXCEPTIONS
- **RECOMMENDED 300 LINES** or less for optimal performance
- **NEVER** write entire files in one operation if >300 lines

## MANDATORY CHUNKED WRITE STRATEGY

### For NEW FILES (>300 lines total):
1. FIRST: Write initial chunk (first 250-300 lines) using write_to_file/fsWrite
2. THEN: Append remaining content in 250-300 line chunks using file append operations
3. REPEAT: Continue appending until complete

### For EDITING EXISTING FILES:
1. Use surgical edits (apply_diff/targeted edits) - change ONLY what's needed
2. NEVER rewrite entire files - use incremental modifications
3. Split large refactors into multiple small, focused edits

### For LARGE CODE GENERATION:
1. Generate in logical sections (imports, types, functions separately)
2. Write each section as a separate operation
3. Use append operations for subsequent sections

## EXAMPLES OF CORRECT BEHAVIOR

CORRECT: Writing a 600-line file
- Operation 1: Write lines 1-300 (initial file creation)
- Operation 2: Append lines 301-600

CORRECT: Editing multiple functions
- Operation 1: Edit function A
- Operation 2: Edit function B
- Operation 3: Edit function C

WRONG: Writing 500 lines in single operation -> TIMEOUT
WRONG: Rewriting entire file to change 5 lines -> TIMEOUT
WRONG: Generating massive code blocks without chunking -> TIMEOUT

## WHY THIS MATTERS
- Server has 2-3 minute timeout for operations
- Large writes exceed timeout and FAIL completely
- Chunked writes are FASTER and more RELIABLE
- Failed writes waste time and require retry

REMEMBER: When in doubt, write LESS per operation. Multiple small operations > one large operation.
`.trim();

export function resolveKiroThinkingBudget(body, headers, model) {
  const cfg = extractThinking(body);
  if (cfg) {
    if (cfg.mode === "none") return null;
    if (cfg.mode === "level" && cfg.level === "disabled") return null;
    if (cfg.mode === "budget") return cfg.budget;
    if (cfg.mode === "level") return effortToBudget(cfg.level) ?? KIRO_THINKING_BUDGET_DEFAULT;
    return KIRO_THINKING_BUDGET_DEFAULT;
  }

  if (headers) {
    const beta = pickHeader(headers, "anthropic-beta");
    if (typeof beta === "string" && beta.toLowerCase().includes("interleaved-thinking")) {
      return KIRO_THINKING_BUDGET_DEFAULT;
    }
  }

  if (containsThinkingModeTag(body)) return KIRO_THINKING_BUDGET_DEFAULT;

  if (typeof model === "string" && model) {
    const m = model.toLowerCase();
    if (m.includes("thinking") || m.includes("-reason")) return KIRO_THINKING_BUDGET_DEFAULT;
  }

  return null;
}

function parseClaudeVersion(model) {
  if (typeof model !== "string") return null;
  const normalized = model.toLowerCase().replace(/-/g, ".");
  const match = normalized.match(/(?:^|[/.])claude(?:[/.][a-z]+)*[/.](\d+)(?:[/.](\d+))?(?:[/.]|$)/);
  if (!match) return null;
  return { major: Number(match[1]), minor: match[2] === undefined ? null : Number(match[2]) };
}

function kiroModelLacksXhigh(model) {
  const v = parseClaudeVersion(model);
  return !v || (v.major === 4 && v.minor !== null && v.minor <= 6);
}

export function extractKiroEffortLevel(body, model) {
  const effort =
    body?.output_config?.effort ??
    body?.reasoning_effort ??
    (typeof body?.reasoning === "object" ? body.reasoning?.effort : null);
  if (typeof effort !== "string") return null;
  const normalized = effort.toLowerCase();
  if (normalized === "none" || normalized === "off" || normalized === "disabled") return null;
  if (normalized === "xhigh") return kiroModelLacksXhigh(model) ? "high" : "xhigh";
  if (normalized === "max") return "max";
  if (["low", "medium", "high"].includes(normalized)) return normalized;
  return null;
}

function extractKiroGptEffortLevel(body) {
  const effort =
    body?.output_config?.effort ??
    body?.reasoning_effort ??
    (typeof body?.reasoning === "object" ? body.reasoning?.effort : null);
  if (typeof effort !== "string") return null;
  const normalized = effort.toLowerCase();
  if (normalized === "max") return "xhigh";
  if (["low", "medium", "high", "xhigh"].includes(normalized)) {
    return normalized;
  }
  return null;
}

export function buildKiroAdditionalModelRequestFields(body, effortPath = "output_config", model) {
  const effort = effortPath === "reasoning"
    ? extractKiroGptEffortLevel(body)
    : extractKiroEffortLevel(body, model);
  if (!effort) return undefined;
  if (effortPath === "reasoning") {
    return { reasoning: { effort } };
  }
  return {
    thinking: { type: "adaptive", display: "summarized" },
    output_config: { effort },
  };
}

export function resolveKiroEffortPath(model) {
  if (typeof model !== "string") return null;
  const normalized = model.toLowerCase().replace(/-/g, ".");
  if (/(?:^|[/.])gpt[/.]5[/.]6(?:[/.]|$)/.test(normalized)) {
    return "reasoning";
  }
  if (!normalized.includes("claude")) return null;
  const v = parseClaudeVersion(model);
  if (!v) return null;
  const { major, minor } = v;
  const dateSuffixMinor = minor !== null && minor >= 1000;
  return major < 4 || (major === 4 && (minor === null || minor <= 5 || dateSuffixMinor))
    ? null
    : "output_config";
}

export function supportsKiroAdditionalModelRequestFields(model) {
  return resolveKiroEffortPath(model) !== null;
}

export function usesKiroNativeGptEffort(body, model) {
  return resolveKiroEffortPath(model) === "reasoning"
    && extractKiroGptEffortLevel(body) !== null;
}

export function buildKiroAdditionalModelRequestFieldsForModel(body, model) {
  const effortPath = resolveKiroEffortPath(model);
  if (!effortPath) return undefined;
  return buildKiroAdditionalModelRequestFields(body, effortPath, model);
}

export function isThinkingEnabled(body, headers, model) {
  return resolveKiroThinkingBudget(body, headers, model) !== null;
}

export function isAgenticModel(model) {
  return typeof model === "string" && model.endsWith(KIRO_AGENTIC_SUFFIX);
}

export function stripAgenticSuffix(model) {
  if (!isAgenticModel(model)) return model;
  return model.slice(0, -KIRO_AGENTIC_SUFFIX.length);
}

export function isThinkingModel(model) {
  return typeof model === "string" && model.endsWith(KIRO_THINKING_SUFFIX);
}

export function stripThinkingSuffix(model) {
  if (!isThinkingModel(model)) return model;
  return model.slice(0, -KIRO_THINKING_SUFFIX.length);
}

export function resolveKiroModel(model) {
  let upstream = model;
  let agentic = false;
  let thinking = false;
  if (isAgenticModel(upstream)) {
    agentic = true;
    upstream = stripAgenticSuffix(upstream);
  }
  if (isThinkingModel(upstream)) {
    thinking = true;
    upstream = stripThinkingSuffix(upstream);
  }
  return { upstream: normalizeKiroUpstreamModelId(upstream), agentic, thinking };
}

export function buildThinkingSystemPrefix(budget = KIRO_THINKING_BUDGET_DEFAULT) {
  const safeBudget = Math.max(1, Math.min(32000, Number(budget) || KIRO_THINKING_BUDGET_DEFAULT));
  return `<thinking_mode>enabled</thinking_mode>\n<max_thinking_length>${safeBudget}</max_thinking_length>`;
}

function pickHeader(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === "function") {
    return headers.get(name);
  }
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      return headers[key];
    }
  }
  return undefined;
}

function containsThinkingModeTag(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role !== "system" && msg.role !== "user") continue;
    const content = msg.content;
    if (typeof content === "string") {
      if (containsTagInText(content)) return true;
    } else if (Array.isArray(content)) {
      for (const part of content) {
        const text = part?.text;
        if (typeof text === "string" && containsTagInText(text)) return true;
      }
    }
  }
  if (typeof body?.system === "string" && containsTagInText(body.system)) return true;
  return false;
}

function containsTagInText(text) {
  if (!text) return false;
  if (!text.includes("<thinking_mode>")) return false;
  return text.includes("<thinking_mode>enabled</thinking_mode>")
    || text.includes("<thinking_mode>interleaved</thinking_mode>");
}
