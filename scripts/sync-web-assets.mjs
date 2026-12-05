// Sinkronkan aset statis build ke direktori yang dilayani nginx secara langsung
// (/var/www/routermod-assets). Aman dijalankan di mesin mana pun: jika direktori
// target tidak ada, langkah ini dilewati tanpa error.
import { existsSync, cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const target = "/var/www/routermod-assets";
if (!existsSync(target)) {
  console.log("[sync-web-assets] target tidak ada, dilewati");
  process.exit(0);
}
const distDir = process.env.NEXT_DIST_DIR || ".next";
const standalone = join(process.cwd(), distDir, "standalone");
const staticSrc = join(standalone, distDir, "static");
const publicSrc = join(standalone, "public");
if (existsSync(staticSrc)) {
  mkdirSync(join(target, "_next"), { recursive: true });
  cpSync(staticSrc, join(target, "_next", "static"), { recursive: true });
}
if (existsSync(publicSrc)) {
  cpSync(publicSrc, join(target, "public"), { recursive: true });
}
console.log("[sync-web-assets] aset statis disinkronkan ✓");
