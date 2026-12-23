import fs from "node:fs";
import path from "node:path";

// The one place that turns a card's file address into a path on disk.
// Only two kinds exist: the shared artwork (/assets/…) and the card's own uploads (/media/<cardId>/…).
// Anything else, or a missing file, gives null.
export function resolveCardFile(url, { publicDir, uploadsDir, cardId }) {
  if (typeof url !== "string" || url.includes("\0")) return null;

  let root = null;
  let rest = "";
  if (publicDir && url.startsWith("/assets/")) {
    root = path.join(publicDir, "assets");
    rest = url.slice("/assets/".length);
  } else if (/^[\w-]+$/.test(String(cardId || "")) && url.startsWith(`/media/${cardId}/`)) {
    root = path.join(uploadsDir, cardId);
    rest = url.slice(`/media/${cardId}/`.length);
  } else {
    return null;
  }

  const filePath = path.resolve(root, rest);
  if (!filePath.startsWith(path.resolve(root) + path.sep)) return null;
  return fs.statSync(filePath, { throwIfNoEntry: false })?.isFile() ? filePath : null;
}
