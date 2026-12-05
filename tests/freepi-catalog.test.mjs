import test from "node:test";
import assert from "node:assert/strict";
import { mergeFreePiModels } from "../open-sse/providers/registry/freepi.js";

test("FreePi merges live models with CLI free-model metadata", () => {
  const models = mergeFreePiModels([
    { id: "particle", object: "model" },
    { id: "gpt-oss-20b", object: "model" },
    { id: "hy4-flash", object: "model" },
    { id: "ling-3.0-flash", object: "model" },
    { id: "ling-3.1-flash", object: "model" },
    { id: "qwen3.7-flash", object: "model" },
    { id: "solar-mini-4", object: "model" },
    { id: "glm-5.3-flash", object: "model" },
    { id: "glm-5.4", object: "model" },
  ]);

  assert.deepEqual(
    models.filter((model) => model.free).map((model) => model.id),
    ["particle", "gpt-oss-20b", "hy4-flash", "ling-3.0-flash", "ling-3.1-flash", "qwen3.7-flash", "solar-mini-4", "glm-5.3-flash"],
  );
  assert.equal(models[0].name, "Particle-1 · Free Unlimited");
  assert.equal(models.at(-1).name, "glm-5.4");
  assert.equal(models.length, 9);
});

test("FreePi respects live free flags and drops malformed catalog entries", () => {
  const models = mergeFreePiModels([
    { id: "particle", free: false },
    { id: "new-model", name: "New model", is_free: true },
    { name: "" },
    null,
  ]);

  assert.deepEqual(models.map(({ id, free }) => [id, free]), [
    ["particle", false],
    ["new-model", true],
  ]);
  assert.equal(models[1].is_free, true);
});
