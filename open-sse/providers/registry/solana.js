const BASE_URL = process.env.SOLANA2API_BASE_URL
  || "http://127.0.0.1:18620/v1/chat/completions";

// solana2api can gain or lose models at any time, so the catalog is read
// live from its OpenAI-style /v1/models instead of trusting this static list.
const MODELS_URL = BASE_URL.replace(/\/v1\/chat\/completions\/?$/, "/v1/models");

export default {
  id: "solana",
  priority: 45,
  hasFree: true,
  alias: "sol",
  uiAlias: "sol",
  display: {
    name: "Solana AI",
    icon: "bolt",
    color: "#14F195",
    textIcon: "SOL",
  },
  category: "free",
  noAuth: true,
  transport: {
    baseUrl: BASE_URL,
    format: "openai",
    noAuth: true,
    timeoutMs: 150000,
    retry: { 429: { attempts: 5, delayMs: 2500 }, 503: { attempts: 2, delayMs: 4000 } },
  },
  models: [
    { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
    { id: "solana", name: "Solana (DeepSeek V4.1 Flash)" },
    { id: "gpt-oss-120b", name: "GPT-OSS 120B" },
    { id: "deepseek/deepseek-v4.1-flash:encrypted", name: "DeepSeek V4.1 Flash (Encrypted)" },
  ],
  passthroughModels: true,
  modelsFetcher: { url: MODELS_URL, type: "openai" },
};
