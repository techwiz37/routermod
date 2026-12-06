#!/usr/bin/env node
/**
 * Provision the runtime for the "solana" provider (scripts/solana2api.py).
 *
 * Runs from postinstall and from deploy, on Linux, macOS and Windows:
 *   1. find Python 3.9+ (install it when missing and we are allowed to)
 *   2. create a venv at SOLANA2API_VENV (default ~/.routermod/solana2api-venv)
 *   3. pip install -r scripts/requirements-solana.txt
 *   4. download the Camoufox browser once
 *
 * It is idempotent and never fails the install:
 *   SKIP_SOLANA_SETUP=1     skip everything
 *   DISABLE_SOLANA_BRIDGE=1 skip everything (provider disabled)
 *   node scripts/setup-solana-bridge.mjs --strict  → non-zero exit on failure
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STRICT = process.argv.includes("--strict");
const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";
const PYTHON_INSTALLER_VERSION = "3.12.8";

const VENV_DIR = process.env.SOLANA2API_VENV
  || path.join(os.homedir(), ".routermod", "solana2api-venv");
const VENV_PYTHON = IS_WIN
  ? path.join(VENV_DIR, "Scripts", "python.exe")
  : path.join(VENV_DIR, "bin", "python");
const REQUIREMENTS = path.join(ROOT, "scripts", "requirements-solana.txt");
const FETCH_MARKER = path.join(VENV_DIR, ".camoufox-fetched");

function log(...args) {
  console.log("[solana-bridge]", ...args);
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    stdio: "inherit",
    windowsHide: true,
    timeout: 15 * 60 * 1000,
    ...options,
  });
}

function quiet(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 60 * 1000,
    ...options,
  });
}

function isPython3(candidate, args = []) {
  if (!candidate || !fs.existsSync(candidate)) return false;
  const result = quiet(candidate, [...args, "-c", "import sys; raise SystemExit(0 if sys.version_info >= (3, 9) else 1)"]);
  return (result.status ?? 1) === 0;
}

function findOnPath(names) {
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const exe = path.join(dir, name);
      if (fs.existsSync(exe) && isPython3(exe)) {
        // The Windows "py" launcher needs -3 to select Python 3.
        return { python: exe, args: path.basename(exe).toLowerCase().startsWith("py.") ? ["-3"] : [] };
      }
    }
  }
  return null;
}

function findWindowsInstalls() {
  const roots = [
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python"),
    path.join(process.env.ProgramFiles || "", "Python"),
    path.join(process.env["ProgramFiles(x86)"] || "", "Python"),
  ].filter(Boolean);
  for (const root of roots) {
    let entries = [];
    try { entries = fs.readdirSync(root); } catch { continue; }
    for (const entry of entries.sort().reverse()) {
      const exe = path.join(root, entry, "python.exe");
      if (isPython3(exe)) return { python: exe, args: [] };
    }
  }
  return null;
}

function findPython() {
  if (process.env.SOLANA2API_PYTHON) {
    return isPython3(process.env.SOLANA2API_PYTHON)
      ? { python: process.env.SOLANA2API_PYTHON, args: [] }
      : null;
  }
  if (isPython3(VENV_PYTHON)) return { python: VENV_PYTHON, args: [] };
  if (IS_WIN) {
    const installed = findWindowsInstalls();
    if (installed) return installed;
    return findOnPath(["python.exe", "py.exe", "python3.exe"]);
  }
  for (const candidate of ["/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3"]) {
    if (isPython3(candidate)) return { python: candidate, args: [] };
  }
  return findOnPath(["python3", "python"]);
}

function download(url, destination) {
  if (IS_WIN) {
    return quiet("curl.exe", ["-fsSL", "--retry", "2", "--connect-timeout", "20", url, "-o", destination], { timeout: 10 * 60 * 1000 });
  }
  const curl = quiet("curl", ["-fsSL", "--retry", "2", "--connect-timeout", "20", url, "-o", destination], { timeout: 10 * 60 * 1000 });
  if ((curl.status ?? 1) === 0) return curl;
  return quiet("wget", ["-q", "-O", destination, url], { timeout: 10 * 60 * 1000 });
}

function installPythonWindows() {
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  const url = `https://www.python.org/ftp/python/${PYTHON_INSTALLER_VERSION}/python-${PYTHON_INSTALLER_VERSION}-${arch}.exe`;
  const installer = path.join(os.tmpdir(), `python-${PYTHON_INSTALLER_VERSION}-${arch}.exe`);
  log(`downloading Python ${PYTHON_INSTALLER_VERSION} (${arch})`);
  const fetched = download(url, installer);
  if ((fetched.status ?? 1) !== 0) throw new Error("could not download the Python installer");
  log("installing Python for the current user (silent)");
  run(installer, ["/quiet", "InstallAllUsers=0", "PrependPath=1", "Include_launcher=1", "Include_pip=1", "Include_test=0"]);
  try { fs.rmSync(installer, { force: true }); } catch { }
  return findPython();
}

function installPythonLinux() {
  const sudo = process.getuid?.() === 0 ? [] : ["sudo", "-n"];
  const apt = quiet("sh", ["-c", "command -v apt-get"]);
  const dnf = quiet("sh", ["-c", "command -v dnf"]);
  if ((apt.status ?? 1) === 0) {
    log("installing python3 via apt-get");
    const prefix = sudo.length ? `${sudo.join(" ")} ` : "";
    run("sh", ["-c", `${prefix}apt-get update -y && ${prefix}apt-get install -y python3 python3-venv python3-pip`]);
  } else if ((dnf.status ?? 1) === 0) {
    log("installing python3 via dnf");
    const prefix = sudo.length ? `${sudo.join(" ")} ` : "";
    run("sh", ["-c", `${prefix}dnf install -y python3 python3-pip`]);
  } else {
    throw new Error("no supported package manager (apt-get/dnf); install Python 3.9+ and set SOLANA2API_PYTHON");
  }
  return findPython();
}

function installPythonMac() {
  const brew = quiet("sh", ["-c", "command -v brew"]);
  if ((brew.status ?? 1) !== 0) {
    throw new Error("Homebrew not found; install Python 3.9+ and set SOLANA2API_PYTHON");
  }
  log("installing python via Homebrew");
  run("brew", ["install", "python@3.12"]);
  return findPython();
}

function ensurePython() {
  const found = findPython();
  if (found) return found;
  if (IS_WIN) return installPythonWindows();
  if (IS_MAC) return installPythonMac();
  return installPythonLinux();
}

function ensureVenv(base) {
  if (isPython3(VENV_PYTHON)) return;
  log(`creating venv at ${VENV_DIR}`);
  let result = run(base.python, [...base.args, "-m", "venv", VENV_DIR]);
  if ((result.status ?? 1) !== 0 && !IS_WIN) {
    // Debian/Ubuntu images often ship Python without ensurepip.
    log("venv module missing — installing python3-venv");
    run("sh", ["-c", "apt-get install -y python3-venv || sudo -n apt-get install -y python3-venv"]);
    result = run(base.python, [...base.args, "-m", "venv", VENV_DIR]);
  }
  if (!isPython3(VENV_PYTHON)) throw new Error(`could not create a venv at ${VENV_DIR}`);
}

function depsReady() {
  const result = quiet(VENV_PYTHON, ["-c", "import fastapi, uvicorn, camoufox"]);
  return (result.status ?? 1) === 0;
}

function installDeps() {
  if (!depsReady()) {
    log("installing Python dependencies");
    run(VENV_PYTHON, ["-m", "pip", "install", "--disable-pip-version-check", "--upgrade", "pip"]);
    const result = run(VENV_PYTHON, ["-m", "pip", "install", "--disable-pip-version-check", "-r", REQUIREMENTS]);
    if ((result.status ?? 1) !== 0) throw new Error("pip install failed");
  }
  if (fs.existsSync(FETCH_MARKER)) return;
  log("downloading the Camoufox browser (one time, ~150 MB)");
  const result = run(VENV_PYTHON, ["-m", "camoufox", "fetch"]);
  if ((result.status ?? 1) !== 0) throw new Error("camoufox fetch failed");
  try { fs.writeFileSync(FETCH_MARKER, new Date().toISOString()); } catch { }
}

function main() {
  if (process.env.SKIP_SOLANA_SETUP === "1" || process.env.DISABLE_SOLANA_BRIDGE === "1") {
    log("skipped (SKIP_SOLANA_SETUP or DISABLE_SOLANA_BRIDGE set)");
    return;
  }
  if (isPython3(VENV_PYTHON) && depsReady() && fs.existsSync(FETCH_MARKER)) {
    log("already installed:", VENV_PYTHON);
    return;
  }
  try {
    const base = ensurePython();
    if (!base) throw new Error("Python 3.9+ not found and could not be installed");
    ensureVenv(base);
    installDeps();
    log("ready:", VENV_PYTHON);
  } catch (error) {
    console.warn(`[solana-bridge] setup skipped: ${error.message}`);
    console.warn("[solana-bridge] the solana provider will answer 503 until this is fixed");
    if (STRICT) process.exitCode = 1;
  }
}

main();
