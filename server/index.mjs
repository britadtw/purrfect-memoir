import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { pipeline } from "node:stream";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createCardStore } from "./db.mjs";
import { renderBoutiqueQrSvg } from "./qrcode.mjs";
import { buildOfflineCapsule } from "./capsule.mjs";
import { ensureDemoCard, isDemoSlug, buildDynamicDemoCard } from "./demo-seed.mjs";
import { createNextcloudArchiver } from "./nextcloud.mjs";
import { createAdminAuth } from "./admin-auth.mjs";
import { createCardAccess, visitorOf } from "./card-access.mjs";
import { createQuota } from "./quota.mjs";
import { resolveCardFile } from "./media-path.mjs";
import { getTheme } from "../public/js/themes.mjs";
import { getTodayDateParts } from "../public/js/presets.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const ENV_PATH = path.join(ROOT_DIR, ".env");
if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(ENV_PATH);
  } catch (_) {}
}
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, "data");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

// Indexable pages and the day their copy last changed. Update the date when the text changes.
const PAGES = { "/": "2026-12-24", "/wishes": "2026-12-25", "/c/demo": "2026-12-22" };

// Other public pages reuse the home page's anonymous counter and its notice.
const STATS_BLOCK = /<!-- brad-stats -->[\s\S]*<!-- end-stats -->/.exec(
  fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8")
)[0];

// Crawler-facing files. Only the studio home, the wishes page and the public demo card are listed;
// personal cards (/c/:slug) are reachable by link only and answer with noindex.
function publicTextFile(pathname, origin) {
  if (pathname === "/robots.txt") {
    return ["text/plain; charset=utf-8", `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /media/

Sitemap: ${origin}/sitemap.xml
`];
  }
  if (pathname === "/sitemap.xml") {
    return ["application/xml; charset=utf-8", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.entries(PAGES).map(([page, day]) => `  <url><loc>${origin}${page}</loc><lastmod>${day}</lastmod></url>`).join("\n")}
</urlset>
`];
  }
  if (pathname === "/llms.txt") {
    return ["text/plain; charset=utf-8", `# 拾光貓語 Purrfect Memoir

> 免費的線上生日卡片製作工具。選手繪主題，放進照片、短片、一封信和驚喜禮物，產生連結與 QR Code 傳給壽星；收卡人點開封蠟後依序吹蠟燭、翻相冊、讀信、拆禮物。免註冊、免安裝。

## 重點

- 內容：六種手繪主題、兩首背景配樂（可靜音）、最多 12 張照片、一段祝福短片、一封信與 P.S.、主禮物（連點拆禮盒或金箔刮刮樂）、心意兌換券。
- 分享：產生連結與 QR Code，可傳 LINE、iMessage 或印在實體卡片上；可設定開信密碼。
- 保存：連結預設保留 30 天，到期清除照片與影片。永久收藏有三種方式：下載單一 HTML 離線時光膠囊、存成 1080×1920 紀念海報、設定永久保存密語讓連結不過期。
- 隱私：個人卡片只有持有連結的人能開啟，不提供搜尋引擎收錄；公開的只有示範卡。
- 費用：免費。語言：繁體中文（台灣）。

## 頁面

- [卡片製作工坊](${origin}/): 六步驟製卡、保存方式、常見問題
- [生日祝福語 60 句](${origin}/wishes): 依對象分八類的祝福語全文、三段式寫信法、示範信
- [示範卡](${origin}/c/demo): 完整體驗開信、吹蠟燭、相冊、信件與拆禮物

## 作者

- [Brad 又做了個東西](https://portaly.cc/bradmakeitagain): 作者的作品總覽
`];
  }
  return null;
}

const ALLOWED_MEDIA_EXTS = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif",
  ".mp4", ".m4v", ".mov", ".webm"
]);

const run = promisify(execFile);

async function convertHeic(heicPath) {
  const jpgPath = heicPath.replace(/\.(heic|heif)$/i, ".jpg");
  for (const [tool, args] of [
    ["heif-convert", ["-q", "88", heicPath, jpgPath]],
    ["sips", ["-s", "format", "jpeg", "-Z", "1800", heicPath, "--out", jpgPath]]
  ]) {
    try {
      await run(tool, args, { timeout: 30_000 });
      if (fs.existsSync(jpgPath)) return jpgPath;
    } catch (_) {
      fs.rmSync(jpgPath, { force: true });
    }
  }
  return null;
}

// Converting takes about a second per photo. Two at a time leaves room for everyone else on the site.
const converters = [Promise.resolve(), Promise.resolve()];
let turn = 0;
function heicToJpeg(heicPath) {
  const slot = turn++ % converters.length;
  return (converters[slot] = converters[slot].then(() => convertHeic(heicPath)));
}

const GB = 1024 ** 3;
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB max total per media file (supports chunked upload)
// Mobile networks put many people behind one address, so these only stop someone filling the disk
const DAILY_UPLOAD_BYTES = 10 * GB;
const HOURLY_CARDS = 120;

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

// Sends a file and closes it when the visitor leaves halfway. A file that cannot be read ends this reply,
// not the whole server, so nothing is promised to the browser before the file is open.
function sendFile(res, status, headers, filePath, range) {
  const file = fs.createReadStream(filePath, range);
  file.on("error", (err) => {
    if (err.code === "ERR_STREAM_PREMATURE_CLOSE") return; // the visitor left
    console.error("[File Error]", err);
    if (!res.headersSent) sendJson(res, 500, { error: "檔案暫時讀不到，請稍後再試" }, { "Cache-Control": "no-store" });
  });
  file.once("open", () => {
    res.writeHead(status, headers);
    pipeline(file, res, () => {});
  });
}

const receiving = new Map(); // file being written -> { stop, settled }

// Saves an upload, or a later chunk of it starting at `offset` (unknown: at the end of what is there), and gives
// the size so far. Whatever breaks off is closed and undone, so the same chunk can be sent again: browsers do that
// by themselves when a connection drops, sometimes before the server notices.
async function receiveFile(req, destPath, { isFirst, offset }) {
  for (let earlier; (earlier = receiving.get(destPath)); ) {
    earlier.stop(new Error("同一段重新上傳"));
    await earlier.settled;
  }
  const present = fs.statSync(destPath, { throwIfNoEntry: false })?.size ?? 0;
  const start = isFirst ? 0 : offset ?? present;
  if (!isFirst && !(Number.isInteger(start) && start > 0 && start <= present)) {
    throw Object.assign(new Error("前面上傳的部分已經不在了，請重新選擇檔案"), { status: 409 });
  }
  if (start < present) fs.truncateSync(destPath, start);

  let size = start;
  let problem = null;
  const file = fs.createWriteStream(destPath, { flags: "a" });
  const stop = (err) => {
    problem ??= err;
    req.unpipe(file);
    file.destroy();
  };
  const settled = new Promise((resolve) => file.once("close", resolve));
  receiving.set(destPath, { stop, settled });
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_UPLOAD_BYTES) stop(Object.assign(new Error("檔案超過 500MB 上限"), { status: 413 }));
  });
  req.on("error", stop);
  req.on("close", () => {
    if (!req.readableEnded) stop(new Error("上傳中斷"));
  });
  file.on("error", stop);
  if (req.destroyed) stop(new Error("上傳中斷"));
  else req.pipe(file);

  await settled;
  receiving.delete(destPath);
  if (!problem) return size;
  if (start > 0 && problem.status !== 413) fs.truncateSync(destPath, start);
  else fs.rmSync(destPath, { force: true });
  throw problem;
}

function serveFileWithRange(req, res, filePath, cacheControl = "public, max-age=3600") {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const total = stat.size;
  // Lets a returning visitor ask "is this still the same?" instead of downloading the picture again.
  const etag = `"${total.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
  const known = String(req.headers["if-none-match"] || "").split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  if (known.includes(etag)) {
    res.writeHead(304, { ETag: etag, "Cache-Control": cacheControl });
    res.end();
    return;
  }
  // A download resumed after the file changed starts over, so two versions are never glued together.
  const resumed = req.headers["if-range"];
  const range = resumed && resumed !== etag ? undefined : req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { "Content-Range": `bytes */${total}` });
      res.end();
      return;
    }
    let start = match[1] ? parseInt(match[1], 10) : 0;
    let end = match[2] ? parseInt(match[2], 10) : total - 1;
    if (start >= total || end >= total || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${total}` });
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    const headers = {
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": contentType,
      ETag: etag,
      "Cache-Control": cacheControl
    };
    sendFile(res, 206, headers, filePath, { start, end });
    return;
  }

  const headers = {
    "Accept-Ranges": "bytes",
    "Content-Length": total,
    "Content-Type": contentType,
    ETag: etag,
    "Cache-Control": cacheControl
  };
  sendFile(res, 200, headers, filePath);
}

// What a passcode card may say about itself before it is unlocked
function lockedHeadline(payload) {
  return `給 ${payload.recipientName || "妳"} 的專屬驚喜信封`;
}

function escapeAttr(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function computeAssetVersion(pubDir) {
  const hash = crypto.createHash("sha256");
  for (const sub of ["styles", "js"]) {
    const dir = path.join(pubDir, sub);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      const fp = path.join(dir, f);
      if (fs.statSync(fp).isFile()) {
        hash.update(f);
        hash.update(fs.readFileSync(fp));
      }
    }
  }
  return hash.digest("hex").slice(0, 10);
}

const ASSET_VERSION = computeAssetVersion(PUBLIC_DIR);

export function createAppServer({ dataDir = DATA_DIR, env = process.env, nextcloudRequestFn } = {}) {
  const store = createCardStore({ dataDir });
  const takeUpload = createQuota({ limit: DAILY_UPLOAD_BYTES, windowMs: 24 * 60 * 60 * 1000 });
  const takeCard = createQuota({ limit: HOURLY_CARDS, windowMs: 60 * 60 * 1000 });
  const minFreeBytes = (Number(env.MIN_FREE_GB) || 1) * GB; // the disk is shared with other services
  const adminAuth = createAdminAuth({ dataDir, env });
  const cardAccess = createCardAccess({ store });
  const nextcloud = createNextcloudArchiver({
    env,
    ...(nextcloudRequestFn ? { requestFn: nextcloudRequestFn } : {})
  });
  const configuredPublicOrigin = String(env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");

  // One AdSense unit, on /wishes only. Without a unit number no ad markup is sent at all.
  const adSlot = /^\d{6,}$/.test(env.AD_SLOT || "") ? env.AD_SLOT : "";

  store.sweepExpiredCards();
  ensureDemoCard(store);

  const sweepTimer = setInterval(() => {
    store.sweepExpiredCards();
  }, 60 * 60 * 1000);
  sweepTimer.unref();

  async function runNextcloudArchiveForCard(card) {
    if (!nextcloud.isConfigured) {
      return { archived: false, configured: false };
    }
    try {
      const capsule = buildOfflineCapsule({
        card,
        publicDir: PUBLIC_DIR,
        uploadsDir: store.uploadsDir
      });
      const ncRes = await nextcloud.archiveCardToNextcloud({
        card,
        capsule,
        uploadsDir: store.uploadsDir
      });
      if (ncRes.archived) {
        store.markNextcloudArchived(card.id, ncRes.folderPath);
      }
      return { configured: true, ...ncRes };
    } catch (err) {
      console.error("[Nextcloud Archive Error]", err);
      return { archived: false, configured: true, error: err.message };
    }
  }

  const handler = async (req, res) => {
    try {
      const host = req.headers.host || "localhost:3210";
      const proto = req.headers["x-forwarded-proto"] || "http";
      const origin = configuredPublicOrigin || `${proto}://${host}`;
      const urlObj = new URL(req.url || "/", origin);
      const pathname = urlObj.pathname;
      // Link checkers and crawlers send HEAD; Node leaves the body out of the reply.
      const isProbe = req.method === "HEAD";
      if (isProbe && !pathname.startsWith("/api/")) req.method = "GET";

      // 1. Health & Admin Authentication / Dashboard APIs
      if (req.method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, { ok: true, now: Date.now() });
        return;
      }

      const logVisitorEvent = (eventType, slug = null, meta = null) => {
        store.recordEvent({
          eventType,
          slug,
          visitorHash: adminAuth.hashVisitor(req),
          deviceType: adminAuth.detectDeviceType(req),
          meta
        });
      };

      // Admin login / logout / session / analytics APIs
      if (req.method === "GET" && pathname === "/api/admin/session") {
        sendJson(res, 200, { authenticated: adminAuth.isAuthenticated(req) }, { "Cache-Control": "no-store" });
        return;
      }

      if (req.method === "POST" && pathname === "/api/admin/login") {
        const body = await readJsonBody(req, 4096).catch(() => ({}));
        const attempt = adminAuth.tryPassword(req, body?.password);
        if (!attempt.ok) {
          sendJson(res, attempt.status, { error: attempt.error });
          return;
        }
        sendJson(
          res,
          200,
          { ok: true },
          {
            "Set-Cookie": adminAuth.buildSetCookieHeader(req),
            "Cache-Control": "no-store"
          }
        );
        return;
      }

      if (req.method === "POST" && pathname === "/api/admin/logout") {
        sendJson(
          res,
          200,
          { ok: true },
          {
            "Set-Cookie": adminAuth.buildClearCookieHeader(),
            "Cache-Control": "no-store"
          }
        );
        return;
      }

      if (pathname === "/api/admin/stats" && req.method === "GET") {
        if (!adminAuth.isAuthenticated(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const stats = store.getAdminDashboardStats();
        sendJson(
          res,
          200,
          {
            ...stats,
            nextcloud: {
              configured: nextcloud.isConfigured,
              baseDir: nextcloud.baseDir
            }
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      if (pathname.startsWith("/api/admin/cards/")) {
        if (!adminAuth.isAuthenticated(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const parts = pathname.slice("/api/admin/cards/".length).split("/").filter(Boolean);
        const targetSlug = decodeURIComponent(parts[0] || "");
        const subAction = parts[1] || "";

        if (req.method === "POST" && subAction === "permanent") {
          const unlocked = store.unlockPermanent(targetSlug, { adminOverride: true });
          if (unlocked.status !== "ok") {
            sendJson(res, 404, { error: "Card not found" });
            return;
          }
          const refreshed = store.getCardBySlug(targetSlug);
          const ncResult =
            refreshed.status === "ok" ? await runNextcloudArchiveForCard(refreshed.card) : { archived: false };
          sendJson(res, 200, { ok: true, isPermanent: true, nextcloud: ncResult });
          return;
        }

        if (req.method === "DELETE" && !subAction) {
          const delRes = store.adminDeleteCard(targetSlug);
          if (delRes.status !== "ok") {
            sendJson(res, 400, { error: delRes.status });
            return;
          }
          sendJson(res, 200, { ok: true, slug: targetSlug });
          return;
        }
      }

      const isAdminAllowed = () => {
        if (adminAuth.isAuthenticated(req)) return true;
        const explicitAdminSecret = String(env.ADMIN_PASSWORD || env.ADMIN_TOKEN || "").trim();
        if (explicitAdminSecret) return false;
        if (req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]) {
          return false;
        }
        return true;
      };

      if (req.method === "GET" && pathname === "/api/nextcloud/status") {
        if (!isAdminAllowed()) {
          sendJson(res, 403, { error: "Forbidden" });
          return;
        }
        sendJson(res, 200, {
          configured: nextcloud.isConfigured,
          baseDir: nextcloud.baseDir
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/nextcloud/test") {
        if (!isAdminAllowed()) {
          sendJson(res, 403, { error: "Forbidden" });
          return;
        }
        const result = await nextcloud.testConnection();
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      // 2a. Staging preview endpoint (for server-converted HEIC thumbnails in Studio)
      if (req.method === "GET" && pathname.startsWith("/api/uploads/staging/")) {
        const fname = path.basename(decodeURIComponent(pathname.slice("/api/uploads/staging/".length)));
        const fpath = path.join(store.stagingDir, fname);
        serveFileWithRange(req, res, fpath, "no-cache");
        return;
      }

      // 2. Streaming & Chunked Media Upload -> staging (Cloudflare Tunnel 100MB-limit safe!)
      if (req.method === "POST" && pathname === "/api/uploads") {
        const rawName = decodeURIComponent(req.headers["x-file-name"] || "upload.jpg");
        let ext = path.extname(rawName).toLowerCase();
        if (!ALLOWED_MEDIA_EXTS.has(ext)) {
          const ct = String(req.headers["content-type"] || "").toLowerCase();
          if (ct.includes("heic") || ct.includes("heif")) ext = ".heic";
          else if (ct.includes("video/quicktime")) ext = ".mov";
          else if (ct.includes("video/webm")) ext = ".webm";
          else if (ct.includes("video/")) ext = ".mp4";
          else if (ct.includes("png")) ext = ".png";
          else if (ct.includes("webp")) ext = ".webp";
          else if (ct.includes("gif")) ext = ".gif";
          else ext = ".jpg";
        }

        const rawUploadId = String(req.headers["x-upload-id"] || "").replace(/[^a-zA-Z0-9_-]/g, "");
        const chunkIndex = req.headers["x-chunk-index"] !== undefined ? Number(req.headers["x-chunk-index"]) : null;
        const totalChunks = req.headers["x-total-chunks"] !== undefined ? Number(req.headers["x-total-chunks"]) : null;

        const isChunked = Boolean(rawUploadId && chunkIndex !== null && totalChunks && totalChunks > 1);
        let tempId = isChunked ? `${rawUploadId}${ext}` : `${crypto.randomUUID()}${ext}`;
        let destPath = path.join(store.stagingDir, tempId);

        const { bavail, bsize } = fs.statfsSync(store.stagingDir);
        if (bavail * bsize < minFreeBytes) {
          console.error("[Disk Full] uploads are refused until there is more free space");
          sendJson(res, 507, { error: "目前暫時不能上傳檔案，請晚點再試" });
          return;
        }
        if (!takeUpload(visitorOf(req), Number(req.headers["content-length"]) || MAX_UPLOAD_BYTES)) {
          sendJson(res, 429, { error: "今天上傳的檔案太多了，請明天再試" });
          return;
        }

        const sentOffset = req.headers["x-chunk-offset"];
        const written = await receiveFile(req, destPath, {
          isFirst: !isChunked || chunkIndex === 0,
          offset: sentOffset === undefined ? undefined : Number(sentOffset)
        });

        const isComplete = !isChunked || chunkIndex === totalChunks - 1;
        let convertedFromHeic = false;
        if (isComplete && (ext === ".heic" || ext === ".heif")) {
          const convertedPath = await heicToJpeg(destPath);
          fs.rmSync(destPath, { force: true });
          if (!convertedPath) {
            // Most phones and computers cannot show HEIC, so the recipient would see an empty frame
            sendJson(res, 422, { error: "這張 HEIC 照片讀不出來，請先存成 JPG 再上傳" });
            return;
          }
          destPath = convertedPath;
          tempId = path.basename(convertedPath);
          ext = ".jpg";
          convertedFromHeic = true;
        }

        const totalSize = fs.existsSync(destPath) ? fs.statSync(destPath).size : written;
        sendJson(res, 201, {
          stagingId: tempId,
          previewUrl: `/api/uploads/staging/${encodeURIComponent(tempId)}`,
          convertedFromHeic,
          size: totalSize,
          chunkIndex,
          complete: isComplete,
          ext
        });
        return;
      }

      // 3. Create & Publish Birthday Card
      if (req.method === "POST" && pathname === "/api/cards") {
        const body = await readJsonBody(req);
        const input = body.payload || {};

        if (!input.recipientName && !input.headline && !input.letterBody) {
          sendJson(res, 400, { error: "請至少填寫收件人或祝福內容" });
          return;
        }
        if (!takeCard(visitorOf(req))) {
          sendJson(res, 429, { error: "這個網路剛做了很多張卡片，請一小時後再試" });
          return;
        }

        // Uploads wait in staging until a card takes them. Publishing again after more editing finds the files
        // already used in the creator's previous card, proven by its manage token.
        const photos = Array.isArray(input.photos) ? input.photos.slice(0, 12) : [];
        const wanted = new Set([...photos.map((p) => p?.stagingId), input.video?.stagingId, input.mainGift?.stagingId].filter(Boolean));
        const previous = body.previous?.slug ? store.getCardBySlug(String(body.previous.slug)) : null;
        const previousId = previous?.status === "ok" && store.isCardOwner(previous.card, body.previous.manageToken) ? previous.card.id : null;
        const sources = new Map();
        for (const stagingId of wanted) {
          // Only names that /api/uploads hands out: one plain file with a known media extension
          if (typeof stagingId !== "string" || !/^[\w-]+\.[a-z0-9]+$/.test(stagingId)) continue;
          if (!ALLOWED_MEDIA_EXTS.has(path.extname(stagingId))) continue;
          // The creator's own card comes first: its file names are visible to anyone who opened it, so a
          // waiting upload with the same name may be someone else's.
          const used = resolveCardFile(`/media/${previousId}/${stagingId}`, { uploadsDir: store.uploadsDir, cardId: previousId });
          const staged = path.join(store.stagingDir, stagingId);
          if (used) sources.set(stagingId, { source: used, isStaged: false });
          else if (fs.statSync(staged, { throwIfNoEntry: false })?.isFile()) sources.set(stagingId, { source: staged, isStaged: true });
        }
        const missing = [...wanted].filter((stagingId) => !sources.has(stagingId));
        if (missing.length) {
          sendJson(res, 409, { error: `有 ${missing.length} 個照片或影片的檔案已經不在了，請移除後重新加入`, missing });
          return;
        }

        // Create card row & media folder first
        const created = store.createCard({
          preferredSlug: body.preferredSlug,
          payload: {},
          passcode: body.passcode,
          customForeverCode: body.foreverCode,
          retentionDays: 30,
          isPermanent: false
        });

        const files = {}; // stagingId -> this card's own address for it
        for (const [stagingId, { source, isStaged }] of sources) {
          const target = path.join(created.cardMediaDir, stagingId);
          if (isStaged) {
            fs.renameSync(source, target);
          } else {
            // A hard link takes no extra space, and either card can be deleted without touching the other
            try {
              fs.linkSync(source, target);
            } catch (_) {
              fs.copyFileSync(source, target);
            }
          }
          files[stagingId] = `/media/${created.id}/${stagingId}`;
        }

        // Process photos
        const finalPhotos = [];
        for (const p of photos) {
          const mediaUrl = files[p?.stagingId];
          if (mediaUrl) {
            finalPhotos.push({
              url: mediaUrl,
              caption: String(p.caption || "").slice(0, 140),
              dateTag: String(p.dateTag || "").slice(0, 32)
            });
          }
        }

        // Process video
        let finalVideo = null;
        if (input.video) {
          const videoUrl = files[input.video.stagingId];
          if (videoUrl) {
            finalVideo = {
              url: videoUrl,
              caption: String(input.video.caption || "").slice(0, 160)
            };
          }
        }

        // Process mainGift optional image
        const giftImageUrl = files[input.mainGift?.stagingId] || "";

        const cleanPayload = {
          presetId: String(input.presetId || "custom").slice(0, 24),
          themeId: String(input.themeId || "cat-atelier"),
          recipientName: String(input.recipientName || "最親愛的妳").slice(0, 60),
          senderName: String(input.senderName || "最愛妳的人").slice(0, 60),
          celebrationDate: String(input.celebrationDate || getTodayDateParts().dotDate).slice(0, 32),
          headline: String(input.headline || "").slice(0, 90),
          subtitle: String(input.subtitle || "").slice(0, 180),
          musicStyle: String(input.musicStyle || "music-box"),
          candleWishText: String(input.candleWishText || "").slice(0, 200),
          passcodeHint: String(input.passcodeHint || "").slice(0, 80),
          photos: finalPhotos,
          video: finalVideo,
          letterBody: String(input.letterBody || "").slice(0, 6000),
          letterPs: String(input.letterPs || "").slice(0, 600),
          giftRevealStyle: input.giftRevealStyle === "scratch" ? "scratch" : "unbox",
          mainGift: {
            badgeText: String(input.mainGift?.badgeText || "🎁 BIRTHDAY SURPRISE").slice(0, 60),
            title: String(input.mainGift?.title || "").slice(0, 100),
            description: String(input.mainGift?.description || "").slice(0, 800),
            clueOrUrl: String(input.mainGift?.clueOrUrl || "").slice(0, 400),
            imageUrl: giftImageUrl
          },
          vouchers: Array.isArray(input.vouchers)
            ? input.vouchers.slice(0, 6).map((v) => ({
                // Empty icon = the card shows its theme's motif (🐾 for cat themes, 🐚 for the seaside)
                icon: String(v?.icon || "").slice(0, 8),
                title: String(v?.title || "").slice(0, 80),
                note: String(v?.note || "").slice(0, 120)
              }))
            : []
        };

        store.updateCardPayload(created.id, cleanPayload);
        logVisitorEvent("card_create", created.slug, {
          themeId: cleanPayload.themeId,
          presetId: cleanPayload.presetId
        });

        const shareUrl = `${origin}/c/${encodeURIComponent(created.slug)}`;
        const theme = getTheme(cleanPayload.themeId);
        const qrSvg = renderBoutiqueQrSvg(shareUrl, {
          fg: theme.isDark ? "#0F1524" : theme.colors.ink,
          bg: "#FFFDF9",
          accent: theme.isDark ? "#B8893A" : theme.colors.accent
        });

        sendJson(res, 201, {
          slug: created.slug,
          shareUrl,
          createdAt: created.createdAt,
          expiresAt: created.expiresAt,
          isPermanent: created.isPermanent,
          foreverCode: created.foreverCode,
          manageToken: created.manageToken,
          files,
          qrSvg
        }, cardAccess.unlockCookie(req, store.getCardBySlug(created.slug).card));
        return;
      }

      // 4. Card API routes: /api/cards/:slug[/action]
      if (pathname.startsWith("/api/cards/")) {
        const rest = pathname.slice("/api/cards/".length).split("/").filter(Boolean);
        const slug = decodeURIComponent(rest[0] || "");
        const action = rest[1] || "";

        if (req.method === "GET" && !action) {
          if (isDemoSlug(slug)) {
            logVisitorEvent("demo_view", slug);
            const demoCard = buildDynamicDemoCard({
              slug,
              role: urlObj.searchParams.get("role")
            });
            sendJson(res, 200, demoCard, { "Cache-Control": "no-store" });
            return;
          }

          // The creator previewing their own card (identified by the manage token kept on their device)
          // should not count as a view or show up in the recipient funnel.
          const previewToken = String(req.headers["x-pm-manage-token"] || "").trim();
          const found = store.getCardBySlug(slug);
          if (found.status === "expired") {
            sendJson(res, 410, { error: "Card expired", expiredAt: found.expiredAt });
            return;
          }
          if (found.status !== "ok") {
            sendJson(res, 404, { error: "Card not found" });
            return;
          }
          const c = found.card;
          const isOwnerPreview = Boolean(previewToken) && store.isCardOwner(c, previewToken);
          if (!isOwnerPreview) {
            store.recordCardView(c);
            logVisitorEvent("card_view", slug);
          }
          const publicPayload = c.requiresPasscode
            ? {
                themeId: c.payload.themeId,
                recipientName: c.payload.recipientName,
                celebrationDate: c.payload.celebrationDate,
                headline: lockedHeadline(c.payload),
                passcodeHint: c.payload.passcodeHint,
                musicStyle: c.payload.musicStyle
              }
            : c.payload;

          sendJson(res, 200, {
            slug: c.slug,
            payload: publicPayload,
            requiresPasscode: c.requiresPasscode,
            createdAt: c.createdAt,
            expiresAt: c.expiresAt,
            isPermanent: c.isPermanent,
            viewsCount: c.viewsCount,
            giftClaimedAt: c.giftClaimedAt,
            voucherClaims: c.requiresPasscode ? {} : c.voucherClaims || {},
            isOwnerPreview
          });
          return;
        }

        if (req.method === "POST" && action === "verify") {
          const body = await readJsonBody(req);
          const found = store.getCardBySlug(slug);
          if (found.status !== "ok") {
            sendJson(res, 404, { error: "Not found" });
            return;
          }
          const card = found.card;
          // Accept the passcode itself, a remembered unlock token from an earlier visit, or the creator's manage token
          let granted =
            !card.requiresPasscode ||
            (body.unlockToken !== undefined && store.verifyUnlockToken(card, body.unlockToken)) ||
            (body.manageToken !== undefined && store.isCardOwner(card, body.manageToken));
          if (!granted) {
            const attempt = cardAccess.checkPasscode(req, card, body.passcode);
            if (attempt.waitMinutes) {
              sendJson(res, 429, { error: `試太多次了，請約 ${attempt.waitMinutes} 分鐘後再試` });
              return;
            }
            granted = attempt.granted;
          }
          if (!granted) {
            sendJson(res, 403, { error: "Invalid passcode" });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            payload: card.payload,
            voucherClaims: card.voucherClaims || {},
            unlockToken: store.issueUnlockToken(card)
          }, { "Cache-Control": "no-store", ...cardAccess.unlockCookie(req, card) });
          return;
        }

        if (req.method === "POST" && action === "permanent") {
          const body = await readJsonBody(req);
          const unlocked = store.unlockPermanent(slug, {
            foreverCode: body.foreverCode,
            manageToken: body.manageToken
          });
          if (unlocked.status !== "ok") {
            sendJson(res, 403, { error: "Invalid forever code" });
            return;
          }
          logVisitorEvent("permanent_seal", slug);
          const refreshed = store.getCardBySlug(slug);
          const ncResult = refreshed.status === "ok"
            ? await runNextcloudArchiveForCard(refreshed.card)
            : { archived: false };
          sendJson(res, 200, { ok: true, isPermanent: true, nextcloud: ncResult });
          return;
        }

        if (req.method === "POST" && action === "archive-nextcloud") {
          const body = await readJsonBody(req);
          const found = store.getCardBySlug(slug);
          if (found.status !== "ok") {
            sendJson(res, 404, { error: "Card not found" });
            return;
          }
          const codeOk =
            body.foreverCode &&
            String(body.foreverCode).trim().toUpperCase() === String(found.card.foreverCode).toUpperCase();
          const tokenOk = body.manageToken && String(body.manageToken).trim() === found.card.manageToken;
          if (!codeOk && !tokenOk) {
            sendJson(res, 403, { error: "Invalid authorization" });
            return;
          }
          const ncResult = await runNextcloudArchiveForCard(found.card);
          sendJson(res, ncResult.archived ? 200 : 400, { ok: Boolean(ncResult.archived), nextcloud: ncResult });
          return;
        }

        if (req.method === "POST" && action === "claim") {
          const body = await readJsonBody(req).catch(() => ({}));
          if (isDemoSlug(slug)) {
            const now = Date.now();
            if (body && body.voucherIndex !== undefined) {
              sendJson(res, 200, {
                status: "ok",
                voucherIndex: Number(body.voucherIndex),
                claimedAt: now,
                isDemo: true
              });
              return;
            }
            sendJson(res, 200, { status: "ok", giftClaimedAt: now, isDemo: true });
            return;
          }

          const target = store.getCardBySlug(slug);
          if (target.status === "ok" && !cardAccess.isUnlocked(req, target.card)) {
            sendJson(res, 403, { error: "請先輸入開信密碼" });
            return;
          }

          if (body && body.voucherIndex !== undefined) {
            const claimed = store.claimVoucher(slug, body.voucherIndex);
            if (claimed.status !== "ok") {
              sendJson(res, 400, { error: "Invalid voucher" });
              return;
            }
            logVisitorEvent("voucher_redeem", slug, { voucherIndex: claimed.voucherIndex });
            sendJson(res, 200, claimed);
            return;
          }

          const claimed = store.claimGift(slug);
          sendJson(res, 200, claimed);
          return;
        }

        if (req.method === "POST" && action === "events") {
          const body = await readJsonBody(req, 16 * 1024).catch(() => ({}));
          const evType = String(body.eventType || "").trim();
          // voucher_redeem is already logged server-side on /claim to avoid duplicates
          if (evType && evType !== "voucher_redeem") {
            logVisitorEvent(evType, slug, body.meta || null);
          }
          sendJson(res, 200, { ok: true });
          return;
        }

        if (req.method === "GET" && action === "qr.svg") {
          const shareUrl = `${origin}/c/${encodeURIComponent(slug)}`;
          const svg = renderBoutiqueQrSvg(shareUrl);
          res.writeHead(200, { "Content-Type": "image/svg+xml" });
          res.end(svg);
          return;
        }

        if (req.method === "GET" && action === "capsule") {
          let targetCard = null;
          if (isDemoSlug(slug)) {
            targetCard = buildDynamicDemoCard({
              slug,
              role: urlObj.searchParams.get("role")
            });
          } else {
            const found = store.getCardBySlug(slug);
            if (found.status !== "ok") {
              res.writeHead(404);
              res.end("Card not found or expired");
              return;
            }
            if (!cardAccess.isUnlocked(req, found.card)) {
              res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
              res.end("這張卡片有開信密碼。請先打開卡片輸入密碼，再下載收藏檔。");
              return;
            }
            targetCard = found.card;
          }
          const capsule = buildOfflineCapsule({
            card: targetCard,
            publicDir: PUBLIC_DIR,
            uploadsDir: store.uploadsDir
          });
          if (!isDemoSlug(slug)) {
            logVisitorEvent("keepsake_save", slug, { kind: "capsule" });
          }
          const recipient = (targetCard.payload.recipientName || "birthday").replace(/[^\w\u4e00-\u9fff-]+/g, "");
          const fileLabel = encodeURIComponent(`${recipient}-生日收藏卡.html`);
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": capsule.size,
            "Cache-Control": "private, no-store",
            "Content-Disposition": `attachment; filename="birthday-card.html"; filename*=UTF-8''${fileLabel}`
          });
          // A download that is cancelled halfway closes the files it was reading
          pipeline(capsule.stream(), res, (err) => {
            if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error("[Capsule Export Error]", err);
          });
          return;
        }
      }

      // 5. Media streaming with HTTP 206 Byte-Range support (iOS Safari video compatible)
      if (req.method === "GET" && pathname.startsWith("/media/")) {
        const parts = pathname.slice("/media/".length).split("/").filter(Boolean);
        if (parts.length === 2) {
          const mediaPath = resolveCardFile(pathname, { uploadsDir: store.uploadsDir, cardId: parts[0] });
          if (mediaPath) {
            serveFileWithRange(req, res, mediaPath, "public, max-age=86400");
            return;
          }
        }
      }

      // 6. Recipient Card Page (/c/:slug) with Dynamic Open Graph tags for LINE / iMessage previews
      if (req.method === "GET" && pathname.startsWith("/c/")) {
        const slug = decodeURIComponent(pathname.slice("/c/".length).split("/")[0] || "");
        const template = fs.readFileSync(path.join(PUBLIC_DIR, "card.html"), "utf8");

        const isDemo = isDemoSlug(slug);
        let ogTitle = isDemo ? "生日卡片示範｜拾光貓語 Purrfect Memoir" : "拾光貓語 · 專屬生日驚喜卡片";
        let ogDesc = isDemo
          ? "拾光貓語的示範生日卡：點開封蠟，體驗吹蠟燭、拍立得相冊、手寫信與拆禮物互動。免費製作自己的卡片。"
          : "有一份專屬的溫暖生日祝福與驚喜禮物，點擊封蠟開啟 ✨";
        let ogImage = `${origin}/assets/themes/cat-atelier/hero.jpg`;
        let seal = "";

        if (!isDemoSlug(slug)) {
          const found = store.getCardBySlug(slug);
          if (found.status === "ok") {
            const p = found.card.payload;
            const th = getTheme(p.themeId);
            // A passcode card previews the same sealed-envelope line its own page shows before unlocking
            const locked = found.card.requiresPasscode;
            ogTitle = locked
              ? lockedHeadline(p)
              : p.headline || `祝 ${p.recipientName || "你"} 生日快樂 ✨`;
            ogDesc = (!locked && p.subtitle) || "輕觸封蠟印章，開啟專屬生日回憶與驚喜禮物 🐾";
            ogImage = `${origin}${th.assets.hero}`;
            seal = th.assets.seal.replace(/\.jpg$/, ".webp");
          }
        }

        const html = template
          .replaceAll("__OG_TITLE__", escapeAttr(ogTitle))
          .replaceAll("__OG_DESC__", escapeAttr(ogDesc))
          .replaceAll("__OG_IMAGE__", escapeAttr(ogImage))
          .replaceAll("__ROBOTS__", isDemo ? "index,follow,max-image-preview:large" : "noindex")
          .replaceAll("__CANONICAL__", isDemo ? `\n  <link rel="canonical" href="${escapeAttr(origin)}/c/demo" />` : "")
          .replace("__SEAL_PRELOAD__", seal && `  <link rel="preload" as="image" href="${escapeAttr(seal)}" fetchpriority="high" />\n`)
          .replaceAll("__ASSET_VER__", ASSET_VERSION);

        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          ...(isDemo ? {} : { "X-Robots-Tag": "noindex" })
        });
        res.end(html);
        return;
      }

      // 7. Admin Page (/admin) & Static Public Files
      if (req.method === "GET" && (pathname === "/admin" || pathname === "/admin/")) {
        const adminHtmlPath = path.join(PUBLIC_DIR, "admin.html");
        const html = fs.readFileSync(adminHtmlPath, "utf8").replaceAll("__ASSET_VER__", ASSET_VERSION);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Robots-Tag": "noindex, nofollow"
        });
        res.end(html);
        return;
      }

      if (req.method === "GET") {
        const textFile = publicTextFile(pathname, origin);
        if (textFile) {
          res.writeHead(200, { "Content-Type": textFile[0], "Cache-Control": "public, max-age=3600" });
          res.end(textFile[1]);
          return;
        }
        if (pathname === "/" && !isProbe) {
          logVisitorEvent("studio_visit");
        }
        const relPath = pathname === "/" ? "index.html" : pathname === "/wishes" ? "wishes.html" : pathname.replace(/^\/+/, "");
        const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
        const fullPath = path.join(PUBLIC_DIR, safePath);
        if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          const ext = path.extname(fullPath).toLowerCase();
          if (ext === ".html") {
            // A query string always gets the plain page, so the ad only appears on the canonical address.
            const adParts = adSlot && req.url === "/wishes" ? /<!--\/?ad-->/g : /<!--ad-->[\s\S]*?<!--\/ad-->/g;
            const html = fs
              .readFileSync(fullPath, "utf8")
              .replace(adParts, "")
              .replace("__SLOT__", adSlot)
              .replaceAll("__ASSET_VER__", ASSET_VERSION)
              .replace("__STATS__", () => STATS_BLOCK)
              .replaceAll("__ORIGIN__", escapeAttr(origin));
            res.writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store, no-cache, must-revalidate",
              // Raw templates (/card.html, /admin.html, /index.html) are not pages in their own right.
              ...(PAGES[pathname] ? {} : { "X-Robots-Tag": "noindex" })
            });
            res.end(html);
            return;
          }
          const isCodeAsset = ext === ".css" || ext === ".js" || ext === ".mjs";
          // A URL carrying the current version never changes content, so it can be kept for good.
          const isPinned = isCodeAsset && urlObj.searchParams.get("v") === ASSET_VERSION;
          serveFileWithRange(
            req,
            res,
            fullPath,
            isPinned
              ? "public, max-age=31536000, immutable"
              : isCodeAsset ? "no-store, no-cache, must-revalidate" : "public, max-age=86400"
          );
          return;
        }
      }

      if (req.method === "GET" && !/^\/(api|media)\//.test(pathname)) {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
        res.end(`<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta name="robots" content="noindex" /><title>找不到這個頁面｜拾光貓語</title><link rel="stylesheet" href="/styles/studio.css?v=${ASSET_VERSION}" /></head><body><main class="st-reading"><section class="st-card st-about"><h1 class="st-about-title">找不到這個頁面</h1><p>連結可能打錯了。</p><p><a class="st-btn st-btn-primary" href="/">做一張生日卡片</a></p></section></main></body></html>`);
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
    } catch (err) {
      console.error("[Server Error]", err);
      if (!res.headersSent) {
        sendJson(res, err.status || 500, { error: err.message || "Internal server error" });
      }
    }
  };

  const server = http.createServer(handler);

  return { server, store, adminAuth, handler };
}

// Start server when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3210;
  const { server, store } = createAppServer();
  // Docker sends SIGTERM on redeploy and kills the container after 30 seconds.
  // Running uploads and Nextcloud backups get up to 25 seconds to finish; otherwise the server stops at once.
  const stop = () => {
    server.close(() => {
      store.db.close();
      process.exit(0);
    });
    setTimeout(() => server.closeAllConnections(), 25_000).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  server.listen(port, () => {
    console.log(`🐾 拾光貓語 Purrfect Memoir 已啟動：http://localhost:${port}`);
    console.log(`🎂 預覽成品範例生日卡：http://localhost:${port}/c/demo`);
  });
}
