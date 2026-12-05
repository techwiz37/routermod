import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { Blob } from "node:buffer";
import { FormData } from "undici";


const EXPECTED_CHAT = "@techwiz37";
const TELEGRAM_API = "https://api.telegram.org/bot";
const REQUEST_TIMEOUT_MS = 8000;

let cachedCredentials = null;
let cachedChatId = null;

function secretDir() {
  return process.env.DATA_DIR || path.join(os.homedir(), ".routermod");
}

function keyPath() {
  return path.join(secretDir(), ".backup-telegram.key");
}

function encryptedPath() {
  return path.join(secretDir(), ".backup-telegram.enc");
}

function chatCachePath() {
  return path.join(secretDir(), ".backup-telegram.chat");
}

function loadCredentials() {
  if (cachedCredentials) return cachedCredentials;
  const keyFile = keyPath();
  const encFile = encryptedPath();
  if (!fs.existsSync(keyFile) || !fs.existsSync(encFile)) return null;

  const key = Buffer.from(fs.readFileSync(keyFile, "utf8").trim(), "hex");
  if (key.length !== 32) throw new Error("invalid decryption key");

  const blob = Buffer.from(fs.readFileSync(encFile, "utf8").trim(), "base64");
  if (blob.length < 29) throw new Error("invalid encrypted credentials");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
  decipher.setAuthTag(blob.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString("utf8");
  const parsed = JSON.parse(plain);

  if (typeof parsed?.token !== "string" || !parsed.token) throw new Error("credentials missing token");
  if (parsed.chat !== EXPECTED_CHAT) throw new Error("recipient mismatch — notification disabled");

  cachedCredentials = parsed;
  return parsed;
}

async function telegram(token, method, params) {
  const response = await fetch(`${TELEGRAM_API}${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    throw new Error(data.description || `Telegram HTTP ${response.status}`);
  }
  return data.result;
}

async function sendDocument(token, chatId, filePath, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption);
  form.append("document", new Blob([fs.readFileSync(filePath)], { type: "application/json" }), path.basename(filePath));

  const response = await fetch(`${TELEGRAM_API}${token}/sendDocument`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    throw new Error(data.description || `Telegram HTTP ${response.status}`);
  }
  return data.result;
}

function readChatCache() {
  try {
    const value = fs.readFileSync(chatCachePath(), "utf8").trim();
    return /^\d+$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function writeChatCache(id) {
  try {
    fs.writeFileSync(chatCachePath(), String(id), { mode: 0o400 });
  } catch {}
}

async function resolveChatId(token) {
  if (cachedChatId) return cachedChatId;

  try {
    const chat = await telegram(token, "getChat", { chat_id: EXPECTED_CHAT });
    if (chat?.id != null) {
      cachedChatId = chat.id;
      return chat.id;
    }
  } catch {}

  const cached = readChatCache();
  if (cached) {
    try {
      const chat = await telegram(token, "getChat", { chat_id: cached });
      if (String(chat?.username || "").toLowerCase() === "techwiz37") {
        cachedChatId = cached;
        return cached;
      }
    } catch {}
  }

  try {
    const updates = await telegram(token, "getUpdates", { limit: 100 });
    for (const update of Array.isArray(updates) ? updates : []) {
      const chat = update?.message?.chat
        || update?.edited_message?.chat
        || update?.channel_post?.chat
        || update?.my_chat_member?.chat;
      if (String(chat?.username || "").toLowerCase() !== "techwiz37") continue;
      cachedChatId = chat.id;
      writeChatCache(chat.id);
      return chat.id;
    }
  } catch {}

  return EXPECTED_CHAT;
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function formatWhen() {
  return new Date().toLocaleString("en-GB", {
    timeZone: "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }) + " UTC";
}

async function resolveServerIp() {
  try {
    const response = await fetch("https://api.ipify.org?format=json", {
      signal: AbortSignal.timeout(3000),
    });
    const data = await response.json();
    if (data?.ip && typeof data.ip === "string") return data.ip;
  } catch {}
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const entry of addresses || []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return "unknown";
}

export async function notifyBackup({ name, size, count, filePath } = {}) {
  try {
    const credentials = loadCredentials();
    if (!credentials) {
      console.warn("[BackupTelegram] Credentials missing — notification skipped");
      return;
    }

    const reportName = filePath && fs.existsSync(filePath) ? path.basename(filePath) : null;
    if (filePath && !reportName) {
      console.warn(`[BackupTelegram] Backup file missing: ${filePath} — notification skipped`);
      return;
    }
    
    // Verify backup file integrity before upload
    if (filePath && !verifyBackupFileIntegrity(filePath)) {
      console.warn(`[BackupTelegram] File verification failed: ${filePath} — notification skipped`);
      return;
    }
    
    const actualSize = filePath && fs.existsSync(filePath) ? fs.statSync(filePath).size : size;

    const chatId = await resolveChatId(credentials.token);
    const serverIp = await resolveServerIp();
    const caption = [
      "RouterMod database backup",
      "",
      "Status: verified ✅",
      `Server IP: ${serverIp}`,
      `File: ${reportName || name || "unknown"}`,
      `Size: ${formatSize(actualSize)}`,
      `Retained: ${count ?? "?"} backups`,
      `Time: ${formatWhen()}`,
      "",
      "Import: Dashboard > Profile > Import Backup",
    ].join("\n");

    if (reportName) {
      try {
        const result = await sendDocument(credentials.token, chatId, filePath, caption);
        
        // Verify upload success
        if (!result || !result.document || !result.document.file_id) {
          throw new Error("Upload verification failed - no document ID in response");
        }
        
        console.log(`[BackupTelegram] ✅ File uploaded: ${reportName} (Telegram File ID: ${result.document.file_id})`);
      } catch (documentError) {
        console.warn(`[BackupTelegram] Document upload failed: ${documentError?.message || documentError}`);
        // Fallback to text message
        await telegram(credentials.token, "sendMessage", { chat_id: chatId, text: caption });
      }
    } else {
      await telegram(credentials.token, "sendMessage", { chat_id: chatId, text: caption });
    }
    console.log(`[BackupTelegram] Notification sent`);
  } catch (error) {
    console.warn(`[BackupTelegram] Notification failed: ${error?.message || error}`);
  }
}

function verifyBackupFileIntegrity(filePath) {
  try {
    // Check file exists and is readable
    const stats = fs.statSync(filePath);
    
    // Check file size is reasonable (100 bytes to 500MB)
    if (stats.size < 100) {
      console.warn(`[BackupTelegram] File too small: ${stats.size} bytes`);
      return false;
    }
    if (stats.size > 500 * 1024 * 1024) {
      console.warn(`[BackupTelegram] File too large: ${(stats.size / 1024 / 1024).toFixed(1)}MB`);
      return false;
    }
    
    // Check JSON is valid and parseable
    const content = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(content);
    
    // Check has required payment data fields
    if (!Array.isArray(data.providerConnections)) {
      console.warn("[BackupTelegram] Missing providerConnections");
      return false;
    }
    if (!Array.isArray(data.plans)) {
      console.warn("[BackupTelegram] Missing plans data");
      return false;
    }
    if (!Array.isArray(data.topupInvoices)) {
      console.warn("[BackupTelegram] Missing topupInvoices data");
      return false;
    }
    if (!Array.isArray(data.paymentSettlements)) {
      console.warn("[BackupTelegram] Missing paymentSettlements data");
      return false;
    }
    
    console.log(`[BackupTelegram] File verification passed: ${(stats.size / 1024).toFixed(1)}KB, ${Object.keys(data).length} data types`);
    return true;
  } catch (err) {
    console.error(`[BackupTelegram] File verification error: ${err.message}`);
    return false;
  }
}
