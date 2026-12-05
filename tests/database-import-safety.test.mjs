import test from "node:test";
import assert from "node:assert/strict";

import { register } from "node:module";
register("./alias-resolver.mjs", import.meta.url);

const adapterCalls = [];
global._dbAdapter = {
  instance: {
    transaction() {
      adapterCalls.push("transaction");
    },
  },
  initPromise: null,
  logged: true,
};

const { importDb } = await import("../src/lib/db/index.js");
const { getConnectionRemovalSummary } = await import("../src/lib/db/importSafety.js");

test("database import rejects a missing connection list before clearing stored data", async () => {
  await assert.rejects(
    importDb({ settings: {} }),
    /providerConnections must be an array/
  );
  assert.deepEqual(adapterCalls, []);
});

test("database import rejects malformed connection rows before touching the database", async () => {
  await assert.rejects(
    importDb({ providerConnections: [{ id: "connection-id" }] }),
    /providerConnections contains an invalid entry/
  );
  assert.deepEqual(adapterCalls, []);
});

test("database import identifies existing connections omitted from a backup", () => {
  const summary = getConnectionRemovalSummary(
    [
      { id: "member-1", provider: "custom-provider", providerSpecificData: { nodeName: "Member" } },
      { id: "other-1", provider: "other-provider" },
    ],
    [{ id: "other-1", provider: "other-provider" }],
  );

  assert.deepEqual(summary, {
    count: 1,
    byProvider: { Member: 1 },
  });
});
