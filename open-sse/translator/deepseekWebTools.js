
import {
  parseToolCallsFromText,
  parseLooseJsonObject,
  getRequestedToolNames,
  resolveRequestedToolName,
  toArgumentsString,
  stripRanges,
  getToolNonce,
} from "./webTools.js";
import {
  asRecord,
  finalizeBoundCalls,
  finalizeParsedToolCalls,
  validateToolArguments,
} from "./deepseekWebToolBinding.js";

export {
  hasMalformedDeepSeekToolIntent,
  hasMalformedDeepSeekToolMarkup,
} from "./deepseekWebToolBinding.js";


export function serializeDeepSeekToolPrompt(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return "";

  const nonce = getToolNonce(tools);
  if (!nonce) return "";

  const lines = [];
  for (const t of tools) {
    const fn = t?.function;
    if (!fn?.name) continue;
    const desc = typeof fn.description === "string" && fn.description ? fn.description : "";
    let params = "";
    try {
      const schema = asRecord(fn.parameters);
      const properties = asRecord(schema?.properties);
      const required = Array.isArray(schema?.required)
        ? schema.required.filter((value) => typeof value === "string")
        : [];
      const nonceBoundSchema = schema
        ? {
            ...schema,
            properties: {
              ...(properties ?? {}),
              _nonce: { type: "string", const: nonce },
            },
            required: [...new Set([...required, "_nonce"])],
          }
        : fn.parameters;
      params = nonceBoundSchema ? JSON.stringify(nonceBoundSchema) : "";
    } catch {
      params = "";
    }
    lines.push(
      `- ${fn.name}${desc ? `: ${desc}` : ""}${params ? `\n  parameters: ${params}` : ""}`
    );
  }
  if (lines.length === 0) return "";

  return [
    "You can call tools. To call a tool, output ONLY this exact block (no markdown fence):",
    `<tool>{"name": "<tool_name>", "arguments": { ... }, "_nonce": "${nonce}"}</tool>`,
    "Rules:",
    "- Use exactly <tool>...</tool>. Do NOT use <tool:name>, <tool_call>, <name>, <parameter>, id=/name= attributes, <｜｜DSML｜｜> markers, or code fences.",
    `- Include the secret binding "_nonce": "${nonce}" exactly as shown.`,
    '- "name" must be one of the tools below; "arguments" must be a JSON object.',
    "- When a tool is needed, emit the <tool> block instead of only describing the plan.",
    "- Emit one <tool> block per call; you may put several blocks back to back.",
    "- If your runtime forces DSML instead, every DSML invoke MUST include this exact binding:",
    `<｜｜DSML｜｜ parameter name="_nonce" string="true">${nonce}</｜｜DSML｜｜ parameter>`,
    "  A DSML invoke without that binding is invalid and will be rejected.",
    "- If no tool is needed, just answer normally without any <tool> block.",
    "",
    "Available tools:",
    ...lines,
  ].join("\n");
}


function extractText(content) {
  if (Array.isArray(content)) {
    return content
      .filter((item) => item?.type === "text")
      .map((item) => item?.text ?? "")
      .join("\n");
  }
  return content == null ? "" : String(content);
}

export function buildToolConversationPrompt(messages, toolSystemPrompt) {
  const systemParts = [];
  if (toolSystemPrompt) systemParts.push(toolSystemPrompt);

  const lines = [];
  const callNameById = new Map();
  let sawToolActivity = false;

  for (const m of messages) {
    if (m.role === "system") {
      const t = extractText(m.content).trim();
      if (t) systemParts.push(t);
    } else if (m.role === "user") {
      const t = extractText(m.content).trim();
      if (t) lines.push(`User: ${t}`);
    } else if (m.role === "assistant") {
      const t = extractText(m.content).trim();
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
      const parts = [];
      if (t) parts.push(t);
      for (const c of calls) {
        const name = typeof c?.function?.name === "string" ? c.function.name : "";
        const rawArgs = c?.function?.arguments;
        const args =
          typeof rawArgs === "string" && rawArgs ? rawArgs : JSON.stringify(rawArgs ?? {});
        if (c?.id) callNameById.set(c.id, name);
        parts.push(`<tool>{"name": ${JSON.stringify(name)}, "arguments": ${args}}</tool>`);
        sawToolActivity = true;
      }
      if (parts.length) lines.push(`Assistant: ${parts.join("\n")}`);
    } else if (m.role === "tool") {
      const t = extractText(m.content).trim();
      const name = (m.tool_call_id && callNameById.get(m.tool_call_id)) || m.name || "tool";
      lines.push(`Tool result (${name}): ${t || "(no output)"}`);
      sawToolActivity = true;
    }
  }

  const parts = [];
  if (systemParts.length) parts.push(systemParts.join("\n\n"));
  if (lines.length) parts.push(lines.join("\n\n"));
  if (sawToolActivity) {
    parts.push(
      "Continue the task using the tool results above. Do NOT repeat tool calls that already " +
        "succeeded; perform the next step or give the final answer."
    );
  }

  return parts.join("\n\n").replace(/!\[.*?\]\(.*?\)/g, "");
}


const TAG_TOKEN_RE = /<(\/?)(?:tool_call|tool)(:[A-Za-z0-9_.+-]+)?((?:\s[^>]*)?)\/?>/g;

function tokenizeToolTags(text) {
  const tokens = [];
  let m = null;
  TAG_TOKEN_RE.lastIndex = 0;
  while ((m = TAG_TOKEN_RE.exec(text)) !== null) {
    tokens.push({
      start: m.index,
      end: TAG_TOKEN_RE.lastIndex,
      closing: m[1] === "/",
      suffix: m[2] ? m[2].slice(1) : "",
      attrs: m[3] || "",
    });
  }
  return tokens;
}

function pairToolBlocks(tokens, textLen) {
  const blocks = [];
  const stack = [];
  for (const tok of tokens) {
    if (!tok.closing) {
      stack.push(tok);
      continue;
    }
    const open = stack.pop();
    if (!open) continue;
    blocks.push({ open, close: tok, innerStart: open.end, innerEnd: tok.start });
  }
  for (const open of stack) {
    const synthetic = {
      start: textLen,
      end: textLen,
      closing: true,
      suffix: "",
      attrs: "",
    };
    blocks.push({ open, close: synthetic, innerStart: open.end, innerEnd: textLen });
  }
  return blocks;
}


function getAttr(attrs, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*("|')`);
  const m = re.exec(attrs);
  if (!m) return null;
  const quote = m[1];
  let j = m.index + m[0].length;
  let out = "";
  while (j < attrs.length) {
    const ch = attrs[j];
    if (ch === "\\") {
      out += attrs[j + 1] ?? "";
      j += 2;
      continue;
    }
    if (ch === quote) break;
    out += ch;
    j += 1;
  }
  return out;
}

function getXmlChild(inner, tag) {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(inner);
  return m ? m[1].trim() : null;
}

const PARAM_TAG_RE = /<parameter\b([^>]*?)\/?>(?:((?:(?!<parameter\b)[\s\S])*?)<\/parameter>)?/gi;

function buildArgsFromParameters(inner) {
  const out = {};
  let found = false;
  let m = null;
  PARAM_TAG_RE.lastIndex = 0;
  while ((m = PARAM_TAG_RE.exec(inner)) !== null) {
    const attrs = m[1] || "";
    const body = m[2];
    const name = getAttr(attrs, "name");
    if (!name) continue;
    const value = getAttr(attrs, "content") ?? (typeof body === "string" ? body.trim() : "");
    out[name] = value;
    found = true;
  }
  return found ? out : null;
}


function asString(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function buildSchemaParamMap(requestedTools) {
  const map = new Map();
  if (!Array.isArray(requestedTools)) return map;
  for (const tool of requestedTools) {
    const fn = tool?.function;
    if (!fn?.name) continue;
    const params = fn.parameters;
    const props = params?.properties;
    if (props && typeof props === "object" && !Array.isArray(props)) {
      map.set(fn.name, new Set(Object.keys(props)));
    } else {
      map.set(fn.name, new Set());
    }
  }
  return map;
}

function salvageLeadingJsonObject(text) {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote) {
      if (ch === "\\") escaped = true;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function extractCall(tagName, innerRaw, requested, schemaMap) {
  const inner = innerRaw.trim();

  const nameChild = getXmlChild(inner, "name");
  const argsChild = getXmlChild(inner, "arguments") ?? getXmlChild(inner, "parameters");
  const paramObj = argsChild ? null : buildArgsFromParameters(inner);
  const hasXmlChildren = !!nameChild || !!argsChild || !!paramObj;

  let json = hasXmlChildren ? null : parseLooseJsonObject(inner);
  if (!json && !hasXmlChildren) {
    const salvaged = salvageLeadingJsonObject(inner);
    if (salvaged) json = parseLooseJsonObject(salvaged);
  }
  const jsonName = json ? (asString(json.name) ?? asString(json.type)) : null;

  const childResolved = nameChild ? resolveRequestedToolName(nameChild, requested) : null;
  const jsonResolved = jsonName ? resolveRequestedToolName(jsonName, requested) : null;
  const tagResolved = tagName ? resolveRequestedToolName(tagName, requested) : null;

  let name = null;
  let nameFromTag = false;
  const pick = (val, fromTag) => {
    if (!name && val) {
      name = val;
      nameFromTag = fromTag;
    }
  };
  pick(childResolved, false);
  pick(jsonResolved, false);
  pick(tagResolved, true);
  pick(nameChild, false);
  pick(jsonName, false);
  pick(tagName, true);

  if (!name && !tagName && json) {
    const command = asString(json.command);
    const resolved = command ? resolveRequestedToolName(command, requested) : null;
    if (resolved) {
      name = resolved;
      nameFromTag = false;
    }
  }

  if (!name && paramObj && schemaMap && schemaMap.size > 0) {
    const extractedKeys = Object.keys(paramObj);
    if (extractedKeys.length > 0) {
      const candidates = [];
      for (const [toolName, schemaKeys] of schemaMap) {
        if (schemaKeys.size > 0 && extractedKeys.every((k) => schemaKeys.has(k))) {
          candidates.push(toolName);
        }
      }
      if (candidates.length === 1) {
        name = candidates[0];
        nameFromTag = false;
      }
    }
  }

  if (!name) return null;

  let argsValue;
  if (argsChild) {
    argsValue = parseLooseJsonObject(argsChild) ?? argsChild;
  } else if (paramObj) {
    argsValue = paramObj;
  } else if (json) {
    if (json.arguments !== undefined) argsValue = json.arguments;
    else if (json.params !== undefined) argsValue = json.params;
    else if (nameFromTag) {
      argsValue = json;
    } else {
      const { name: _n, type: _t, id: _i, command: _c, arguments: _a, params: _p, ...rest } = json;
      argsValue = rest;
    }
  } else {
    argsValue = {};
  }

  return { name, arguments: toArgumentsString(argsValue) };
}


const DSML_PIPE = "[｜|]";
const DSML_MARK = `${DSML_PIPE}{2}DSML${DSML_PIPE}{2}`;

function dsmlTagSource(kind) {
  return `(?:</?${DSML_MARK}\\s*${kind}\\b([^>]*)>|<${DSML_MARK}\\s*/\\s*${kind}\\s*>)`;
}

function hasDsmlTags(text) {
  return new RegExp(`</?${DSML_MARK}\\s*(?:calls|invoke|parameter)\\b`, "i").test(text);
}

const DSML_ANY_TAG_RE = new RegExp(
  `</?${DSML_MARK}\\s*(?:calls|invoke|parameter)\\b[^>]*>|<${DSML_MARK}\\s*/\\s*(?:calls|invoke|parameter)\\s*>`,
  "gi"
);

function collectDsmlTags(source, kind, base) {
  const out = [];
  const re = new RegExp(dsmlTagSource(kind), "gi");
  let m = null;
  while ((m = re.exec(source)) !== null) {
    out.push({ start: base + m.index, end: base + re.lastIndex, attrs: m[1] ?? "" });
  }
  return out;
}

function buildDsmlCall(open, close, text, textEnd, requested) {
  const rawName = getAttr(open.attrs, "name");
  if (!rawName) return null;
  const innerEnd = close ? close.start : textEnd;
  const inner = text.slice(open.end, innerEnd);
  const ptags = collectDsmlTags(inner, "parameter", open.end);
  const args = {};
  let consumedEnd = open.end;
  for (let k = 0; k < ptags.length; k += 1) {
    const pOpen = ptags[k];
    const pName = getAttr(pOpen.attrs, "name");
    if (!pName) continue;
    const pClose = ptags[k + 1];
    const rawBody = text.slice(pOpen.end, pClose ? pClose.start : innerEnd).trim();
    args[pName] = rawBody !== "" ? rawBody : (getAttr(pOpen.attrs, "content") ?? "");
    if (pClose) consumedEnd = pClose.end;
    else consumedEnd = innerEnd;
  }
  if (!Object.values(args).some((v) => v !== "")) return null;
  const name = resolveRequestedToolName(rawName, requested) ?? rawName;
  return { start: open.start, end: close ? close.end : consumedEnd, name, args };
}

function parseDsmlBlocks(text, requested) {
  const out = [];
  const strip = [];
  const callsRe = new RegExp(
    `<${DSML_MARK}\\s*calls\\s*>([\\s\\S]*?)(?:</${DSML_MARK}\\s*calls\\s*>|<${DSML_MARK}\\s*/\\s*calls\\s*>)`,
    "gi"
  );
  const closeRe = new RegExp(
    `(?:</${DSML_MARK}\\s*calls\\s*>|<${DSML_MARK}\\s*/\\s*calls\\s*>)\\s*$`,
    "i"
  );
  const envelopeRanges = [];
  let cm = null;
  while ((cm = callsRe.exec(text)) !== null) {
    const envelope = { start: cm.index, end: callsRe.lastIndex };
    envelopeRanges.push(envelope);
    const body = cm[1];
    const bodyBase = cm.index + cm[0].indexOf(body);
    const closeM = closeRe.exec(cm[0]);
    strip.push({ start: cm.index, end: bodyBase });
    strip.push({
      start: cm.index + (closeM ? closeM.index : cm[0].length),
      end: cm.index + cm[0].length,
    });
    const tags = collectDsmlTags(body, "invoke", bodyBase);
    for (let i = 0; i < tags.length; i += 1) {
      if (!getAttr(tags[i].attrs, "name")) continue;
      const call = buildDsmlCall(tags[i], tags[i + 1], text, bodyBase + body.length, requested);
      if (call) out.push(call);
      if (tags[i + 1]) i += 1;
    }
  }
  const rootTags = collectDsmlTags(text, "invoke", 0).filter(
    (t) => !envelopeRanges.some((r) => t.start >= r.start && t.end <= r.end)
  );
  for (let i = 0; i < rootTags.length; i += 1) {
    if (!getAttr(rootTags[i].attrs, "name")) continue;
    const call = buildDsmlCall(rootTags[i], rootTags[i + 1], text, text.length, requested);
    if (call) out.push(call);
    if (rootTags[i + 1]) i += 1;
  }
  return { calls: out.sort((a, b) => a.start - b.start), strip };
}

const DSML_INVOKE_OPEN_RE = /<[｜|]{1,2}DSML[｜|]{1,2}\s+(calls|invoke|parameter)([^>]*)>/gi;
const DSML_INVOKE_CLOSE_RE = /<\/[｜|]{1,2}DSML[｜|]{1,2}\s+(calls|invoke|parameter)\s*>/gi;

function normalizeDsmlInvokeMarkup(text) {
  if (!text.includes("DSML")) return text;

  const withOpens = text.replace(DSML_INVOKE_OPEN_RE, (_full, word, attrs) => {
    const tag = word.toLowerCase();
    if (tag === "calls") return "";
    const name = getAttr(attrs, "name");
    const nameAttr = name !== null ? ` name="${name}"` : "";
    return tag === "invoke" ? `<tool${nameAttr}>` : `<parameter${nameAttr}>`;
  });

  return withOpens.replace(DSML_INVOKE_CLOSE_RE, (_full, word) => {
    const tag = word.toLowerCase();
    if (tag === "calls") return "";
    return tag === "invoke" ? "</tool>" : "</parameter>";
  });
}

function normalizeDeepSeekMarkup(text) {
  text = normalizeDsmlInvokeMarkup(text);

  if (
    /[｜|]{1,2}DSML[｜|]{1,2}/i.test(text) ||
    /<parameter\b/i.test(text) ||
    /<\/(?:parameter|invoke|arguments|calls|tool_calls|function_calls)>/i.test(text) ||
    text.includes("This response is AI-generated, for reference only.")
  ) {
    text = text.replace(/\s*This response is AI-generated, for reference only\.\s*$/i, "");
    text = text
      .replace(/<\/?(?:[｜|]{1,2})DSML(?:[｜|]{1,2})\s*(?:calls|tool_calls|function_calls)>/gi, "")
      .replace(/<(\/?)(?:(?:[｜|]{1,2})DSML(?:[｜|]{1,2})\s*)?invoke\b/gi, "<$1tool")
      .replace(/<(\/?)(?:(?:[｜|]{1,2})DSML(?:[｜|]{1,2})\s*)?parameter\b/gi, "<$1parameter")
      .replace(/(}\s*)<\/(?:parameter|invoke|calls|tool_calls|function_calls)>/gi, "$1");

    if (/<parameter\b/i.test(text) && !/<tool\b/i.test(text)) {
      text = text.replace(/((?:<parameter\b[\s\S]*?<\/parameter>\s*)+)/gi, "<tool>$1</tool>");
    }
  }
  return text;
}

const DSML_INVOKE_RE =
  /<(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))invoke\b([^>]*)>([\s\S]*?)<\/(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))invoke\s*>/gi;
const DSML_PARAMETER_RE =
  /<(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))parameter\b([^>]*)>([\s\S]*?)(?:<\/(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))parameter\s*>|<(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))parameter\s*>)/gi;
const DSML_TOKEN_RE =
  /<(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))(?:calls|call|invoke|parameter)\b[^>]*>[^]*?<\/(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))(?:calls|call|invoke|parameter)\s*>/i;

const NATIVE_TOOL_CALL_TOKEN_RE =
  /(?:<\|tool_call_begin\|>|<｜tool▁call▁begin｜>)[\s\n]*([^<\s]+)[\s\n]*(?:<\|tool_call_argument_begin\|>|<｜tool▁call▁argument▁begin｜>)([\s\S]*?)(?:<\|tool_call_argument_end\|>|<｜tool▁call▁argument▁end｜>)[\s\n]*(?:<\|tool_call_end\|>|<｜tool▁call▁end｜>)/g;

function collectNativeToolCallTokens(text, idSeed, requested, requestedTools, calls, ranges) {
  NATIVE_TOOL_CALL_TOKEN_RE.lastIndex = 0;
  let nativeMatch = null;
  while ((nativeMatch = NATIVE_TOOL_CALL_TOKEN_RE.exec(text)) !== null) {
    const resolved = resolveRequestedToolName(nativeMatch[1], requested);
    const parsed = parseJsonOrNull(nativeMatch[2].trim());
    if (!resolved || !parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const normalized = normalizeDeepSeekNativeArguments(parsed, resolved, requestedTools);
    calls.push({
      id: `${idSeed}_${calls.length}`,
      type: "function",
      function: { name: resolved, arguments: JSON.stringify(normalized) },
    });
    ranges.push({ start: nativeMatch.index, end: nativeMatch.index + nativeMatch[0].length });
  }
}

function parseJsonOrNull(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function collectDsmlInvokeParameters(body) {
  const args = {};
  let found = false;
  DSML_PARAMETER_RE.lastIndex = 0;
  let parameterMatch = null;
  while ((parameterMatch = DSML_PARAMETER_RE.exec(body)) !== null) {
    const parameterName = getAttr(parameterMatch[1] || "", "name");
    if (!parameterName) continue;
    const raw = parameterMatch[2].trim();
    args[parameterName] = parseJsonOrNull(raw) ?? raw;
    found = true;
  }
  return { args, found };
}

function collectDsmlInvokeCalls(text, idSeed, requested, requestedTools, calls, ranges) {
  DSML_INVOKE_RE.lastIndex = 0;
  let match = null;
  while ((match = DSML_INVOKE_RE.exec(text)) !== null) {
    const name = getAttr(match[1] || "", "name");
    const resolved = name ? resolveRequestedToolName(name, requested) : null;
    if (!resolved) continue;
    const { args, found } = collectDsmlInvokeParameters(match[2]);
    if (!found && match[2].trim()) continue;
    const normalized = normalizeDeepSeekNativeArguments(args, resolved, requestedTools);
    calls.push({
      id: `${idSeed}_${calls.length}`,
      type: "function",
      function: { name: resolved, arguments: JSON.stringify(normalized) },
    });
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
}

function extendRangesForDsmlWrapper(text, ranges) {
  const wrapperRe =
    /<(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))calls\s*>[\s\S]*?<\/(?:(?:\|DSML\|)|(?:｜｜DSML｜｜))calls\s*>/gi;
  let wrapper = null;
  while ((wrapper = wrapperRe.exec(text)) !== null) {
    const start = wrapper.index;
    const end = start + wrapper[0].length;
    if (ranges.some((range) => range.start >= start && range.end <= end))
      ranges.push({ start, end });
  }
}

function parseNativeDeepSeekCalls(text, idSeed, requestedTools) {
  const requested = getRequestedToolNames(requestedTools);
  const calls = [];
  const ranges = [];
  collectNativeToolCallTokens(text, idSeed, requested, requestedTools, calls, ranges);
  collectDsmlInvokeCalls(text, idSeed, requested, requestedTools, calls, ranges);
  if (calls.length > 0) extendRangesForDsmlWrapper(text, ranges);
  const recognized =
    DSML_TOKEN_RE.test(text) || /<(?:(?:\|tool_call_)|(?:｜tool▁call▁))/.test(text);
  if (calls.length === 0) return { content: text, toolCalls: null, recognized };
  return { content: stripRanges(text, ranges), toolCalls: calls, recognized };
}

function normalizeDeepSeekNativeArguments(args, name, tools) {
  const tool = Array.isArray(tools)
    ? tools.find((t) => t?.function?.name === name)
    : undefined;
  const properties = tool?.function?.parameters?.properties;
  if (!properties || typeof properties !== "object") return args;
  for (const [key, value] of Object.entries(args)) {
    if (properties[key]?.type === "string" && typeof value !== "string")
      args[key] = JSON.stringify(value);
  }
  return args;
}


export function parseDeepSeekToolCalls(text, idSeed = "call", requestedTools) {
  if (typeof text !== "string" || text.length === 0) {
    return { content: text ?? "", toolCalls: null };
  }

  text = text.replace(/\s*This response is AI-generated, for reference only\.\s*$/i, "");

  const requested = getRequestedToolNames(requestedTools);
  const dsmlParsed = hasDsmlTags(text) ? parseDsmlBlocks(text, requested) : null;
  const dsml = dsmlParsed && dsmlParsed.calls.length > 0 ? dsmlParsed : null;
  if (!dsml) {
    const hasTagBlock = /<tool\b|<tool:/.test(text);
    const claims = (r) => (r.toolCalls?.length ?? 0) > 0 || !hasTagBlock;

    const forkDsml = parseFullWidthDsmlCalls(text, idSeed, requestedTools);
    if (forkDsml.recognized && claims(forkDsml))
      return finalizeParsedToolCalls(text, forkDsml, requestedTools);

    const native = parseNativeDeepSeekCalls(text, idSeed, requestedTools);
    if (native.recognized && claims(native))
      return finalizeParsedToolCalls(text, native, requestedTools);
    text = normalizeDeepSeekMarkup(text);
  }

  const tokens = tokenizeToolTags(text);
  if (tokens.length === 0 && !dsml) {
    return finalizeParsedToolCalls(
      text,
      parseToolCallsFromText(text, idSeed, requestedTools),
      requestedTools
    );
  }

  const schemaMap = buildSchemaParamMap(requestedTools);
  const blocks = pairToolBlocks(tokens, text.length);

  const isLeaf = (b) =>
    !blocks.some((o) => o !== b && o.open.start >= b.innerStart && o.close.end <= b.innerEnd);

  const found = [];
  const nonce = getToolNonce(requestedTools);

  for (const block of blocks.filter(isLeaf).sort((a, b) => a.open.start - b.open.start)) {
    const tagName =
      block.open.suffix ||
      getAttr(block.open.attrs, "name") ||
      getAttr(block.open.attrs, "id") ||
      "";
    const inner = text.slice(block.innerStart, block.innerEnd).replace(DSML_ANY_TAG_RE, "");
    const call = extractCall(tagName, inner, requested, schemaMap);
    if (!call) continue;

    if (nonce) {
      const parsed = parseLooseJsonObject(inner);
      if (
        parsed &&
        typeof parsed.name === "string" &&
        parsed._nonce !== undefined &&
        parsed._nonce !== nonce
      )
        continue;
    }

    found.push({
      start: block.open.start,
      end: block.close.end,
      call,
    });
  }

  let dsmlStrip = [];
  if (dsml) {
    dsmlStrip = dsml.strip;
    for (const d of dsml.calls) {
      found.push({
        start: d.start,
        end: d.end,
        call: { name: d.name, arguments: toArgumentsString(d.args) },
      });
    }
  }

  if (found.length === 0) {
    return { content: text, toolCalls: null };
  }

  found.sort((a, b) => a.start - b.start);
  const toolCalls = [];
  const acceptedRanges = [];
  for (const f of found) {
    toolCalls.push({
      id: `${idSeed}_${toolCalls.length}`,
      type: "function",
      function: { name: f.call.name, arguments: f.call.arguments },
    });
    acceptedRanges.push({ start: f.start, end: f.end });
  }

  const within = (tok) => acceptedRanges.some((r) => tok.start >= r.start && tok.end <= r.end);
  const ranges = [
    ...acceptedRanges,
    ...dsmlStrip,
    ...tokens.filter((t) => !within(t)).map((t) => ({ start: t.start, end: t.end })),
  ];

  let content = stripRanges(text, ranges);
  if (toolCalls.length > 0) {
    content = content
      .replace(/<parameter\b[^>]*>[\s\S]*?(?:<\/parameter>|$)/gi, "")
      .replace(/<\/?(?:parameter|invoke|tool|calls|tool_calls|function_calls)\b[^>]*>/gi, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return finalizeBoundCalls(text, { content, toolCalls }, requestedTools);
}

function extractFullWidthDsmlArgs(body) {
  const args = {};
  const paramRe =
    /<(?:｜｜DSML｜｜|\|DSML\|)\s*parameter\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)(?:<\/?(?:｜｜DSML｜｜|\|DSML\|)\s*parameter\s*>|(?=<(?:｜｜DSML｜｜|\|DSML\|)\s*parameter\s+name=|<\/(?:｜｜DSML｜｜|\|DSML\|)\s*invoke\s*>))/g;
  let param = null;
  while ((param = paramRe.exec(body)) !== null) {
    const raw = param[2].trim();
    args[param[1]] = parseJsonOrNull(raw) ?? raw;
  }
  if (Object.keys(args).length > 0) return args;

  const parsed = parseJsonOrNull(body.trim() || "{}");
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) Object.assign(args, parsed);
  return args;
}

function parseFullWidthDsmlCalls(text, idSeed, requestedTools) {
  const marker = /<(?:(?:｜｜DSML｜｜)|(?:\|DSML\|))/;
  if (!marker.test(text)) return { content: text, toolCalls: null, recognized: false };

  const requested = getRequestedToolNames(requestedTools);
  const nonce = getToolNonce(requestedTools);
  const calls = [];
  const ranges = [];
  const invokeRe =
    /<(?<dsml>｜｜DSML｜｜|\|DSML\|)\s*invoke\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/\k<dsml>\s*invoke\s*>/g;
  let match = null;
  let sawInvokeTag = false;
  let rejectedInvoke = false;
  while ((match = invokeRe.exec(text)) !== null) {
    sawInvokeTag = true;
    const resolvedName = resolveRequestedToolName(match[2], requested);
    if (!nonce || !resolvedName) {
      rejectedInvoke = true;
      continue;
    }
    const parsedArgs = extractFullWidthDsmlArgs(match[3]);
    const nestedArgs = asRecord(parsedArgs.arguments);
    const emittedNonce = parsedArgs._nonce ?? nestedArgs?._nonce;
    if (emittedNonce !== nonce) {
      rejectedInvoke = true;
      continue;
    }
    let args;
    if (nestedArgs) {
      const { _nonce: _boundNonce, ...rest } = nestedArgs;
      args = rest;
    } else {
      const { _nonce: _boundNonce, name: _redundantName, ...rest } = parsedArgs;
      args = rest;
    }
    if (!validateToolArguments(requestedTools, resolvedName, args)) {
      rejectedInvoke = true;
      continue;
    }
    calls.push({
      id: `${idSeed}_${calls.length}`,
      type: "function",
      function: { name: resolvedName, arguments: JSON.stringify(args) },
    });
    ranges.push({ start: match.index, end: invokeRe.lastIndex });
  }

  if (rejectedInvoke || calls.length === 0) {
    return { content: text, toolCalls: null, recognized: sawInvokeTag };
  }

  const callsEnvelope = /<\/?(?:｜｜DSML｜｜|\|DSML\|)\s*calls\s*>/g;
  let envelope = null;
  while ((envelope = callsEnvelope.exec(text)) !== null) {
    ranges.push({ start: envelope.index, end: callsEnvelope.lastIndex });
  }
  return { content: stripRanges(text, ranges), toolCalls: calls, recognized: true };
}
