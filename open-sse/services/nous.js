export const NOUS_INFERENCE_BASE_URL = "https://inference-api.nousresearch.com/v1";
export const NOUS_CHAT_COMPLETIONS_URL = `${NOUS_INFERENCE_BASE_URL}/chat/completions`;
export const NOUS_MODELS_URL = `${NOUS_INFERENCE_BASE_URL}/models`;
export const NOUS_PORTAL_BASE_URL = "https://portal.nousresearch.com";
export const NOUS_DEVICE_CODE_URL = `${NOUS_PORTAL_BASE_URL}/api/oauth/device/code`;
export const NOUS_TOKEN_URL = `${NOUS_PORTAL_BASE_URL}/api/oauth/token`;
export const NOUS_AGENT_KEY_URL = `${NOUS_PORTAL_BASE_URL}/api/oauth/agent-key`;
export const NOUS_OAUTH_CLIENT_ID = "hermes-cli";
export const NOUS_OAUTH_SCOPE = "inference:invoke inference:mint_agent_key";

export const NOUS_VALIDATION_MODEL = "poolside/laguna-xs-2.1:free";

const asPositiveInteger = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
};

const isTextCapable = (model) => {
  const outputModalities = model?.architecture?.output_modalities;
  return !Array.isArray(outputModalities)
    || outputModalities.length === 0
    || outputModalities.includes("text");
};

const getRawModels = (payload) => {
  const models = Array.isArray(payload)
    ? payload
    : payload?.data || payload?.models || payload?.results || [];
  return Array.isArray(models) ? models : [];
};

const isZeroPrice = (value) =>
  value !== null && value !== undefined && Number(value) === 0;

export function normalizeNousModels(payload) {
  return getRawModels(payload)
    .filter(isTextCapable)
    .map((model) => {
      const id = typeof model?.id === "string" ? model.id.trim() : "";
      if (!id) return null;

      const contextLength = asPositiveInteger(
        model.context_length ?? model.top_provider?.context_length,
      );
      const maxOutputTokens = asPositiveInteger(
        model.top_provider?.max_completion_tokens,
      );

      return {
        id,
        name: model.name || id,
        ...(contextLength ? { contextLength } : {}),
        ...(maxOutputTokens ? { maxOutputTokens } : {}),
        ...(model.description ? { description: model.description } : {}),
      };
    })
    .filter(Boolean)
    .sort((a, b) => Number(!a.id.startsWith("nousresearch/")) - Number(!b.id.startsWith("nousresearch/")));
}

export function normalizeNousFreeModels(payload) {
  const freeModels = getRawModels(payload).filter((model) => {
    const contextLength = asPositiveInteger(
      model?.context_length ?? model?.top_provider?.context_length,
    );
    return isTextCapable(model)
      && isZeroPrice(model?.pricing?.prompt)
      && isZeroPrice(model?.pricing?.completion)
      && contextLength >= 200000;
  });

  return normalizeNousModels(freeModels).sort(
    (a, b) => (b.contextLength || 0) - (a.contextLength || 0),
  );
}

export function createNousApiKeyProbe(apiKey) {
  return {
    url: NOUS_CHAT_COMPLETIONS_URL,
    options: {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: NOUS_VALIDATION_MODEL,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        stream: false,
      }),
    },
  };
}

export function isNousApiKeyAccepted(status) {
  return status >= 200 && status < 300;
}

export function getNousApiKeyValidationError(status) {
  if (status === 401 || status === 403) {
    return "Invalid or inactive API key";
  }

  return `Unable to verify API key (Nous returned ${status})`;
}
