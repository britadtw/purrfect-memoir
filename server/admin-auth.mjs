import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { visitorOf } from "./card-access.mjs";

const COOKIE_NAME = "pm_admin_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const WINDOW_MS = 10 * 60 * 1000;
const MAX_MISSES = 8; // wrong passwords per visitor and window
const MAX_MISSES_TOTAL = 100; // and from everyone together, so changing address does not buy more

function sha256Buf(str) {
  return crypto.createHash("sha256").update(String(str || ""), "utf8").digest();
}

function safeCompareStrings(a, b) {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256Buf(a), sha256Buf(b));
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function createAdminAuth({ dataDir, env = process.env }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const secretFilePath = path.join(dataDir, ".admin_password");

  let adminPassword = String(env.ADMIN_PASSWORD || env.ADMIN_TOKEN || "").trim();
  let passwordSource = adminPassword ? "env" : "generated_file";

  if (!adminPassword) {
    if (fs.existsSync(secretFilePath)) {
      adminPassword = fs.readFileSync(secretFilePath, "utf8").trim();
    }
    if (!adminPassword) {
      adminPassword = `pm-${crypto.randomBytes(9).toString("base64url")}`;
      fs.writeFileSync(secretFilePath, `${adminPassword}\n`, { mode: 0o600 });
    }
  }

  // Derive signing key from admin password + per-boot/persisted salt so changing ADMIN_PASSWORD invalidates old sessions
  const signingSecret = crypto
    .createHmac("sha256", "purrfect-memoir-admin-v1")
    .update(adminPassword)
    .digest();

  const missesByVisitor = new Map(); // visitor network -> wrong passwords in the current window
  let missesTotal = 0;
  let windowEndsAt = 0;

  function getClientIp(req) {
    return (
      String(req.headers["cf-connecting-ip"] || "").trim() ||
      String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
      req.socket?.remoteAddress ||
      "unknown"
    );
  }

  // The only way to offer the password. Checking the limit, comparing and counting happen in one step,
  // so a burst of requests cannot slip past together. Over the limit even the right password is refused.
  function tryPassword(req, input, now = Date.now()) {
    if (now >= windowEndsAt) {
      missesByVisitor.clear();
      missesTotal = 0;
    }
    const visitor = visitorOf(req);
    const misses = missesByVisitor.get(visitor) || 0;
    if (misses >= MAX_MISSES || missesTotal >= MAX_MISSES_TOTAL) {
      return { ok: false, status: 429, error: `嘗試次數過多，請 ${Math.ceil((windowEndsAt - now) / 1000)} 秒後再試` };
    }
    if (safeCompareStrings(String(input || "").trim(), adminPassword)) {
      missesByVisitor.delete(visitor);
      return { ok: true };
    }
    if (!missesTotal) windowEndsAt = now + WINDOW_MS;
    missesTotal += 1;
    missesByVisitor.set(visitor, misses + 1);
    return { ok: false, status: 401, error: "管理員密碼不正確" };
  }

  function signSessionToken() {
    const exp = Date.now() + SESSION_TTL_MS;
    const nonce = crypto.randomBytes(8).toString("hex");
    const payload = `${exp}.${nonce}`;
    const sig = crypto.createHmac("sha256", signingSecret).update(payload).digest("base64url");
    return `${payload}.${sig}`;
  }

  function verifySessionToken(token) {
    if (!token || typeof token !== "string") return false;
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [expStr, nonce, sig] = parts;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) return false;
    const expectedSig = crypto
      .createHmac("sha256", signingSecret)
      .update(`${expStr}.${nonce}`)
      .digest("base64url");
    return safeCompareStrings(sig, expectedSig);
  }

  // Signed HttpOnly session cookie. The password itself is only accepted by tryPassword.
  function isAuthenticated(req) {
    return verifySessionToken(parseCookies(req.headers.cookie)[COOKIE_NAME]);
  }

  function buildSetCookieHeader(req) {
    const token = signSessionToken();
    const isHttps =
      req.headers["x-forwarded-proto"] === "https" || Boolean(req.headers["cf-connecting-ip"]);
    const maxAge = Math.floor(SESSION_TTL_MS / 1000);
    return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${
      isHttps ? "; Secure" : ""
    }`;
  }

  function buildClearCookieHeader() {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  }

  function hashVisitor(req) {
    const ip = getClientIp(req);
    const ua = String(req.headers["user-agent"] || "");
    const dayBucket = new Date().toISOString().slice(0, 10);
    return crypto
      .createHash("sha256")
      .update(`${dayBucket}|${ip}|${ua}|pm-anon-salt`)
      .digest("hex")
      .slice(0, 16);
  }

  function detectDeviceType(req) {
    const ua = String(req.headers["user-agent"] || "").toLowerCase();
    if (!ua) return "other";
    if (/bot|crawler|spider|facebookexternalhit|slackbot|twitterbot|telegrambot|whatsapp|discordbot/i.test(ua)) {
      return "bot";
    }
    // One program opens the demo card every half hour, day and night, as Chrome on Linux through Cloudflare's
    // WARP network. It does not call itself a bot, but nobody browses birthday cards like that.
    if (/x11; linux x86_64/.test(ua) && /^(2a09:bac[0-7]:|104\.28\.)/i.test(getClientIp(req))) return "bot";
    if (/iphone|ipad|ipod/.test(ua)) return "ios";
    if (/android/.test(ua)) return "android";
    if (/macintosh|windows nt|linux x86_64|cros/.test(ua)) return "desktop";
    return "other";
  }

  return {
    passwordSource,
    secretFilePath,
    tryPassword,
    isAuthenticated,
    buildSetCookieHeader,
    buildClearCookieHeader,
    hashVisitor,
    detectDeviceType
  };
}
