import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getDataDir } from "../src/lib/dataDir.js";

test("default data directory remains outside the project from a nested working directory", () => {
  const configured = process.env.DATA_DIR;
  const originalCwd = process.cwd();
  delete process.env.DATA_DIR;

  try {
    const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const standaloneDir = path.join(projectRoot, ".next", "standalone");
    process.chdir(fs.existsSync(standaloneDir) ? standaloneDir : path.dirname(fileURLToPath(import.meta.url)));
    const expected = process.platform === "win32"
      ? path.resolve(projectRoot, "..", ".routermod")
      : path.join(os.homedir(), ".routermod");

    assert.equal(getDataDir(), expected);
  } finally {
    process.chdir(originalCwd);
    if (configured === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = configured;
    }
  }
});
