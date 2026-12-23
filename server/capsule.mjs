import fs from "node:fs";
import path from "node:path";
import { getTheme } from "../public/js/themes.mjs";
import { resolveCardFile } from "./media-path.mjs";

function stripEsmSyntax(code) {
  return code
    .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^\s*export\s+(async\s+function|function|const|let)/gm, "$1");
}

function guessMime(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".mp4" || ext === ".m4v") return "video/mp4";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".webm") return "video/webm";
  return "image/jpeg";
}

export function compileOfflineCapsuleHtml({ card, publicDir, uploadsDir }) {
  const payload = card.payload || {};
  const theme = getTheme(payload.themeId);

  const css = fs.readFileSync(path.join(publicDir, "styles", "card.css"), "utf8");
  const themesJs = stripEsmSyntax(fs.readFileSync(path.join(publicDir, "js", "themes.mjs"), "utf8"));
  const audioJs = stripEsmSyntax(fs.readFileSync(path.join(publicDir, "js", "audio-box.mjs"), "utf8"));
  const posterJs = stripEsmSyntax(fs.readFileSync(path.join(publicDir, "js", "poster-export.mjs"), "utf8"));
  const engineJs = stripEsmSyntax(fs.readFileSync(path.join(publicDir, "js", "card-engine.mjs"), "utf8"));

  // Collect all asset URLs referenced by theme & user uploads
  const urlsToEmbed = new Set([
    theme.assets.hero,
    theme.assets.seal,
    theme.assets.gift,
    theme.assets.vignette
  ]);

  if (Array.isArray(payload.photos)) {
    for (const p of payload.photos) {
      if (p?.url) urlsToEmbed.add(p.url);
    }
  }
  if (payload.mainGift?.imageUrl) {
    urlsToEmbed.add(payload.mainGift.imageUrl);
  }
  if (payload.video?.url) {
    urlsToEmbed.add(payload.video.url);
  }

  const embeddedBlobs = {};
  for (const url of urlsToEmbed) {
    if (!url || typeof url !== "string") continue;
    const diskPath = resolveCardFile(url, { publicDir, uploadsDir, cardId: card.id });
    if (diskPath) {
      const buf = fs.readFileSync(diskPath);
      const mime = guessMime(diskPath);
      embeddedBlobs[url] = {
        mime,
        b64: buf.toString("base64")
      };
    }
  }

  const safeTitle = String(payload.headline || `祝 ${payload.recipientName || "妳"} 生日快樂`)
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const safeCardJson = JSON.stringify({
    slug: card.slug,
    payload: card.payload,
    isPermanent: true,
    requiresPasscode: false,
    voucherClaims: card.voucherClaims || {}
  }).replace(/<\/script/gi, "<\\/script");

  const safeBlobsJson = JSON.stringify(embeddedBlobs).replace(/<\/script/gi, "<\\/script");

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${safeTitle} · 永久時光膠囊珍藏版</title>
  <style>
    html, body { margin: 0; padding: 0; min-height: 100%; background: ${theme.colors.bg}; }
    ${css}
  </style>
</head>
<body>
  <div id="capsule-root"></div>
  <script type="module">
    ${themesJs}
    ${audioJs}
    ${posterJs}
    ${engineJs}

    const RAW_BLOBS = ${safeBlobsJson};
    const CARD_DATA = ${safeCardJson};

    // Reconstruct Object URLs from Base64 so both HD photos and large videos play smoothly offline forever
    const assetMap = {};
    for (const [origUrl, entry] of Object.entries(RAW_BLOBS)) {
      const bin = atob(entry.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: entry.mime });
      assetMap[origUrl] = URL.createObjectURL(blob);
    }

    mountBirthdayCard(document.getElementById("capsule-root"), CARD_DATA, {
      offlineCapsule: true,
      assetMap
    });
  </script>
</body>
</html>`;
}
