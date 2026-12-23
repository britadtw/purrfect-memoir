import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createNextcloudArchiver } from "../server/nextcloud.mjs";
import { buildOfflineCapsule } from "../server/capsule.mjs";
import { startApp } from "./start-app.mjs";

const PUBLIC_DIR = path.resolve(import.meta.dirname, "..", "public");

// Puts the files back together the way the offline page does
function filesIn(html) {
  const files = {};
  for (const [, url, mime, b64] of html.matchAll(/<script type="text\/plain" data-file="([^"]+)" data-mime="([^"]+)">([^<]*)<\/script>/g)) {
    (files[url] ||= { mime, parts: [] }).parts.push(Buffer.from(b64, "base64"));
  }
  return Object.fromEntries(Object.entries(files).map(([url, { mime, parts }]) => [url, { mime, bytes: Buffer.concat(parts), pieces: parts.length }]));
}

test("The offline file holds every byte and says its size up front, whatever the file sizes", async (t) => {
  const { store, base, send, upload } = await startApp(t);
  const piece = 768 * 1024;
  const sizes = [1, 2, piece - 1, piece, piece + 1, piece * 3 + 2];
  const photos = sizes.map((size) => crypto.randomBytes(size));
  const clip = crypto.randomBytes(piece * 6 + 1);
  const ids = await Promise.all([...photos.map((bytes) => upload(bytes)), upload(clip, "v.mov")]);
  await send("/api/cards", {
    preferredSlug: "big-card",
    payload: { recipientName: "小美", photos: ids.slice(0, -1).map((stagingId) => ({ stagingId })), video: { stagingId: ids.at(-1) } }
  });

  const res = await fetch(`${base}/api/cards/big-card/capsule`);
  const html = Buffer.from(await res.arrayBuffer());
  assert.equal(Number(res.headers.get("content-length")), html.length);
  const { payload } = store.getCardBySlug("big-card").card;
  const files = filesIn(html.toString());
  payload.photos.forEach((photo, i) => assert.ok(files[photo.url].bytes.equals(photos[i]), `${sizes[i]} bytes`));
  assert.ok(files[payload.video.url].bytes.equals(clip));
  assert.equal(files[payload.video.url].mime, "video/quicktime");
  assert.equal(files[payload.video.url].pieces, 7, "a large file is never held in one piece");
});

test("A file that disappears during an export ends that export only", async (t) => {
  const { store, base, send, upload } = await startApp(t);
  const stagingId = await upload(crypto.randomBytes(5_000_000), "v.mp4");
  await send("/api/cards", { preferredSlug: "vanishing", payload: { recipientName: "a", video: { stagingId } } });
  const { card } = store.getCardBySlug("vanishing");
  const capsule = buildOfflineCapsule({ card, publicDir: PUBLIC_DIR, uploadsDir: store.uploadsDir });
  const onDisk = path.join(store.uploadsDir, card.id, path.basename(card.payload.video.url));
  fs.truncateSync(onDisk, 1_000_000);

  await assert.rejects(capsule.stream().toArray(), /became shorter/);

  // The same during a backup: the backup reports a problem and the server keeps running
  const cloud = http.createServer((req, res) => {
    req.on("error", () => {});
    req.resume().on("end", () => res.writeHead(201).end());
  });
  await new Promise((resolve) => cloud.listen(0, "127.0.0.1", resolve));
  t.after(() => { cloud.close(); cloud.closeAllConnections(); });
  const archiver = createNextcloudArchiver({
    env: { NEXTCLOUD_URL: `http://127.0.0.1:${cloud.address().port}`, NEXTCLOUD_USERNAME: "u", NEXTCLOUD_APP_PASSWORD: "p", NEXTCLOUD_WEBDAV_USER: "u" }
  });
  await assert.rejects(archiver.archiveCardToNextcloud({ card, capsule, uploadsDir: store.uploadsDir }));
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});

test("The backup receives the complete offline file", async (t) => {
  const { store, send, upload } = await startApp(t);
  const stagingId = await upload(crypto.randomBytes(3_000_001), "v.mp4");
  await send("/api/cards", { preferredSlug: "kept", payload: { recipientName: "a", video: { stagingId } } });
  const { card } = store.getCardBySlug("kept");
  const received = {};
  const cloud = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.method === "PUT") received[path.basename(decodeURIComponent(req.url))] = { bytes: Buffer.concat(chunks), length: Number(req.headers["content-length"]) };
    res.writeHead(201).end();
  });
  await new Promise((resolve) => cloud.listen(0, "127.0.0.1", resolve));
  t.after(() => { cloud.close(); cloud.closeAllConnections(); });
  const archiver = createNextcloudArchiver({
    env: { NEXTCLOUD_URL: `http://127.0.0.1:${cloud.address().port}`, NEXTCLOUD_USERNAME: "u", NEXTCLOUD_APP_PASSWORD: "p", NEXTCLOUD_WEBDAV_USER: "u" }
  });
  const capsule = buildOfflineCapsule({ card, publicDir: PUBLIC_DIR, uploadsDir: store.uploadsDir });
  const result = await archiver.archiveCardToNextcloud({ card, capsule, uploadsDir: store.uploadsDir });
  assert.equal(result.archived, true);
  const original = fs.readFileSync(path.join(store.uploadsDir, card.id, path.basename(card.payload.video.url)));
  const offline = received["a-生日時光膠囊-永久離線版.html"];
  assert.equal(offline.bytes.length, offline.length);
  assert.ok(filesIn(offline.bytes.toString())[card.payload.video.url].bytes.equals(original));
  assert.ok(received["birthday-video.mp4"].bytes.equals(original));
});
