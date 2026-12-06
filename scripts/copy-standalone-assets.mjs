import { cpSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

export function copyStandaloneAssets({ projectRoot = process.cwd(), distDir = process.env.NEXT_DIST_DIR || ".next" } = {}) {
  if (process.env.NEXT_TRACING_ROOT_MODE === "workspace") {
    console.log("[standalone-assets] Skipping workspace-traced CLI build; CLI packaging handles assets");
    return;
  }

  const buildDir = resolve(projectRoot, distDir);
  const standaloneDir = resolve(buildDir, "standalone");

  if (!existsSync(standaloneDir)) {
    console.log(`[standalone-assets] No standalone build found at ${standaloneDir}`);
    return;
  }

  const staticSource = resolve(buildDir, "static");
  const staticDestination = resolve(standaloneDir, distDir, "static");
  if (existsSync(staticSource)) {
    cpSync(staticSource, staticDestination, { recursive: true, force: true });
    console.log(`[standalone-assets] Copied static assets to ${staticDestination}`);
  }

  const publicSource = resolve(projectRoot, "public");
  const publicDestination = resolve(standaloneDir, "public");
  if (existsSync(publicSource)) {
    cpSync(publicSource, publicDestination, { recursive: true, force: true });
    console.log(`[standalone-assets] Copied public assets to ${publicDestination}`);
  }

  const serverWrapperSource = resolve(projectRoot, "custom-server.js");
  const serverWrapperDestination = resolve(standaloneDir, "custom-server.js");
  if (existsSync(serverWrapperSource)) {
    cpSync(serverWrapperSource, serverWrapperDestination, { force: true });
    console.log(`[standalone-assets] Copied custom-server.js to ${serverWrapperDestination}`);
  }

  // Runtime scripts the standalone server spawns itself.
  const runtimeScripts = ["freepi-fleet.mjs", "solana2api.py"];
  const scriptsDestination = resolve(standaloneDir, "scripts");
  for (const script of runtimeScripts) {
    const source = resolve(projectRoot, "scripts", script);
    if (!existsSync(source)) continue;
    cpSync(source, resolve(scriptsDestination, script), { force: true });
    console.log(`[standalone-assets] Copied scripts/${script} to ${scriptsDestination}`);
  }

  // sharp keeps its libvips shared libraries in a platform package under @img.
  // Next's tracer copies the .node addon but not the DLLs, so QR decoding and
  // image processing fail in the standalone bundle. Copy the packages whole.
  const imgSource = resolve(projectRoot, "node_modules", "@img");
  if (existsSync(imgSource)) {
    for (const name of readdirSync(imgSource)) {
      cpSync(resolve(imgSource, name), resolve(standaloneDir, "node_modules", "@img", name), {
        recursive: true,
        force: true,
      });
      console.log(`[standalone-assets] Copied @img/${name}`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(dirname(fileURLToPath(import.meta.url)), "copy-standalone-assets.mjs")) {
  copyStandaloneAssets();
}
