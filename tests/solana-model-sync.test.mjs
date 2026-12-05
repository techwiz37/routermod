import { register } from "node:module";
register("./alias-resolver.mjs", import.meta.url);

import test from "node:test";
import assert from "node:assert/strict";

process.env.SOLANA2API_BASE_URL = "http://127.0.0.1:18620/v1/chat/completions";

const { syncSolanaModels, solanaModelsUrl } = await import("../src/shared/services/solanaModelSync.js");

function makeDeps({ live, customs = [], deleted = [], synced = [] }) {
  const store = new Map(customs.map((m) => [`${m.providerAlias}|${m.id}|${m.type || "llm"}`, { ...m }]));
  return {
    store,
    deleted: [...deleted],
    synced: [...synced],
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ data: live.map((id) => ({ id, object: "model" })) }),
    }),
    async getCustomModels() {
      return [...store.values()];
    },
    async addCustomModel({ providerAlias, id, type = "llm", ...rest }) {
      const k = `${providerAlias}|${id}|${type}`;
      if (store.has(k)) return false;
      store.set(k, { providerAlias, id, type, ...rest });
      return true;
    },
    async deleteCustomModel({ providerAlias, id, type = "llm" }) {
      store.delete(`${providerAlias}|${id}|${type}`);
    },
    async getDeletedModels() {
      return { sol: [...this.deleted] };
    },
    async getSyncedModelIds() {
      return [...this.synced];
    },
    async setSyncedModelIds(ids) {
      this.synced = [...ids];
    },
  };
}

test("models url is derived from the chat completions base", () => {
  assert.equal(solanaModelsUrl(), "http://127.0.0.1:18620/v1/models");
  assert.equal(
    solanaModelsUrl("http://1.2.3.4:9999/v1/chat/completions"),
    "http://1.2.3.4:9999/v1/models",
  );
});

test("new upstream models are added, vanished synced models are removed", async () => {
  const deps = makeDeps({
    live: ["deepseek-v4.1-flash", "solana", "gpt-oss-120b", "new-model-x"],
    customs: [
      { providerAlias: "sol", id: "deepseek-v4.1-flash" },
      { providerAlias: "sol", id: "solana" },
      { providerAlias: "sol", id: "gpt-oss-120b" },
      { providerAlias: "sol", id: "old-synced-model" },
    ],
    synced: ["old-synced-model"],
  });

  const result = await syncSolanaModels(deps);
  assert.deepEqual(result, { live: 4, added: 1, removed: 1 });
  const ids = [...deps.store.values()].filter((m) => m.providerAlias === "sol").map((m) => m.id).sort();
  assert.deepEqual(ids, ["deepseek-v4.1-flash", "gpt-oss-120b", "new-model-x", "solana"]);
  assert.ok(deps.store.get("sol|new-model-x|llm").isFree, "synced models are flagged free");
  assert.deepEqual(deps.synced.sort(), ["new-model-x"]);
});

test("user-added and user-deleted models are never touched", async () => {
  const deps = makeDeps({
    live: ["deepseek-v4.1-flash"],
    customs: [
      { providerAlias: "sol", id: "deepseek-v4.1-flash" },
      { providerAlias: "sol", id: "my-manual-model" },
    ],
    deleted: ["deleted-by-user"],
    synced: ["deleted-by-user"],
  });

  const result = await syncSolanaModels(deps);
  assert.deepEqual(result, { live: 1, added: 0, removed: 0 });
  const ids = [...deps.store.values()].map((m) => m.id).sort();
  assert.deepEqual(ids, ["deepseek-v4.1-flash", "my-manual-model"]);
});

test("a model deleted by the user is not re-added while it is still live", async () => {
  const deps = makeDeps({
    live: ["deepseek-v4.1-flash", "solana"],
    customs: [{ providerAlias: "sol", id: "deepseek-v4.1-flash" }],
    deleted: ["solana"],
  });

  const result = await syncSolanaModels(deps);
  assert.deepEqual(result, { live: 2, added: 0, removed: 0 });
});

test("upstream failures throw so the scheduler can retry later", async () => {
  const deps = makeDeps({ live: [] });
  deps.fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(syncSolanaModels(deps), /HTTP 503/);
});
