import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAppServer } from "../server/index.mjs";
import { compileOfflineCapsuleHtml } from "../server/capsule.mjs";
import { resolveCardFile } from "../server/media-path.mjs";

const PUBLIC_DIR = path.resolve(import.meta.dirname, "..", "public");
const LETTER = "只有知道密碼的人才能讀到這一句";

async function startApp(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-access-"));
  const { store, handler } = createAppServer({ dataDir, env: { ADMIN_PASSWORD: "test-only" }, ...options });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    server.close();
    server.closeAllConnections();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const send = (url, body, headers = {}) =>
    fetch(base + url, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  const upload = async (bytes) => {
    const res = await fetch(`${base}/api/uploads`, { method: "POST", headers: { "X-File-Name": "a.jpg" }, body: bytes });
    return (await res.json()).stagingId;
  };
  return { store, dataDir, base, send, upload };
}

const cookieOf = (res) => (res.headers.get("set-cookie") || "").split(";")[0];
const filesInside = (html) =>
  [...html.matchAll(/[A-Za-z0-9+/]{24,}={0,2}/g)].map((m) => Buffer.from(m[0], "base64").toString("latin1"));

test("Published cards only keep files that were uploaded for them", async (t) => {
  const { store, dataDir, send, upload } = await startApp(t);
  const photo = await upload("real-photo-bytes-0123456789");
  const res = await send("/api/cards", {
    preferredSlug: "own-files",
    payload: {
      recipientName: "測試",
      photos: [
        null,
        { url: "/media/../cards.sqlite" },
        { url: "/assets/../../package.json" },
        { url: "https://example.com/x.jpg" },
        { stagingId: photo, caption: "真的照片" }
      ],
      video: { url: "/media/../cards.sqlite" }
    }
  });
  assert.equal(res.status, 201);
  const { card } = store.getCardBySlug("own-files");
  assert.deepEqual(card.payload.photos.map((p) => p.url), [`/media/${card.id}/${photo}`]);
  assert.equal(card.payload.video, null);

  const capsule = await (await send("/api/cards/own-files/capsule")).text();
  assert.ok(filesInside(capsule).some((f) => f.includes("real-photo-bytes")));
  assert.ok(!filesInside(capsule).some((f) => f.startsWith("SQLite format 3")));
  assert.ok(fs.existsSync(path.join(dataDir, "cards.sqlite")));
});

test("A card record that already holds an outside path exposes nothing", async (t) => {
  const uploads = [];
  const { store, dataDir, send } = await startApp(t, {
    env: {
      ADMIN_PASSWORD: "test-only",
      NEXTCLOUD_URL: "https://nc.example.test",
      NEXTCLOUD_USERNAME: "u",
      NEXTCLOUD_APP_PASSWORD: "p"
    },
    nextcloudRequestFn: async (url, { method, body } = {}) => {
      if (method === "PUT") {
        const chunks = [];
        if (Buffer.isBuffer(body)) chunks.push(body);
        else for await (const chunk of body) chunks.push(chunk);
        uploads.push(Buffer.concat(chunks).toString("latin1"));
      }
      return url.includes("/ocs/")
        ? { status: 200, text: () => JSON.stringify({ ocs: { data: { id: "u" } } }) }
        : { status: 201, text: () => "" };
    }
  });
  const created = store.createCard({ preferredSlug: "old-record", payload: {} });
  const outside = ["/media/../cards.sqlite", "/assets/../../package.json", "/assets//etc/hosts", `/media/${created.id}/../../cards.sqlite`];
  store.updateCardPayload(created.id, {
    themeId: "cat-atelier",
    recipientName: "測試",
    photos: outside.map((url) => ({ url })),
    video: { url: outside[0] },
    mainGift: { imageUrl: outside[0] }
  });

  for (const url of outside) {
    assert.equal(resolveCardFile(url, { publicDir: PUBLIC_DIR, uploadsDir: store.uploadsDir, cardId: created.id }), null, url);
  }
  const { card } = store.getCardBySlug("old-record");
  const html = compileOfflineCapsuleHtml({ card, publicDir: PUBLIC_DIR, uploadsDir: store.uploadsDir });
  assert.ok(!filesInside(html).some((f) => /^SQLite format 3|"name": "purrfect-memoir"/.test(f)));

  await send("/api/cards/old-record/permanent", { foreverCode: created.foreverCode });
  assert.equal(uploads.length, 3, "capsule, letter and metadata are archived; no outside file is");
  assert.ok(!uploads.some((u) => u.startsWith("SQLite format 3")));
  assert.ok(fs.existsSync(path.join(dataDir, "cards.sqlite")));
});

test("Odd upload names cannot move the shared upload folder", async (t) => {
  const { store, send, upload } = await startApp(t);
  const waiting = await upload("someone-else-is-still-editing");
  for (const stagingId of [".", "..", "", "/", "./", "%2e", "nope.jpg", "a.txt", 5, {}]) {
    const res = await send("/api/cards", { payload: { recipientName: "x", photos: [{ stagingId }], video: { stagingId }, mainGift: { stagingId } } });
    assert.equal(res.status, 201);
  }
  assert.ok(fs.existsSync(path.join(store.stagingDir, waiting)), "other people's pending files stay put");
  assert.ok(await upload("uploads-still-work"));
});

test("A card with a passcode gives nothing away until it is unlocked", async (t) => {
  const { store, send } = await startApp(t);
  const published = await send("/api/cards", {
    preferredSlug: "locked-card",
    passcode: "0412",
    payload: { recipientName: "小美", headline: "祕密標題", subtitle: "祕密副標", letterBody: LETTER, vouchers: [{ title: "按摩券" }] }
  });
  assert.equal(published.status, 201);

  // Without the passcode: no letter, no gift, no headline in link previews
  const locked = await send("/api/cards/locked-card/capsule");
  assert.equal(locked.status, 403);
  assert.ok(!(await locked.text()).includes(LETTER));
  for (const body of [{}, { voucherIndex: 0 }]) {
    const claim = await send("/api/cards/locked-card/claim", body);
    assert.equal(claim.status, 403);
    assert.ok(!(await claim.text()).includes("按摩券"));
  }
  assert.deepEqual(store.getCardBySlug("locked-card").card.voucherClaims, {});
  assert.equal(store.getCardBySlug("locked-card").card.giftClaimedAt, null);
  const page = await (await send("/c/locked-card")).text();
  assert.ok(!/祕密標題|祕密副標/.test(page));

  // The recipient types the passcode; the plain download link and vouchers then work
  const verify = await send("/api/cards/locked-card/verify", { passcode: "0412" });
  const header = verify.headers.get("set-cookie");
  assert.match(header, /Path=\/api\/cards\/locked-card;.*HttpOnly;.*SameSite=Lax/);
  const Cookie = cookieOf(verify);
  assert.ok((await (await send("/api/cards/locked-card/capsule", undefined, { Cookie })).text()).includes(LETTER));
  assert.equal((await send("/api/cards/locked-card/claim", { voucherIndex: 0 }, { Cookie })).status, 200);

  // The creator can download right after publishing
  const creator = await send("/api/cards/locked-card/capsule", undefined, { Cookie: cookieOf(published) });
  assert.equal(creator.status, 200);

  // A cookie from another card is useless here
  const other = await send("/api/cards", { preferredSlug: "other-card", passcode: "0412", payload: { recipientName: "別人" } });
  assert.equal((await send("/api/cards/locked-card/capsule", undefined, { Cookie: cookieOf(other) })).status, 403);
});

test("Cards without a passcode work as before and set no cookie", async (t) => {
  const { send } = await startApp(t);
  const res = await send("/api/cards", { preferredSlug: "open-card", payload: { recipientName: "小美", headline: "公開標題", letterBody: LETTER } });
  assert.equal(res.headers.get("set-cookie"), null);
  const capsule = await send("/api/cards/open-card/capsule");
  assert.equal(capsule.status, 200);
  assert.ok((await capsule.text()).includes(LETTER));
  assert.equal((await send("/api/cards/open-card/claim", {})).status, 200);
  assert.match(await (await send("/c/open-card")).text(), /公開標題/);
});

test("Passcode guessing stops after ten misses without locking out anyone else", async (t) => {
  const { send } = await startApp(t);
  await send("/api/cards", { preferredSlug: "guess-me", passcode: "0412", payload: { recipientName: "小美" } });
  const verify = (body, ip) => send("/api/cards/guess-me/verify", body, { "CF-Connecting-IP": ip });

  // One home IPv6 network counts as one visitor, however its addresses are written
  for (let i = 0; i < 10; i++) {
    assert.equal((await verify({ passcode: `9${i}` }, i % 2 ? `2001:db8::${i + 1}` : `2001:db8:0:0:${i + 1}::1`)).status, 403);
  }
  const blocked = await verify({ passcode: "0412" }, "2001:db8::ffff");
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /分鐘/);

  const recipient = await verify({ passcode: "0412" }, "203.0.113.9");
  assert.equal(recipient.status, 200);
  const { unlockToken } = await recipient.json();
  assert.equal((await verify({ unlockToken }, "2001:db8::ffff")).status, 200, "a remembered device is never blocked");

  // Tapping the seal with an empty box is not a guess
  for (let i = 0; i < 12; i++) assert.equal((await verify({ passcode: "" }, "203.0.113.10")).status, 403);
  assert.equal((await verify({ passcode: "0412" }, "203.0.113.10")).status, 200);
});
