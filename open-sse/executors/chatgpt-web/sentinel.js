
const PREPARE_PREFIX = "gAAAAAC";
const PROOF_PREFIX = "gAAAAAB";
const PROOF_SUFFIX = "~S";
const MAX_POW_ITERATIONS = 500000;

export const SENTINEL_HEADERS = {
  prepare: "OpenAI-Sentinel-Chat-Requirements-Prepare-Token",
  requirements: "OpenAI-Sentinel-Chat-Requirements-Token",
  proof: "OpenAI-Sentinel-Proof-Token",
  turnstile: "OpenAI-Sentinel-Turnstile-Token",
};

export function sentinelHash(input) {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x1000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0).toString(16).padStart(8, "0");
}

const encodeFingerprint = (slots) => Buffer.from(JSON.stringify(slots), "utf8").toString("base64");

const SCRIPT_CANDIDATES = [
  "https://chatgpt.com/cdn/assets/685809.dec86dcdc1.js",
  "https://chatgpt.com/cdn/assets/399565.a1117ca8b4.js",
];
const DOCUMENT_KEYS = ["cookie", "domain", "readyState", "title", "URL", "charset", "location"];
const WINDOW_KEYS = ["caches", "crypto", "fetch", "indexedDB", "localStorage", "origin"];
const NAV_PROTOTYPE = ["userAgent", "language", "hardwareConcurrency"];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function buildFingerprint(userAgent) {
  const navKey = pick(NAV_PROTOTYPE);
  return [
    1280 + 800,
    new Date().toString(),
    null,
    0,
    userAgent,
    pick(SCRIPT_CANDIDATES),
    null,
    "en-US",
    "en-US,en",
    0,
    `${navKey}−${userAgent}`,
    pick(DOCUMENT_KEYS),
    pick(WINDOW_KEYS),
    0,
    crypto.randomUUID(),
    "",
    8,
    0,
    0, 0, 0, 0, 0, 0, 0,
  ];
}

export function buildPrepareToken(userAgent) {
  const slots = buildFingerprint(userAgent);
  slots[3] = 1;
  slots[9] = 0;
  return `${PREPARE_PREFIX}${encodeFingerprint(slots)}`;
}

export function solveProofOfWork({ seed, difficulty, userAgent }) {
  if (!seed || !difficulty) throw new Error("ChatGPT sentinel asked for proof of work without seed/difficulty");
  const started = performance.now();
  const slots = buildFingerprint(userAgent);
  for (let counter = 0; counter < MAX_POW_ITERATIONS; counter++) {
    slots[3] = counter;
    slots[9] = Math.round(performance.now() - started);
    const encoded = encodeFingerprint(slots);
    if (sentinelHash(`${seed}${encoded}`).slice(0, difficulty.length) <= difficulty) {
      return `${PROOF_PREFIX}${encoded}${PROOF_SUFFIX}`;
    }
  }
  throw new Error("ChatGPT sentinel proof of work exhausted its iteration budget");
}

export class TurnstileRequiredError extends Error {
  constructor() {
    super("ChatGPT requires the Turnstile challenge — falling back to the browser path");
    this.name = "TurnstileRequiredError";
    this.code = "TURNSTILE_REQUIRED";
  }
}

async function postJson(url, { headers, body, signal }) {
  const res = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body ?? {}),
    signal,
  });
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw Object.assign(new Error(`ChatGPT ${new URL(url).pathname} failed (HTTP ${res.status}) ${text.slice(0, 200)}`), {
      status: res.status,
    });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error(`ChatGPT ${new URL(url).pathname} returned invalid JSON`), { status: 502 });
  }
}

export async function fetchSentinelHeaders({ baseUrl, accessToken, userAgent, signal }) {
  const base = { Authorization: `Bearer ${accessToken}`, "User-Agent": userAgent };
  const prepared = await postJson(`${baseUrl}/backend-api/sentinel/chat-requirements/prepare`, {
    headers: { ...base, [SENTINEL_HEADERS.prepare]: buildPrepareToken(userAgent) },
    signal,
  });
  if (!prepared?.prepare_token) {
    throw Object.assign(new Error("ChatGPT sentinel prepare returned no prepare_token"), { status: 502 });
  }

  const requirements = await postJson(`${baseUrl}/backend-api/sentinel/chat-requirements`, {
    headers: { ...base, [SENTINEL_HEADERS.prepare]: prepared.prepare_token },
    signal,
  });
  const tokens = {};
  if (requirements?.token) tokens[SENTINEL_HEADERS.requirements] = requirements.token;
  if (requirements?.proofofwork?.required) {
    tokens[SENTINEL_HEADERS.proof] = solveProofOfWork({
      seed: requirements.proofofwork.seed,
      difficulty: requirements.proofofwork.difficulty,
      userAgent,
    });
  }
  return tokens;
}
