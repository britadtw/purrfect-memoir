import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startApp } from "./start-app.mjs";

test("Going back to edit and publishing again keeps every photo, the video and the gift image", async (t) => {
  const { store, base, send, upload } = await startApp(t);
  const bodyOf = async (url) => (await fetch(base + url)).text();
  const [first, second, clip, gift] = await Promise.all([
    upload("photo-one"), upload("photo-two"), upload("video-bytes", "v.mp4"), upload("gift-bytes")
  ]);
  const payload = {
    recipientName: "小美",
    photos: [{ stagingId: first, caption: "一" }, { stagingId: second, caption: "二" }],
    video: { stagingId: clip },
    mainGift: { title: "禮物", stagingId: gift }
  };
  const one = await (await send("/api/cards", { preferredSlug: "round-one", payload })).json();
  assert.equal(one.files[first], store.getCardBySlug("round-one").card.payload.photos[0].url);

  // Second round: one more photo, one taken out, the rest untouched since the first publish
  const third = await upload("photo-three");
  const again = { ...payload, photos: [payload.photos[1], { stagingId: third, caption: "三" }] };
  const res = await send("/api/cards", { preferredSlug: "round-two", payload: again, previous: { slug: one.slug, manageToken: one.manageToken } });
  assert.equal(res.status, 201);
  const two = await res.json();
  const card = store.getCardBySlug("round-two").card;
  assert.deepEqual(card.payload.photos.map((p) => p.caption), ["二", "三"]);
  const urls = [...card.payload.photos.map((p) => p.url), card.payload.video.url, card.payload.mainGift.imageUrl];
  assert.ok(urls.every((url) => url.startsWith(`/media/${card.id}/`)), "the new card owns its files");
  assert.deepEqual(await Promise.all(urls.map(bodyOf)), ["photo-two", "photo-three", "video-bytes", "gift-bytes"]);

  // Third round builds on the second, and the first card going away takes nothing with it
  assert.equal(store.adminDeleteCard("round-one").status, "ok");
  assert.deepEqual(await Promise.all(urls.map(bodyOf)), ["photo-two", "photo-three", "video-bytes", "gift-bytes"]);
  const three = await send("/api/cards", { preferredSlug: "round-three", payload: again, previous: { slug: two.slug, manageToken: two.manageToken } });
  assert.equal(three.status, 201);
  assert.equal(store.getCardBySlug("round-three").card.payload.photos.length, 2);
  assert.deepEqual(fs.readdirSync(store.stagingDir), []);
});

test("A card is never published with files silently missing", async (t) => {
  const { store, send, upload } = await startApp(t);
  const count = () => store.db.prepare("SELECT COUNT(*) AS n FROM cards").get().n;
  const mine = await upload("my-photo");
  const published = await (await send("/api/cards", { preferredSlug: "mine", payload: { recipientName: "a", photos: [{ stagingId: mine }] } })).json();

  // Without proof of owning the earlier card its files stay there, even for someone who saw the photo's address
  const payload = { recipientName: "b", photos: [{ stagingId: mine }] };
  const before = count();
  for (const previous of [undefined, null, "mine", { slug: "mine" }, { slug: "mine", manageToken: "wrong" }, { slug: "nope", manageToken: published.manageToken }]) {
    const res = await send("/api/cards", { payload, previous });
    assert.equal(res.status, 409);
    const data = await res.json();
    assert.deepEqual(data.missing, [mine]);
    assert.match(data.error, /1 個/);
  }

  // Left open too long: the hourly sweep has cleared the waiting upload
  const waiting = await upload("waiting-photo");
  fs.utimesSync(path.join(store.stagingDir, waiting), new Date(0), new Date(0));
  store.sweepExpiredCards();
  const late = await send("/api/cards", { payload: { recipientName: "c", photos: [{ stagingId: waiting }] } });
  assert.equal(late.status, 409);
  assert.equal(count(), before, "a refused publish leaves no half-made card");

  // The studio uploads it again and carries on
  const retry = await upload("waiting-photo");
  assert.equal((await send("/api/cards", { payload: { recipientName: "c", photos: [{ stagingId: retry }] } })).status, 201);
});

test("A stranger who knows a photo's file name cannot swap it before the next publish", async (t) => {
  const { store, base, send, upload } = await startApp(t);
  const id = await upload("the-real-photo");
  const payload = { recipientName: "a", photos: [{ stagingId: id }] };
  const one = await (await send("/api/cards", { preferredSlug: "original", payload })).json();
  const swap = await fetch(`${base}/api/uploads`, {
    method: "POST",
    headers: { "X-File-Name": "a.jpg", "X-Upload-Id": path.parse(id).name, "X-Chunk-Index": "0", "X-Total-Chunks": "2" },
    body: "someone-elses-photo"
  });
  assert.equal((await swap.json()).stagingId, id);
  const { files } = await (await send("/api/cards", { payload, previous: { slug: one.slug, manageToken: one.manageToken } })).json();
  for (const url of [files[id], store.getCardBySlug("original").card.payload.photos[0].url]) {
    assert.equal(await (await fetch(base + url)).text(), "the-real-photo");
  }
});

test("The same upload used twice in one card works", async (t) => {
  const { store, send, upload } = await startApp(t);
  const id = await upload("same-photo");
  const res = await send("/api/cards", { preferredSlug: "twice", payload: { recipientName: "a", photos: [{ stagingId: id }, { stagingId: id }] } });
  assert.equal(res.status, 201);
  assert.equal(store.getCardBySlug("twice").card.payload.photos.length, 2);
});
