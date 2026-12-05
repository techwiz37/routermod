#!/usr/bin/env node
/**
 * Installs the Cloudflare WARP CLI so the built-in WARP proxy rotator
 * (src/lib/network/warpRotator.js) can bring up 127.0.0.1:40000 for
 * providers that need IP rotation (e.g. opencode free models).
 *
 * Runs automatically via `npm run setup` and lazily at runtime from
 * warpAutoStart.js when warp-cli is missing.
 */
import { execFile } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, rmSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Readable } from "node:stream";

const execFileAsync = promisify(execFile);

const WIN_URL = "https://1111-releases.cloudflareclient.com/windows/Cloudflare_WARP_Release-x64.msi";
const MAC_URL = "https://1111-releases.cloudflareclient.com/mac/Cloudflare_WARP_Release-x64.pkg";
const WIN_PATHS = [
  ["C:\\Program Files\\Cloudflare\\Cloudflare WARP\\warp-cli.exe"],
  ["C:\\Program Files (x86)\\Cloudflare\\Cloudflare WARP\\warp-cli.exe"],
];

function warpCliPath() {
  if (process.env.ROUTERMOD_WARP_BIN && existsSync(process.env.ROUTERMOD_WARP_BIN)) {
    return process.env.ROUTERMOD_WARP_BIN;
  }
  if (process.platform === "win32") {
    for (const [candidate] of WIN_PATHS) if (existsSync(candidate)) return candidate;
    return null;
  }
  for (const candidate of ["/usr/bin/warp-cli", "/usr/local/bin/warp-cli", `${os.homedir()}/.local/bin/warp-cli`]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function download(url, destination) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(destination));
  return destination;
}

async function installWindows(tmp) {
  const msi = path.join(tmp, "Cloudflare_WARP.msi");
  await execFileAsync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    `Invoke-WebRequest -Uri '${WIN_URL}' -OutFile '${msi.replace(/'/g, "''")}' -UseBasicParsing`,
  ], { timeout: 600000, windowsHide: true });
  await execFileAsync("msiexec", ["/i", msi, "/qn", "/norestart"], { timeout: 300000, windowsHide: true });
}

async function installMac(tmp) {
  const pkg = path.join(tmp, "Cloudflare_WARP.pkg");
  await download(MAC_URL, pkg);
  await execFileAsync("osascript", [
    "-e", `do shell script "installer -pkg '${pkg}' -target /" with administrator privileges`,
  ], { timeout: 300000 });
}

async function installLinux() {
  await execFileAsync("bash", ["-lc", "curl -fsSL https://pkg.cloudflareclient.com/pubkey.gpg | sudo gpg --yes --dearmor --output /usr/share/keyrings/cloudflare-warp-archive-keyring.gpg"], { timeout: 60000 });
  await execFileAsync("bash", ["-lc", 'echo "deb [signed-by=/usr/share/keyrings/cloudflare-warp-archive-keyring.gpg] https://pkg.cloudflareclient.com/ $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/cloudflare-client.list'], { timeout: 60000 });
  await execFileAsync("bash", ["-lc", "sudo apt-get update && sudo apt-get install -y cloudflare-warp"], { timeout: 600000 });
}

async function main() {
  if (process.env.ROUTERMOD_WARP_SKIP === "1") return;
  if (process.platform !== "win32" && process.platform !== "darwin" && process.platform !== "linux") {
    console.log("[warp-install] unsupported platform:", process.platform);
    return;
  }
  const existing = warpCliPath();
  if (existing) {
    console.log("[warp-install] already installed:", existing);
    return;
  }

  const tmp = path.join(os.tmpdir(), `routermod-warp-${Date.now()}`);
  mkdirSync(tmp, { recursive: true });
  try {
    console.log("[warp-install] downloading Cloudflare WARP ...");
    if (process.platform === "win32") await installWindows(tmp);
    else if (process.platform === "darwin") await installMac(tmp);
    else await installLinux();

    const installed = warpCliPath();
    if (installed) console.log("[warp-install] installed:", installed);
    else console.warn("[warp-install] install finished but warp-cli was not found on the expected paths");
  } catch (error) {
    console.warn("[warp-install] install skipped:", error.message);
    process.exitCode = 0;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

main();
