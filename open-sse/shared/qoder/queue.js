
export const QODER_QUEUE_CODE = "10605";
export const QODER_MODEL_QUEUE_MAX_WAIT_ENV = "QODER_MODEL_QUEUE_MAX_WAIT_MS";

const DEFAULT_MAX_WAIT_MS = 600_000;
const DEFAULT_RETRY_MS = 30_000;
const MIN_RETRY_MS = 15_000;
const MAX_RETRY_MS = 60_000;
const STATUS_HINT_FLOOR_MS = 30_000;

const NESTED_KEYS = ["error", "data", "body", "message", "cause", "result", "payload"];

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function toNumber(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

function toString(v) {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function toBool(v) {
  if (v === true || v === false) return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return undefined;
}

function tryParse(value) {
  if (typeof value !== "string") return undefined;
  const s = value.trim();
  if (!s || (s[0] !== "{" && s[0] !== "[")) return undefined;
  try {
    const parsed = JSON.parse(s);
    return isPlainObject(parsed) || Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function walkObjects(root) {
  const out = [];
  const seenObjects = new Set();
  const seenStrings = new Set();
  const queue = [root];
  while (queue.length > 0) {
    const node = queue.shift();
    if (isPlainObject(node)) {
      if (seenObjects.has(node)) continue;
      seenObjects.add(node);
      out.push(node);
      for (const key of NESTED_KEYS) {
        const v = node[key];
        if (isPlainObject(v) || Array.isArray(v)) {
          queue.push(v);
        } else if (typeof v === "string" && !seenStrings.has(v)) {
          seenStrings.add(v);
          const parsed = tryParse(v);
          if (parsed) queue.push(parsed);
        }
      }
    } else if (Array.isArray(node)) {
      for (const item of node) {
        if (isPlainObject(item) || Array.isArray(item)) queue.push(item);
      }
    }
  }
  return out;
}

export function parseQoderQueueInfo(input) {
  const root = typeof input === "string" ? tryParse(input) : input;
  if (!root) return null;

  const objects = walkObjects(root);
  const info = {
    code: undefined,
    subCode: undefined,
    isQueued: undefined,
    modelKey: undefined,
    queueType: undefined,
    queueCount: undefined,
    serviceAvailable: undefined,
    retryAfterSeconds: undefined,
    waitTime: undefined,
  };

  for (const obj of objects) {
    if (info.code === undefined) info.code = toString(obj.code);
    if (info.subCode === undefined) info.subCode = toString(obj.subCode);
    if (info.isQueued === undefined) info.isQueued = toBool(obj.isQueued);
    if (info.modelKey === undefined) info.modelKey = toString(obj.modelKey);
    if (info.queueType === undefined) info.queueType = toString(obj.queueType);
    if (info.queueCount === undefined) info.queueCount = toNumber(obj.queueCount);
    if (info.serviceAvailable === undefined) info.serviceAvailable = toBool(obj.serviceAvailable);
    if (info.retryAfterSeconds === undefined) info.retryAfterSeconds = toNumber(obj.retryAfterSeconds);
    if (info.waitTime === undefined) info.waitTime = toNumber(obj.waitTime);
  }

  const queued =
    info.isQueued === true ||
    info.serviceAvailable === false ||
    info.subCode === "RESOURCE_LIMIT" ||
    info.code === QODER_QUEUE_CODE;

  if (!queued) return null;
  return info;
}

export function isQoderQueuedBody(input) {
  return parseQoderQueueInfo(input) !== null;
}

export function computeQoderQueueDelayMs(info, { fromStatus = false } = {}) {
  const hint = toNumber(info?.retryAfterSeconds) ?? toNumber(info?.waitTime);
  let ms = hint === undefined ? DEFAULT_RETRY_MS : hint * 1000;
  if (fromStatus) ms = Math.max(ms, STATUS_HINT_FLOOR_MS);
  return Math.min(MAX_RETRY_MS, Math.max(MIN_RETRY_MS, ms));
}

export function qoderQueueMaxWaitMs() {
  const raw = Number(process.env[QODER_MODEL_QUEUE_MAX_WAIT_ENV]);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return DEFAULT_MAX_WAIT_MS;
}

export function qoderQueueStatusUrl(baseUrl, { requestSetId, modelKey, queueType } = {}) {
  const params = new URLSearchParams();
  if (requestSetId) params.set("requestSetId", requestSetId);
  if (modelKey) params.set("modelKey", modelKey);
  if (queueType) params.set("queueType", queueType);
  return `${baseUrl}/algo/api/v2/service/ask/queue/status?${params.toString()}`;
}

export function parseQoderQueueStatus(input) {
  const root = typeof input === "string" ? tryParse(input) : input;
  if (!isPlainObject(root)) return null;
  const isQueued = toBool(root.isQueued);
  if (isQueued === undefined) return null;
  return {
    isQueued,
    serviceAvailable: toBool(root.serviceAvailable),
    modelKey: toString(root.modelKey),
    queueType: toString(root.queueType),
    queueCount: toNumber(root.queueCount),
    retryAfterSeconds: toNumber(root.retryAfterSeconds),
    waitTime: toNumber(root.waitTime),
  };
}
