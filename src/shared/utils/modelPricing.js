
const TOKEN_PRICE_KEYS = [
  "prompt",
  "completion",
  "input",
  "output",
  "cache_read",
  "cache_write",
  "input_cache_read",
  "input_cache_write",
  "cached_input",
  "cached_output",
];

function toNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function modelIsFree(model) {
  if (!model || typeof model !== "object") return false;

  const id = String(model.id || model.name || model.model || "");
  if (/:free$/i.test(id)) return true;
  if (model.free === true || model.is_free === true || model.isFree === true) return true;

  const pricing = model.pricing || model.price || model.cost;
  if (!pricing || typeof pricing !== "object") return false;

  const values = TOKEN_PRICE_KEYS
    .map((key) => toNumber(pricing[key]))
    .filter((value) => value !== null);
  if (values.length === 0) return false;

  return values.every((value) => value === 0);
}

export function splitModelsByPrice(models) {
  const list = Array.isArray(models) ? models : [];
  const free = [];
  const paid = [];
  for (const model of list) {
    if (modelIsFree(model)) free.push(model);
    else paid.push(model);
  }
  return { free, paid, all: list };
}
