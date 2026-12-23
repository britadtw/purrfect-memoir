import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import { pipeline } from "node:stream";
import { resolveCardFile } from "./media-path.mjs";

/**
 * Zero-dependency Nextcloud WebDAV Client & Keepsake Archiver
 * Supports:
 *  - Auto-detecting internal Nextcloud WebDAV user folder ID via OCS API (handles email logins cleanly)
 *  - Recursive MKCOL directory creation
 *  - Streaming / Buffer PUT uploads for Time Capsule .html, readable letter .txt, metadata .json, photos, and videos
 */

function encodeWebDavPath(p) {
  return String(p || "")
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function rawHttpRequest(urlStr, { method = "GET", headers = {}, body = null, timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === "https:" ? https : http;

    const req = lib.request(
      u,
      {
        method,
        headers: {
          "User-Agent": "PurrfectMemoir-WebDAV/1.0",
          ...headers
        },
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            buffer,
            text: () => buffer.toString("utf8")
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Nextcloud request timeout (${method} ${u.pathname})`));
    });
    req.on("error", reject);

    if (body) {
      if (typeof body === "string" || Buffer.isBuffer(body)) {
        req.end(body);
      } else if (typeof body.pipe === "function") {
        // A file that cannot be read must end this request, not the whole server
        pipeline(body, req, (err) => err && reject(err));
      } else {
        req.end();
      }
    } else {
      req.end();
    }
  });
}

export function createNextcloudArchiver({ env = process.env, requestFn = rawHttpRequest } = {}) {
  const baseUrl = String(env.NEXTCLOUD_URL || "").trim().replace(/\/+$/, "");
  const username = String(env.NEXTCLOUD_USERNAME || "").trim();
  const appPassword = String(env.NEXTCLOUD_APP_PASSWORD || "").trim();
  const explicitDavUser = String(env.NEXTCLOUD_WEBDAV_USER || "").trim();
  const baseDir = "/" + String(env.NEXTCLOUD_BASE_DIR || "/Birthday-Memoirs").trim().replace(/^\/+|\/+$/g, "");

  let cachedDavUserId = explicitDavUser || null;

  const isConfigured = Boolean(baseUrl && username && appPassword);

  function getAuthHeader() {
    const token = Buffer.from(`${username}:${appPassword}`, "utf8").toString("base64");
    return `Basic ${token}`;
  }

  async function resolveDavUserId() {
    if (cachedDavUserId) return cachedDavUserId;
    try {
      const res = await requestFn(`${baseUrl}/ocs/v2.php/cloud/user?format=json`, {
        method: "GET",
        headers: {
          Authorization: getAuthHeader(),
          "OCS-APIRequest": "true",
          Accept: "application/json"
        },
        timeoutMs: 10000
      });
      if (res.status >= 200 && res.status < 300) {
        const parsed = JSON.parse(res.text());
        const id = parsed?.ocs?.data?.id;
        if (id) {
          cachedDavUserId = String(id);
          return cachedDavUserId;
        }
      }
    } catch (_) {
      // Fallback to username if OCS endpoint is restricted
    }
    cachedDavUserId = username;
    return cachedDavUserId;
  }

  async function buildDavUrl(remotePath) {
    const userId = await resolveDavUserId();
    const encodedUser = encodeURIComponent(userId);
    const encodedRel = encodeWebDavPath(remotePath);
    return `${baseUrl}/remote.php/dav/files/${encodedUser}/${encodedRel}`;
  }

  async function testConnection() {
    if (!isConfigured) {
      return {
        configured: false,
        ok: false,
        baseDir,
        message: "尚未設定 NEXTCLOUD_URL / NEXTCLOUD_USERNAME / NEXTCLOUD_APP_PASSWORD"
      };
    }
    try {
      const rootUrl = await buildDavUrl("");
      const res = await requestFn(rootUrl, {
        method: "PROPFIND",
        headers: {
          Authorization: getAuthHeader(),
          Depth: "0"
        },
        timeoutMs: 12000
      });
      if (res.status === 207 || (res.status >= 200 && res.status < 300)) {
        const userId = await resolveDavUserId();
        return {
          configured: true,
          ok: true,
          userId,
          baseDir,
          baseUrl,
          message: `連線成功（帳號：${userId}，歸檔目錄：${baseDir}）`
        };
      }
      return {
        configured: true,
        ok: false,
        baseDir,
        status: res.status,
        message: `Nextcloud 回應狀態碼 ${res.status}，請檢查應用程式密碼與網址`
      };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        baseDir,
        message: `無法連線至 Nextcloud：${err.message}`
      };
    }
  }

  async function ensureRemoteDirectory(remoteDir) {
    const segments = String(remoteDir || "").split("/").filter(Boolean);
    let current = "";
    for (const seg of segments) {
      current += `/${seg}`;
      const url = await buildDavUrl(current);
      const res = await requestFn(url, {
        method: "MKCOL",
        headers: { Authorization: getAuthHeader() },
        timeoutMs: 15000
      });
      // 201 Created = new folder; 405 Method Not Allowed = folder already exists
      if (res.status !== 201 && res.status !== 405 && (res.status < 200 || res.status >= 300)) {
        throw new Error(`無法在 Nextcloud 建立資料夾 ${current} (HTTP ${res.status})`);
      }
    }
  }

  async function uploadBuffer(remoteFilePath, buffer, contentType = "application/octet-stream") {
    const url = await buildDavUrl(remoteFilePath);
    const res = await requestFn(url, {
      method: "PUT",
      headers: {
        Authorization: getAuthHeader(),
        "Content-Type": contentType,
        "Content-Length": buffer.length
      },
      body: buffer,
      timeoutMs: 120000
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`上傳檔案至 Nextcloud 失敗 ${remoteFilePath} (HTTP ${res.status})`);
    }
  }

  async function uploadDiskFile(remoteFilePath, localFilePath) {
    const { size } = fs.statSync(localFilePath);
    await uploadStream(remoteFilePath, { size, stream: () => fs.createReadStream(localFilePath) });
  }

  async function uploadStream(remoteFilePath, { size, stream }, contentType = "application/octet-stream") {
    const url = await buildDavUrl(remoteFilePath);
    const res = await requestFn(url, {
      method: "PUT",
      headers: {
        Authorization: getAuthHeader(),
        "Content-Type": contentType,
        "Content-Length": size
      },
      body: stream(),
      timeoutMs: 300000
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`串流上傳媒體至 Nextcloud 失敗 ${remoteFilePath} (HTTP ${res.status})`);
    }
  }

  function buildReadableLetterTxt(card) {
    const p = card.payload || {};
    const lines = [
      `========================================`,
      `  ${p.headline || `祝 ${p.recipientName || "妳"} 生日快樂`}`,
      `========================================`,
      `紀念日期：${p.celebrationDate || ""}`,
      `收件人：${p.recipientName || ""}`,
      `署名：${p.senderName || ""}`,
      `卡片代號：${card.slug}`,
      ``,
      `【寫給妳的話】`,
      `${p.letterBody || ""}`,
      ``
    ];
    if (p.letterPs) {
      lines.push(`P.S. ${p.letterPs}`, ``);
    }
    if (p.candleWishText) {
      lines.push(`【生日燭光許願祝福】`, `${p.candleWishText}`, ``);
    }
    if (p.mainGift?.title) {
      lines.push(
        `【專屬生日禮物】`,
        `名稱：${p.mainGift.title}`,
        `說明：${p.mainGift.description || ""}`,
        `線索／連結：${p.mainGift.clueOrUrl || ""}`,
        ``
      );
    }
    if (Array.isArray(p.vouchers) && p.vouchers.length > 0) {
      const claims = card.voucherClaims || {};
      lines.push(`【專屬心意兌換券】`);
      p.vouchers.forEach((v, i) => {
        const claimInfo = claims[String(i)];
        const claimTag = claimInfo?.claimedAt
          ? ` [已於 ${new Date(claimInfo.claimedAt).toISOString().slice(0, 16).replace("T", " ")} 兌換]`
          : "";
        lines.push(`${i + 1}. ${v.icon || "🐾"} ${v.title}${v.note ? `（${v.note}）` : ""}${claimTag}`);
      });
      lines.push(``);
    }
    return lines.join("\n");
  }

  async function archiveCardToNextcloud({ card, capsule, uploadsDir }) {
    if (!isConfigured) {
      return { archived: false, skipped: true, reason: "Nextcloud 尚未設定" };
    }

    const p = card.payload || {};
    const safeDate = String(p.celebrationDate || "birthday")
      .replace(/[^0-9a-zA-Z_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "card";
    const safeRecipient = String(p.recipientName || "memoir")
      .replace(/[\\/:*?"<>|]+/g, "")
      .trim()
      .slice(0, 24) || "memoir";

    const cardFolder = `${baseDir}/${safeDate}-${card.slug}-${safeRecipient}`;
    await ensureRemoteDirectory(cardFolder);

    const uploadedFiles = [];

    // 1. Standalone Permanent Offline Time Capsule HTML
    const capsuleName = `${safeRecipient}-生日時光膠囊-永久離線版.html`;
    await uploadStream(`${cardFolder}/${capsuleName}`, capsule, "text/html; charset=utf-8");
    uploadedFiles.push(capsuleName);

    // 2. Human-readable Birthday Letter TXT
    const letterTxt = buildReadableLetterTxt(card);
    await uploadBuffer(`${cardFolder}/信件與禮物紀錄.txt`, Buffer.from(letterTxt, "utf8"), "text/plain; charset=utf-8");
    uploadedFiles.push("信件與禮物紀錄.txt");

    // 3. Metadata JSON backup
    const metaJson = JSON.stringify(
      {
        slug: card.slug,
        archivedAt: new Date().toISOString(),
        payload: p
      },
      null,
      2
    );
    await uploadBuffer(`${cardFolder}/card-metadata.json`, Buffer.from(metaJson, "utf8"), "application/json; charset=utf-8");
    uploadedFiles.push("card-metadata.json");

    // Only this card's own uploads are archived
    const resolveLocalMedia = (mediaUrl) => resolveCardFile(mediaUrl, { uploadsDir, cardId: card.id });

    // 4. Original Uploaded Photos
    if (Array.isArray(p.photos) && p.photos.length > 0) {
      let hasLocalPhoto = false;
      for (let i = 0; i < p.photos.length; i++) {
        const localFp = resolveLocalMedia(p.photos[i]?.url);
        if (!localFp) continue;
        if (!hasLocalPhoto) {
          await ensureRemoteDirectory(`${cardFolder}/photos`);
          hasLocalPhoto = true;
        }
        const ext = path.extname(localFp) || ".jpg";
        const remotePhotoName = `photo-${String(i + 1).padStart(2, "0")}${ext}`;
        await uploadDiskFile(`${cardFolder}/photos/${remotePhotoName}`, localFp);
        uploadedFiles.push(`photos/${remotePhotoName}`);
      }
    }

    // 5. Original Uploaded Video
    if (p.video?.url) {
      const localVid = resolveLocalMedia(p.video.url);
      if (localVid) {
        await ensureRemoteDirectory(`${cardFolder}/video`);
        const ext = path.extname(localVid) || ".mp4";
        const remoteVidName = `birthday-video${ext}`;
        await uploadDiskFile(`${cardFolder}/video/${remoteVidName}`, localVid);
        uploadedFiles.push(`video/${remoteVidName}`);
      }
    }

    // 6. Optional Gift Image
    if (p.mainGift?.imageUrl) {
      const localGiftImg = resolveLocalMedia(p.mainGift.imageUrl);
      if (localGiftImg) {
        const ext = path.extname(localGiftImg) || ".jpg";
        const remoteGiftName = `gift-image${ext}`;
        await uploadDiskFile(`${cardFolder}/${remoteGiftName}`, localGiftImg);
        uploadedFiles.push(remoteGiftName);
      }
    }

    return {
      archived: true,
      folderPath: cardFolder,
      filesCount: uploadedFiles.length,
      uploadedFiles
    };
  }

  return {
    isConfigured,
    baseDir,
    baseUrl,
    testConnection,
    archiveCardToNextcloud
  };
}
