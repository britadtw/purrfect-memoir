import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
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

// A video can be hundreds of MB, so files are read and encoded piece by piece while the page is being sent.
// Loading everything first would take over 1 GB of memory and stop the site for everyone.
// The piece size is a multiple of 3, so the Base64 of each piece stands on its own.
const PIECE_BYTES = 3 * 256 * 1024;

function openTag({ url, mime }) {
  const safeUrl = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return `  <script type="text/plain" data-file="${safeUrl}" data-mime="${mime}">`;
}
const CLOSE_TAG = "</script>\n";

async function* readPieces({ path: filePath, size }) {
  const handle = await fs.promises.open(filePath);
  try {
    for (let at = 0; at < size; ) {
      const piece = Buffer.allocUnsafe(Math.min(PIECE_BYTES, size - at));
      for (let filled = 0; filled < piece.length; ) {
        const { bytesRead } = await handle.read(piece, filled, piece.length - filled, at + filled);
        if (!bytesRead) throw new Error(`File became shorter while it was being exported: ${filePath}`);
        filled += bytesRead;
      }
      yield piece;
      at += piece.length;
    }
  } finally {
    await handle.close();
  }
}

// The total size is known before anything is read, so downloads can show how much is left.
function streamable(head, files, tail) {
  const size = files.reduce((sum, file) => {
    const tags = Buffer.byteLength(openTag(file)) + CLOSE_TAG.length;
    const whole = Math.floor(file.size / PIECE_BYTES);
    const rest = file.size % PIECE_BYTES;
    return sum + whole * (tags + (PIECE_BYTES / 3) * 4) + (rest ? tags + Math.ceil(rest / 3) * 4 : 0);
  }, Buffer.byteLength(head) + Buffer.byteLength(tail));

  async function* pieces() {
    yield Buffer.from(head);
    for (const file of files) {
      for await (const piece of readPieces(file)) {
        yield Buffer.from(openTag(file) + piece.toString("base64") + CLOSE_TAG);
      }
    }
    yield Buffer.from(tail);
  }
  return { size, stream: () => Readable.from(pieces(), { objectMode: false }) };
}

// Gives { size, stream() }: the whole card as one HTML file that opens without a network.
export function buildOfflineCapsule({ card, publicDir, uploadsDir }) {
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

  const files = [];
  for (const url of urlsToEmbed) {
    const diskPath = resolveCardFile(url, { publicDir, uploadsDir, cardId: card.id });
    if (diskPath) files.push({ url, path: diskPath, mime: guessMime(diskPath), size: fs.statSync(diskPath).size });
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

  const head = `<!DOCTYPE html>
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
`;

  const tail = `  <script type="module">
    ${themesJs}
    ${audioJs}
    ${posterJs}
    ${engineJs}

    const CARD_DATA = ${safeCardJson};

    // Every file sits in the page as pieces of Base64. Turn them back into Object URLs one piece at a time,
    // so HD photos and large videos play offline without needing several copies in memory.
    const pieces = {};
    for (const el of document.querySelectorAll("script[data-file]")) {
      const bin = atob(el.textContent);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = (pieces[el.dataset.file] ||= { mime: el.dataset.mime, blobs: [] });
      file.blobs.push(new Blob([bytes]));
      el.remove();
    }
    const assetMap = {};
    for (const [origUrl, { mime, blobs }] of Object.entries(pieces)) {
      assetMap[origUrl] = URL.createObjectURL(new Blob(blobs, { type: mime }));
    }

    mountBirthdayCard(document.getElementById("capsule-root"), CARD_DATA, {
      offlineCapsule: true,
      assetMap
    });
  </script>
</body>
</html>`;

  return streamable(head, files, tail);
}
