import { FORMATS } from "../formats.js";

const PLACEHOLDER_CURRENT = {
  vision: "[image omitted: model has no vision support]",
  audioInput: "[audio omitted: model has no audio support]",
  pdf: "[file omitted: model has no document support]",
};
const PLACEHOLDER_PREV = {
  vision: "[Previous image omitted from context.]",
  audioInput: "[Previous audio omitted from context.]",
  pdf: "[Previous file omitted from context.]",
};
const CAP_LABELS = {
  vision: "image input",
  audioInput: "audio input",
  pdf: "PDF/document input",
};
const ph = (cap, isLast) => (isLast ? PLACEHOLDER_CURRENT : PLACEHOLDER_PREV)[cap];

function capForMime(mime) {
  if (typeof mime !== "string") return null;
  if (mime.startsWith("image/")) return "vision";
  if (mime.startsWith("audio/")) return "audioInput";
  if (mime === "application/pdf") return "pdf";
  return null;
}

function capForOpenAIBlock(block) {
  const t = block?.type;
  if (t === "image_url" || t === "image") return "vision";
  if (t === "input_audio" || t === "audio_url") return "audioInput";
  if (t === "file") return "pdf";
  return null;
}

function capForClaudeBlock(block) {
  const t = block?.type;
  if (t === "image") return "vision";
  if (t === "document") return "pdf";
  return null;
}

function noteRemoved(removed, report) {
  if (!report || !removed?.size) return;
  for (const cap of removed) {
    const label = CAP_LABELS[cap] || cap;
    if (!report.includes(label)) report.push(label);
  }
}

function filterBlocks(blocks, capOf, caps, removed, isLast) {
  const out = [];
  for (const block of blocks) {
    const cap = capOf(block);
    if (cap && caps[cap] === false) { removed.add(cap); continue; }
    out.push(block);
  }
  for (const cap of removed) out.push({ type: "text", text: ph(cap, isLast) });
  return out;
}

function stripOpenAI(body, caps, report) {
  if (!Array.isArray(body.messages)) return false;
  const last = body.messages.length - 1;
  let changed = false;
  body.messages.forEach((msg, i) => {
    const removed = new Set();
    if (caps.vision === false) {
      if (Array.isArray(msg.images) && msg.images.length) {
        delete msg.images;
        removed.add("vision");
      }
      if (Array.isArray(msg.experimental_attachments)) {
        const before = msg.experimental_attachments.length;
        msg.experimental_attachments = msg.experimental_attachments.filter(
          (a) => !(a?.contentType?.startsWith("image/") || (typeof a?.url === "string" && a.url.startsWith("data:image/")))
        );
        if (msg.experimental_attachments.length !== before) removed.add("vision");
      }
      if (Array.isArray(msg.attachments)) {
        const before = msg.attachments.length;
        msg.attachments = msg.attachments.filter(
          (a) => !(a?.contentType?.startsWith("image/") || (typeof a?.url === "string" && a.url.startsWith("data:image/")))
        );
        if (msg.attachments.length !== before) removed.add("vision");
      }
    }
    if (Array.isArray(msg.content)) {
      msg.content = filterBlocks(msg.content, capForOpenAIBlock, caps, removed, i === last);
    }
    if (removed.size) {
      noteRemoved(removed, report);
      changed = true;
    }
  });
  return changed;
}

function stripClaude(body, caps, report) {
  if (!Array.isArray(body.messages)) return false;
  const last = body.messages.length - 1;
  let changed = false;
  body.messages.forEach((msg, i) => {
    if (!Array.isArray(msg.content)) return;
    const removed = new Set();
    msg.content = filterBlocks(msg.content, capForClaudeBlock, caps, removed, i === last);
    if (removed.size) {
      noteRemoved(removed, report);
      changed = true;
    }
  });
  return changed;
}

function stripResponses(body, caps, report) {
  if (!Array.isArray(body.input)) return false;
  const last = body.input.length - 1;
  let changed = false;
  body.input.forEach((item, i) => {
    if (!Array.isArray(item.content)) return;
    const removed = new Set();
    item.content = item.content.filter((b) => {
      const cap = b?.type === "input_image" ? "vision" : b?.type === "input_file" ? "pdf" : null;
      if (cap && caps[cap] === false) { removed.add(cap); return false; }
      return true;
    });
    for (const cap of removed) item.content.push({ type: "input_text", text: ph(cap, i === last) });
    if (removed.size) {
      noteRemoved(removed, report);
      changed = true;
    }
  });
  return changed;
}

function stripGeminiParts(contents, caps, report) {
  if (!Array.isArray(contents)) return false;
  const last = contents.length - 1;
  let changed = false;
  contents.forEach((c, i) => {
    if (!Array.isArray(c.parts)) return;
    const removed = new Set();
    c.parts = c.parts.filter((p) => {
      const mime = p?.inlineData?.mimeType || p?.fileData?.mimeType;
      const cap = capForMime(mime);
      if (cap && caps[cap] === false) { removed.add(cap); return false; }
      return true;
    });
    for (const cap of removed) c.parts.push({ text: ph(cap, i === last) });
    if (removed.size) {
      noteRemoved(removed, report);
      changed = true;
    }
  });
  return changed;
}

export function stripUnsupportedModalities(body, sourceFormat, caps, report) {
  if (!body || !caps) return false;
  if (caps.vision !== false && caps.audioInput !== false && caps.pdf !== false) return false;

  switch (sourceFormat) {
    case FORMATS.OPENAI:
    case FORMATS.OLLAMA:
    case FORMATS.KIRO:
    case FORMATS.CURSOR:
    case FORMATS.COMMANDCODE:
      return stripOpenAI(body, caps, report);
    case FORMATS.CLAUDE:
      return stripClaude(body, caps, report);
    case FORMATS.OPENAI_RESPONSES:
    case FORMATS.OPENAI_RESPONSE:
    case FORMATS.CODEX:
      return stripResponses(body, caps, report);
    case FORMATS.GEMINI:
    case FORMATS.GEMINI_CLI:
    case FORMATS.VERTEX:
      return stripGeminiParts(body.contents, caps, report);
    case FORMATS.ANTIGRAVITY:
      return stripGeminiParts(body?.request?.contents, caps, report);
    default:
      return stripOpenAI(body, caps, report);
  }
}
