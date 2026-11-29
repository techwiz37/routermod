import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ALIAS_DIRS = ["lib", "shared", "models", "sse", "mitm", "bot", "i18n", "store"];

const ESM_PACKAGE_JSON = JSON.stringify({ type: "module" }, null, 2) + "\n";

function markAsEsm(dir) {
  if (!fs.existsSync(dir)) return false;
  const pkg = path.join(dir, "package.json");
  try {
    if (fs.existsSync(pkg)) {
      const current = JSON.parse(fs.readFileSync(pkg, "utf8"));
      if (current.type === "module") return false;
      current.type = "module";
      fs.writeFileSync(pkg, JSON.stringify(current, null, 2) + "\n");
      return true;
    }
    fs.writeFileSync(pkg, ESM_PACKAGE_JSON);
    return true;
  } catch {
    return false;
  }
}

function linkDir(target, linkPath) {
  try {
    if (fs.existsSync(linkPath) || fs.lstatSync(linkPath, { throwIfNoEntry: false })) {
      fs.rmSync(linkPath, { recursive: true, force: true });
    }
  } catch {}
  try {
    const type = process.platform === "win32" ? "junction" : "dir";
    fs.symlinkSync(target, linkPath, type);
    return "link";
  } catch {
    try {
      fs.cpSync(target, linkPath, { recursive: true });
      return "copy";
    } catch {
      return null;
    }
  }
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === "node_modules") continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile() && full.endsWith(".js")) out.push(full);
  }
  return out;
}

function resolveAlias(standaloneDir, spec) {
  const rel = spec.slice(2);
  const base = path.join(standaloneDir, "src", rel);
  for (const cand of [base, base + ".js", path.join(base, "index.js")]) {
    try {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    } catch {}
  }
  return null;
}

const specRe =
  /(from\s+["'])(@\/[^"']+|\.[^"']*)(["'])|(import\(\s*["'])(@\/[^"']+|\.[^"']*)(["'])|(require\(\s*["'])(@\/[^"']+)(["'])/g;

export function fixStandaloneAlias({ projectRoot = process.cwd(), distDir = process.env.NEXT_DIST_DIR || ".next" } = {}) {
  if (process.env.NEXT_TRACING_ROOT_MODE === "workspace") return;

  const standaloneDir = path.resolve(projectRoot, distDir, "standalone");
  if (!fs.existsSync(standaloneDir)) {
    console.log(`[standalone-alias] No standalone build at ${standaloneDir}`);
    return;
  }

  const srcDir = path.join(standaloneDir, "src");
  const nmDir = path.join(standaloneDir, "node_modules");

  if (fs.existsSync(srcDir)) {
    const atDir = path.join(nmDir, "@");
    fs.mkdirSync(atDir, { recursive: true });
    for (const name of ALIAS_DIRS) {
      const target = path.join(srcDir, name);
      if (!fs.existsSync(target)) continue;
      const res = linkDir(target, path.join(atDir, name));
      if (res) console.log(`[standalone-alias] @/${name} → src/${name} (${res})`);
    }
  }

  const tracedOpenSse = path.join(standaloneDir, "open-sse");
  const openSseSrc = fs.existsSync(tracedOpenSse) ? tracedOpenSse : path.join(projectRoot, "open-sse");
  if (fs.existsSync(openSseSrc)) {
    markAsEsm(openSseSrc);
    const res = linkDir(openSseSrc, path.join(nmDir, "open-sse"));
    if (res) console.log(`[standalone-alias] open-sse → ${openSseSrc} (${res})`);
  }

  for (const esmDir of ["sse", "shared", "models", "store", "i18n", "lib", "app"]) {
    const dir = path.join(srcDir, esmDir);
    if (fs.existsSync(dir)) markAsEsm(dir);
  }

  let changed = 0;
  for (const file of walk(standaloneDir)) {
    let src = fs.readFileSync(file, "utf8");
    const orig = src;

    src = src.replace(specRe, (m, p1, spec1, p3, p4, spec2, p6, p7, spec3, p9) => {
      const spec = spec1 || spec2 || spec3;
      void p1; void p3; void p4; void p6; void p7; void p9;
      if (!spec) return m;

      if (spec.startsWith("@/")) {
        const abs = resolveAlias(standaloneDir, spec);
        if (!abs) return m;
        const relative = path.relative(path.dirname(file), abs).replaceAll(path.sep, "/");
        return m.replace(spec, relative.startsWith(".") ? relative : `./${relative}`);
      }

      if (/\.(js|mjs|cjs|json|node)$/.test(spec)) return m;

      if (spec.startsWith(".")) {
        const abs = path.resolve(path.dirname(file), spec);
        for (const cand of [abs + ".js", path.join(abs, "index.js")]) {
          if (fs.existsSync(cand)) {
            const newSpec = cand.endsWith(path.sep + "index.js") ? spec + "/index.js" : spec + ".js";
            return m.replace(spec, newSpec);
          }
        }
        return m;
      }

      return m;
    });

    if (src !== orig) {
      fs.writeFileSync(file, src);
      changed++;
    }
  }
  console.log(`[standalone-alias] rewrote imports in ${changed} file(s)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fix-standalone-alias.mjs")) {
  fixStandaloneAlias();
}
