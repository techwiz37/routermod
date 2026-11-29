
import { BaseExecutor } from "./base.js";
import { SSE_DONE, SSE_HEADERS_NO_BUFFER } from "../utils/sseConstants.js";
import { isMissingBrowserExecutable, resolveSystemChromeExecutable, launchChromiumWithFallback } from "./browserExecutableCheck.js";
import { loadRuntimeDep } from "../services/lazyRuntime.js";
import { normalizeGeminiCookieInput } from "../utils/geminiCookies.js";
import { toPlaywrightCookies } from "../utils/webCookieAuth.js";
import { prepareToolMessages } from "../translator/webTools.js";
import { buildToolModeResponse } from "./chatgptWebTools.js";
import {
  checkGeminiWebUnsupportedControls,
  GEMINI_WEB_UNSUPPORTED_CONTROL_CODE,
  isForcingToolChoice,
  requestsThinkingBudget,
} from "./gemini-web/capabilities.js";
import {
  describeModeSelectionFailure,
  selectGeminiExtendedThinking,
  selectGeminiModel,
} from "./gemini-web/modeSelection.js";
import { readReplyState, waitForGeminiReply } from "./gemini-web/domCapture.js";
import { buildImagePrompt, waitForGeminiImage } from "./gemini-web/imageGen.js";


const GEMINI_URL = "https://gemini.google.com/app";
const DEFAULT_MODEL_ID = "gemini-2.5-pro";

export { isMissingBrowserExecutable } from "./browserExecutableCheck.js";

const GEMINI_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";


async function launchGeminiChromium(options) {
  const { chromium } = await loadRuntimeDep("playwright-core");
  const executablePath = resolveSystemChromeExecutable();
  return launchChromiumWithFallback(chromium, { ...options, ...(executablePath ? { executablePath } : {}) });
}

function formatChatCompletion(content, model, finishReason = "stop") {
  return {
    id: `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finishReason, logprobs: null }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

function formatStreamChunk(content, model, finishReason = null) {
  return {
    id: `chatcmpl-${Date.now()}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: content ? { content } : {}, finish_reason: finishReason }],
  };
}

export function buildGeminiPrompt(messages) {
  const textMessages = messages.filter(
    (m) => typeof m.content === "string" && m.content.trim().length > 0
  );

  const userMessages = textMessages.filter((m) => m.role === "user");
  const lastUser = userMessages[userMessages.length - 1];
  const lastUserContent = lastUser?.content ?? "";
  const lastUserIdx = lastUser ? textMessages.lastIndexOf(lastUser) : -1;

  const priorTurns = textMessages.filter(
    (m, i) => i < lastUserIdx && (m.role === "user" || m.role === "assistant")
  );

  const systemText = textMessages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  if (priorTurns.length === 0 && !systemText) return lastUserContent;

  if (priorTurns.length === 0) return `System:\n${systemText}\n\n${lastUserContent}`;

  const historyLines = priorTurns.map(
    (m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.content}`
  );

  const parts = [];
  if (systemText) parts.push(`System:\n${systemText}`);
  parts.push(`Previous conversation:\n${historyLines.join("\n\n")}`);
  parts.push(`Current user message:\n${lastUserContent}`);
  return parts.join("\n\n");
}

export function buildGeminiToolPrompt(effectiveMessages) {
  const toolPrompt = effectiveMessages
    .filter((m) => m.role === "system" && typeof m.content === "string")
    .map((m) => m.content)
    .join("\n\n");
  const lastUserIdx = effectiveMessages.map((m) => m.role).lastIndexOf("user");
  const lastUserMsg = lastUserIdx >= 0 ? effectiveMessages[lastUserIdx] : undefined;
  const userText = typeof lastUserMsg?.content === "string" ? lastUserMsg.content : "";

  const prior = [];
  for (const [index, m] of effectiveMessages.entries()) {
    if (index === lastUserIdx) continue;
    if (typeof m.content === "string" && m.content.trim()) {
      if (m.role === "user") prior.push(`User: ${m.content}`);
      else if (m.role === "assistant") prior.push(`Assistant: ${m.content}`);
      else if (m.role === "tool") {
        const id = typeof m.tool_call_id === "string" ? m.tool_call_id : "";
        prior.push(id ? `Tool result [${id}]: ${m.content}` : `Tool result: ${m.content}`);
      }
    }
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    for (const call of calls) {
      const name = typeof call.function?.name === "string" ? call.function.name : "tool";
      const args = typeof call.function?.arguments === "string" ? call.function.arguments : "{}";
      const id = typeof call.id === "string" ? ` [${call.id}]` : "";
      prior.push(`Assistant requested tool${id}: ${name}(${args})`);
    }
  }

  if (prior.length === 0) return toolPrompt ? `${toolPrompt}\n\n${userText}` : userText;

  const parts = [];
  if (toolPrompt) parts.push(toolPrompt);
  parts.push(`Previous conversation:\n${prior.join("\n\n")}`);
  parts.push(`Current user message:\n${userText}`);
  return parts.join("\n\n");
}

export async function buildGeminiToolResponse(responseText, requestedTools, stream, model, cid, created) {
  const bufferedJson = new Response(JSON.stringify(formatChatCompletion(responseText, model)), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
  return buildToolModeResponse(bufferedJson, requestedTools, stream, {
    cid,
    created,
    model,
    idSeed: "gwe",
  });
}

const GEMINI_APP_ERROR_TEXT =
  /something went wrong|try again later|unusual traffic|verify you are human/i;
const GEMINI_QUOTA_TEXT =
  /used all of your requests|quota will reset|quota exceeded|reached your limit/i;

function watchGeminiQuota(page) {
  let quota = null;
  const onResponse = (res) => {
    if (quota || !/\/BardChatUi\/data\/batchexecute/.test(res.url())) return;
    void res
      .text()
      .then((text) => {
        if (!GEMINI_QUOTA_TEXT.test(text)) return;
        quota = "Gemini says this account is out of quota: \"You've used all of your requests for this feature\" — wait for the reset, or add another account";
      })
      .catch(() => {});
  };
  page.on("response", onResponse);
  return () => quota;
}

async function geminiAppBlocker(page, readQuota = () => null) {
  const composer = await page.locator(".ql-editor, [contenteditable='true']").count();
  if (composer > 0) return null;
  const quota = readQuota();
  if (quota) return quota;
  const text = await page.evaluate(() => document.body?.innerText?.slice(0, 2000) ?? "").catch(() => "");
  if (GEMINI_APP_ERROR_TEXT.test(text)) {
    return "Gemini refused the request (\"Something went wrong\") — the Google account cannot open Gemini. Sign in again, or enable Gemini Apps Activity for the account";
  }
  const url = page.url();
  const marketing = /chat with gemini/i.test(text) || !/\/app(\/|$|\?)/.test(url);
  if (marketing) {
    for (let i = 0; i < 12; i++) {
      const late = readQuota();
      if (late) return late;
      await page.waitForTimeout(400);
    }
    return "Gemini did not open a chat session — open dashboard/providers/gemini-web, click Login via Browser and sign in to Google again (the account may also need Gemini Apps Activity enabled)";
  }
  return null;
}

async function openGeminiApp(page) {
  const readQuota = watchGeminiQuota(page);
  await page.goto(GEMINI_URL, { waitUntil: "domcontentloaded", timeout: 20000 });
  return readQuota;
}

async function waitForGeminiComposer(page, readQuota = () => null, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const composer = await page.locator(".ql-editor, [contenteditable='true']").count();
    if (composer > 0) {
      return page.waitForSelector(".ql-editor, [contenteditable='true']", { timeout: 5000 });
    }
    const blocker = await geminiAppBlocker(page, readQuota);
    if (blocker) throw new Error(blocker);
    await page.waitForTimeout(400);
  }
  const quota = readQuota();
  if (quota) throw new Error(quota);
  const url = page.url();
  throw new Error(`Gemini composer did not appear within ${Math.round(timeout / 1000)}s (final URL: ${url})`);
}

function parseCookies(raw) {
  return raw
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const eqIdx = part.indexOf("=");
      if (eqIdx === -1) return null;
      const name = part.substring(0, eqIdx).trim();
      const value = part.substring(eqIdx + 1).trim();
      if (!name || !value) return null;
      const lowerName = name.toLowerCase();
      if (
        ["path", "domain", "expires", "max-age", "secure", "httponly", "samesite"].includes(
          lowerName
        )
      ) {
        return null;
      }
      return { name, value };
    })
    .filter(Boolean);
}

function readCredentialString(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : "";
}

function readProviderSpecificString(providerSpecificData, keys) {
  if (
    !providerSpecificData ||
    typeof providerSpecificData !== "object" ||
    Array.isArray(providerSpecificData)
  ) {
    return "";
  }
  for (const key of keys) {
    const value = readCredentialString(providerSpecificData[key]);
    if (value) return value;
  }
  return "";
}

function resolveGeminiWebCookie(credentials) {
  const directCookie =
    readCredentialString(credentials?.apiKey) ||
    readCredentialString(credentials?.cookie);
  if (directCookie) return normalizeGeminiCookieInput(directCookie);

  const providerSpecificData = credentials?.providerSpecificData;
  const cookie = readProviderSpecificString(providerSpecificData, ["cookie"]);
  if (cookie) return normalizeGeminiCookieInput(cookie);

  const psid = readProviderSpecificString(providerSpecificData, ["__Secure-1PSID"]);
  const psidts = readProviderSpecificString(providerSpecificData, ["__Secure-1PSIDTS"]);
  return [
    psid ? normalizeGeminiCookieInput(psid, "__Secure-1PSID") : "",
    psidts ? normalizeGeminiCookieInput(psidts, "__Secure-1PSIDTS") : "",
  ]
    .filter(Boolean)
    .join("; ");
}

function errorResponse(status, error, extraHeaders = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}


export class GeminiWebExecutor extends BaseExecutor {
  constructor() {
    super("gemini-web", { id: "gemini-web", baseUrl: GEMINI_URL });
  }

  async testConnection(credentials) {
    try {
      const cookie = resolveGeminiWebCookie(credentials);
      if (!cookie) return false;
      const pairs = parseCookies(cookie);
      return pairs.some((p) => p.value.length > 0);
    } catch {
      return false;
    }
  }

  async execute({ model, body, stream, credentials, signal, log }) {
    const requestBody = body || {};

    const requestedTools = requestBody.tools;
    const requestedFunctions = requestBody.functions;
    if (requestedTools != null && (!Array.isArray(requestedTools) || requestedTools.length > 0)) {
      return {
        response: errorResponse(400, "Gemini Web does not support OpenAI function tools"),
        url: GEMINI_URL,
        headers: {},
        transformedBody: body,
      };
    }
    if (requestedFunctions != null && (!Array.isArray(requestedFunctions) || requestedFunctions.length > 0)) {
      return {
        response: errorResponse(400, "Gemini Web does not support legacy function tools"),
        url: GEMINI_URL,
        headers: {},
        transformedBody: body,
      };
    }

    const wantsExtendedThinking = requestsThinkingBudget(requestBody.reasoning_effort);

    const cookie = resolveGeminiWebCookie(credentials);
    if (!cookie) {
      return {
        response: errorResponse(401, "Missing Gemini cookies"),
        url: GEMINI_URL,
        headers: {},
        transformedBody: body,
      };
    }

    const messages = requestBody.messages || [];

    const prompt = buildGeminiPrompt(messages);

    const hasUserMessage = messages.some(
      (m) => m.role === "user" && typeof m.content === "string" && m.content.trim().length > 0
    );

    if (!prompt || !hasUserMessage) {
      return {
        response: errorResponse(400, "No user message found"),
        url: GEMINI_URL,
        headers: {},
        transformedBody: body,
      };
    }

    const modelId = model || DEFAULT_MODEL_ID;

    let browser = null;
    let context = null;
    let abortBrowser = null;
    try {
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new Error("Request aborted");
      }
      const { acquireGeminiBrowser } = await import("./gemini-web/browserLease.js");
      browser = await acquireGeminiBrowser(launchGeminiChromium);
      const session = { context: null };
      abortBrowser = () => {
        void session.context?.close().catch(() => {});
      };
      signal?.addEventListener("abort", abortBrowser, { once: true });

      context = await browser.newContext({
        userAgent: GEMINI_USER_AGENT,
      });
      session.context = context;

      await context.addCookies(toPlaywrightCookies(cookie, ".google.com"));

      const page = await context.newPage();

      const readQuota = await openGeminiApp(page);
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new Error("Request aborted");
      }
      await waitForGeminiComposer(page, readQuota);

      if (model) {
        const modelSelection = await selectGeminiModel(page, modelId);
        if (!modelSelection.confirmed) {
          log?.warn?.(
            "GEMINI-WEB",
            `Rejected request: could not confirm Gemini UI mode for "${modelId}" (${modelSelection.reason})`
          );
          return {
            response: errorResponse(
              400,
              {
                message: describeModeSelectionFailure(modelId, modelSelection.reason),
                type: "invalid_request_error",
                code: GEMINI_WEB_UNSUPPORTED_CONTROL_CODE,
              }
            ),
            url: GEMINI_URL,
            headers: {},
            transformedBody: body,
          };
        }
      }

      if (wantsExtendedThinking) {
        const thinkingSelection = await selectGeminiExtendedThinking(page);
        if (!thinkingSelection.confirmed) {
          log?.warn?.(
            "GEMINI-WEB",
            `Rejected request: could not confirm Extended Thinking is available (${thinkingSelection.reason})`
          );
          return {
            response: errorResponse(
              400,
              {
                message: describeModeSelectionFailure("Extended Thinking", thinkingSelection.reason),
                type: "invalid_request_error",
                code: GEMINI_WEB_UNSUPPORTED_CONTROL_CODE,
              }
            ),
            url: GEMINI_URL,
            headers: {},
            transformedBody: body,
          };
        }
      }

      const inputEl = await waitForGeminiComposer(page, readQuota);
      await inputEl.click();
      await page.keyboard.insertText(prompt);
      await page.waitForTimeout(300);
      await page.keyboard.press("Enter");

      const baseReply = await readReplyState(page);

      if (hasTools) {
        const responseText = await waitForGeminiReply({
          page,
          baseCount: baseReply.count,
          baseText: baseReply.lastText,
          signal,
        });
        const cid = `chatcmpl-gwe-${crypto.randomUUID().slice(0, 12)}`;
        const created = Math.floor(Date.now() / 1000);
        const toolResponse = await buildGeminiToolResponse(
          responseText,
          requestedTools,
          Boolean(stream),
          modelId,
          cid,
          created
        );
        return { response: toolResponse, url: GEMINI_URL, headers: {}, transformedBody: body };
      }

      if (stream) {
        const encoder = new TextEncoder();
        const streamPage = page;
        const streamContext = context;
        const streamBrowser = browser;
        context = null;
        browser = null;
        const readable = new ReadableStream(
          {
            async start(controller) {
              try {
                await waitForGeminiReply({
                  page: streamPage,
                  baseCount: baseReply.count,
                  baseText: baseReply.lastText,
                  signal,
                  onDelta: (delta) => {
                    controller.enqueue(
                      encoder.encode(`data: ${JSON.stringify(formatStreamChunk(delta, modelId))}\n\n`)
                    );
                  },
                });
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify(formatStreamChunk("", modelId, "stop"))}\n\n`)
                );
                controller.enqueue(encoder.encode(SSE_DONE));
                controller.close();
              } catch (error) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ error: { message: error.message || "gemini-web stream failed" } })}\n\n`
                  )
                );
                controller.enqueue(encoder.encode(SSE_DONE));
                controller.close();
              } finally {
                await streamPage.close().catch(() => {});
                await streamContext.close().catch(() => {});
                const { releaseGeminiBrowser } = await import("./gemini-web/browserLease.js");
                await releaseGeminiBrowser(streamBrowser);
              }
            },
          },
          { highWaterMark: 16384 }
        );
        return {
          response: new Response(readable, {
            status: 200,
            headers: { ...SSE_HEADERS_NO_BUFFER },
          }),
          url: GEMINI_URL,
          headers: {},
          transformedBody: body,
        };
      }

      const responseText = await waitForGeminiReply({
        page,
        baseCount: baseReply.count,
        baseText: baseReply.lastText,
        signal,
      });
      return {
        response: new Response(JSON.stringify(formatChatCompletion(responseText, modelId)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
        url: GEMINI_URL,
        headers: {},
        transformedBody: body,
      };
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : "Unknown error";
      if (isMissingBrowserExecutable(rawMessage)) {
        return {
          response: errorResponse(
            503,
            "Gemini Web needs a Chrome/Chromium binary. Install Google Chrome, set NINEROUTER_BROWSER_BIN " +
              "or CHROME_PATH to an existing Chrome, or run `npx playwright-core install chromium`."
          ),
          url: GEMINI_URL,
          headers: {},
          transformedBody: body,
        };
      }
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" ||
          rawMessage.includes("waitForSelector") ||
          rawMessage.includes("Timeout") ||
          rawMessage.includes("actionability") ||
          rawMessage.includes("interception"))
      ) {
        return {
          response: errorResponse(400, rawMessage),
          url: GEMINI_URL,
          headers: {},
          transformedBody: body,
        };
      }
      return {
        response: errorResponse(500, rawMessage),
        url: GEMINI_URL,
        headers: {},
        transformedBody: body,
      };
    } finally {
      if (abortBrowser) signal?.removeEventListener("abort", abortBrowser);
      try {
        await context?.close();
      } catch {
      }
      if (browser) {
        const { releaseGeminiBrowser } = await import("./gemini-web/browserLease.js");
        await releaseGeminiBrowser(browser);
      }
    }
  }

  async generateMedia({ prompt, n = 1, size, credentials, signal, log }) {
    if (!prompt) throw new Error("prompt is required for image generation");
    const cookie = resolveGeminiWebCookie(credentials);
    if (!cookie) throw new Error("Missing Gemini cookies");

    const results = [];
    for (let i = 0; i < Math.max(1, n); i++) {
      let browser = null;
      let context = null;
      try {
        const { acquireGeminiBrowser } = await import("./gemini-web/browserLease.js");
        browser = await acquireGeminiBrowser(launchGeminiChromium);
        context = await browser.newContext({ userAgent: GEMINI_USER_AGENT });
        await context.addCookies(toPlaywrightCookies(cookie, ".google.com"));
        const page = await context.newPage();
        const readQuota = await openGeminiApp(page);
        const inputEl = await waitForGeminiComposer(page, readQuota);
        await inputEl.click();
        await page.keyboard.insertText(buildImagePrompt(prompt, size));
        await page.waitForTimeout(300);
        await page.keyboard.press("Enter");
        const media = await waitForGeminiImage(page, { signal });
        results.push(media);
      } finally {
        try {
          await context?.close();
        } catch {
        }
        if (browser) {
          const { releaseGeminiBrowser } = await import("./gemini-web/browserLease.js");
          await releaseGeminiBrowser(browser);
        }
      }
    }
    return results;
  }
}

export default GeminiWebExecutor;
