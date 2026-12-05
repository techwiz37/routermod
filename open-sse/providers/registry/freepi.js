const BASE_URL = process.env.FREEPI_BRIDGE_BASE_URL
  || "http://127.0.0.1:8787/v1/chat/completions";

const FREEPI_MODELS = [
  { id: "particle", name: "Particle-1 · Free Unlimited", free: true },
  { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
  { id: "glm-5.3-flash", name: "GLM 5.3 Flash · Free Unlimited", free: true },
  { id: "abliterated-large-flash", name: "Abliterated Large Flash" },
  { id: "abliterated-large-v2", name: "Abliterated Large V2" },
  { id: "deepseek-v4.1-flash-1017-ultrafast", name: "DeepSeek V4.1 Flash 600tps" },
  { id: "deepseek-v4.1-flash-abliterated", name: "DeepSeek V4.1 Flash Abliterated" },
  { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  { id: "gemini-4-neon", name: "Gemini 4 Neon" },
  { id: "gemma-4-uncensored", name: "Gemma 4 Uncensored" },
  { id: "glm-4.7-flash-heretic", name: "GLM 4.7 Flash Heretic" },
  { id: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
  { id: "gpt-oss-20b", name: "GPT-OSS 20B", free: true },
  { id: "hy4-flash", name: "Hy4 Flash", free: true },
  { id: "inkling-2-mini", name: "Inkling 2 Mini" },
  { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
  { id: "ling-3.0-flash", name: "Ling 3.0 Flash", free: true },
  { id: "ling-3.1-flash", name: "Ling 3.1 Flash", free: true },
  { id: "mimo-v2.6-flash", name: "MiMo V2.6 Flash (Xiaomi)" },
  { id: "qwen3.5-35b-darkbloom", name: "Qwen3.5 35B (Darkbloom)" },
  { id: "qwen3.6-plus-uncensored", name: "Qwen 3.6 Plus Uncensored" },
  { id: "qwen3.7-flash", name: "Qwen 3.7 Flash", free: true },
  { id: "solar-mini-4", name: "Solar Mini 4", free: true },
  { id: "solar-pro-4", name: "Solar Pro 4" },
  { id: "uncensored-1.2", name: "Uncensored 1.2" },
];

const FREEPI_MODELS_BY_ID = new Map(FREEPI_MODELS.map((model) => [model.id, model]));

export function mergeFreePiModels(liveModels) {
  if (!Array.isArray(liveModels)) return [];

  return liveModels.flatMap((entry) => {
    const model = typeof entry === "string" ? { id: entry } : entry;
    const id = model?.id || model?.model || model?.name;
    if (typeof id !== "string" || !id.trim()) return [];

    const staticModel = FREEPI_MODELS_BY_ID.get(id);
    const merged = {
      ...staticModel,
      ...model,
      id,
      name: model?.name || staticModel?.name || id,
    };
    const liveFreeFlag = ["free", "is_free", "isFree"]
      .find((key) => typeof model?.[key] === "boolean");
    if (liveFreeFlag) merged.free = model[liveFreeFlag];
    else if (staticModel?.free) merged.free = true;
    return [merged];
  });
}

export default {
  id: "freepi",
  priority: 44,
  hasFree: true,
  alias: "fr",
  uiAlias: "fr",
  display: {
    name: "FreePi",
    icon: "auto_awesome",
    color: "#7C5CFF",
    textIcon: "FP",
  },
  category: "oauth",
  hasOAuth: true,
  authModes: ["oauth"],
  transport: {
    baseUrl: BASE_URL,
    format: "openai",
    noAuth: true,
    // FreePi may temporarily return a blocked/busy response even when the
    // account and model are still usable. Retry the same request automatically
    // before exposing the failure to the client.
    retry: {
      429: { attempts: 8, delayMs: 3000 },
      403: { attempts: 5, delayMs: 2000 },
      408: { attempts: 5, delayMs: 2000 },
      500: { attempts: 5, delayMs: 2000 },
      502: { attempts: 5, delayMs: 2000 },
      503: { attempts: 8, delayMs: 3000 },
      504: { attempts: 5, delayMs: 3000 },
    },
  },
  models: FREEPI_MODELS,
  passthroughModels: true,
  modelsFetcher: {
    url: "http://127.0.0.1:8787/v1/models",
    type: "openai",
  },
  features: {
    usage: true,
  },
};
