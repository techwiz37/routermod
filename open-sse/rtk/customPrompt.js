
import { injectSystemPrompt } from "./systemInject.js";

export function injectCustomPrompt(body, format, text) {
  if (typeof text !== "string" || !text.trim()) return false;
  injectSystemPrompt(body, format, text);
  return true;
}
