"use strict";


const path = require("path");
const crypto = require("crypto");
const store = require("./session_store.js");
const { findChrome } = require("./find_chrome.js");

const AG_WEB_URL = process.env.AG_WEB_URL || "https://antigravity.google";

function log(msg) {
  process.stderr.write(`[cookie-refresh] ${msg}\n`);
}

function profileDirFor(connectionId, email) {
  try {
    const seed = String(connectionId || email || "unknown");
    const key = crypto.createHash("sha1").update(seed).digest("hex").slice(0, 24);
    return path.join(store.SESSION_DIR, "..", "chrome-profiles", key);
  } catch (_e) {
    return undefined;
  }
}

async function refreshCookieForConnection(connection, { timeoutMs = 45000 } = {}) {
  if (!connection?.id && !connection?.email) return null;
  const session = store.loadSession(connection.id, connection.email);
  if (!session?.cookies?.length) {
    log(`no saved cookie jar for ${connection?.email || connection?.id} — skip`);
    return null;
  }

  const chromePath = findChrome();
  if (!chromePath) {
    log("Chrome not found — skip");
    return null;
  }

  let browser = null;
  let page = null;
  const deadline = Date.now() + timeoutMs;
  try {
    const { default: puppeteer } = await import("puppeteer-core");
    browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      userDataDir: profileDirFor(connection.id, connection.email),
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--password-store=basic",
        "--use-mock-keychain",
        "--lang=id-ID,id",
        "--accept-lang=id-ID,id",
      ],
      ignoreDefaultArgs: ["--enable-automation"],
    });

    page = await browser.newPage();
    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    );

    const seed = store.toPuppeteerCookies(session.cookies);
    if (seed.length) {
      try { await page.setCookie(...seed); } catch (_e) {}
    }

    await page
      .goto(AG_WEB_URL, { waitUntil: "domcontentloaded", timeout: Math.max(8000, deadline - Date.now()) })
      .catch(() => {});

    await new Promise((r) => setTimeout(r, 4000));

    const url = page.url();
    if (/accounts\.google\.com\/(signin|v3\/signin)/i.test(url)) {
      log(`session for ${connection.email || connection.id} no longer valid (redirected to signin)`);
      return { dead: true, cookies: session.cookies.length };
    }

    const rotated = await page.cookies();
    if (!rotated?.length) return null;

    const saved = store.saveSession(connection.id, connection.email, rotated, {
      source: "cookie-refresh",
    });
    if (!saved) return null;
    log(`refreshed ${saved.cookies.length} cookie(s) for ${connection.email || connection.id}`);
    return { cookies: saved.cookies.length, email: saved.email, url };
  } catch (err) {
    log(`error for ${connection?.email || connection?.id}: ${err?.message ?? err}`);
    return null;
  } finally {
    try { if (page) await page.close(); } catch (_e) {}
    try { if (browser) await browser.close(); } catch (_e) {}
  }
}

async function seedCookieFromOAuth(connection, { timeoutMs = 60000 } = {}) {
  if (!connection?.id && !connection?.email) return null;
  const chromePath = findChrome();
  if (!chromePath) {
    log("Chrome not found — skip cookie seed");
    return null;
  }

  let browser = null;
  let page = null;
  const deadline = Date.now() + timeoutMs;
  try {
    const { default: puppeteer } = await import("puppeteer-core");
    browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      userDataDir: profileDirFor(connection.id, connection.email),
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--password-store=basic",
        "--use-mock-keychain",
        "--lang=id-ID,id",
        "--accept-lang=id-ID,id",
      ],
      ignoreDefaultArgs: ["--enable-automation"],
    });

    page = await browser.newPage();
    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    );

    await page
      .goto(AG_WEB_URL, { waitUntil: "domcontentloaded", timeout: Math.max(8000, deadline - Date.now()) })
      .catch(() => {});
    await new Promise((r) => setTimeout(r, 5000));

    const jar = await page.cookies().catch(() => []);
    if (!jar?.length) return null;

    if (!store.hasAntigravitySession(jar)) {
      log(`no Antigravity session cookie after seed for ${connection.email || connection.id}`);
      return null;
    }

    const saved = store.saveSession(connection.id, connection.email, jar, {
      source: "oauth-seed",
    });
    if (!saved) return null;
    log(`seeded ${saved.cookies.length} cookie(s) for ${connection.email || connection.id}`);
    return { cookies: saved.cookies.length, email: saved.email };
  } catch (err) {
    log(`seed error for ${connection?.email || connection?.id}: ${err?.message ?? err}`);
    return null;
  } finally {
    try { if (page) await page.close(); } catch (_e) {}
    try { if (browser) await browser.close(); } catch (_e) {}
  }
}

module.exports = { refreshCookieForConnection, seedCookieFromOAuth, AG_WEB_URL };
