import { OPENAI_BLOCK } from "../schema/index.js";

export function collapseTextParts(parts, opts = {}) {
  return parts.length === 1 && parts[0].type === OPENAI_BLOCK.TEXT
    && !(opts.preserveCacheControl && parts[0].cache_control) ? parts[0].text : parts;
}
