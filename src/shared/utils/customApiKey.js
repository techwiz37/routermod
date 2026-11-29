const INVALID_CHARACTERS = /[^A-Za-z0-9_-]/;
export const CUSTOM_API_KEY_MIN_LENGTH = 5;
export const CUSTOM_API_KEY_MAX_LENGTH = 128;
export const CUSTOM_API_KEY_HELP = "Use 5–128 characters: letters, numbers, hyphens (-), or underscores (_). The rmod- prefix is optional. Avoid easily guessed words.";
export const CUSTOM_API_KEY_ERROR = "The API key must be 5–128 characters and contain only letters, numbers, hyphens (-), or underscores (_).";

export function customApiKeyError(value) {
  return typeof value === "string"
    && value.length >= CUSTOM_API_KEY_MIN_LENGTH
    && value.length <= CUSTOM_API_KEY_MAX_LENGTH
    && !INVALID_CHARACTERS.test(value)
    ? ""
    : CUSTOM_API_KEY_ERROR;
}

export function maskApiKey(key) {
  if (typeof key !== "string" || !key) return "";
  if (key.length < 20) return `${key.slice(0, 3)}•••`;
  return `${key.slice(0, 8)}••••${key.slice(-4)}`;
}
