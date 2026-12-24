import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { THEMES } from "../public/js/themes.mjs";
import { startApp } from "./start-app.mjs";

const file = (url) => new URL(`../public${url}`, import.meta.url);

test("every theme picture has a smaller copy for the screen", () => {
  for (const theme of Object.values(THEMES)) {
    for (const url of Object.values(theme.assets)) {
      const small = fs.statSync(file(url.replace(/\.jpg$/, ".webp"))).size;
      assert.ok(small < 170_000 && small < fs.statSync(file(url)).size / 2, `${url}: ${small}`);
    }
  }
});

test("a card page names its own seal picture in advance, and leaves no placeholder behind", async (t) => {
  const app = await startApp(t);
  await app.send("/api/cards", { preferredSlug: "sea", payload: { recipientName: "小測", themeId: "seaside-party" } });
  const page = await (await fetch(`${app.base}/c/sea`)).text();
  assert.match(page, /rel="preload" as="image" href="\/assets\/themes\/seaside-party\/seal\.webp"/);
  assert.match(page, /og:image" content="[^"]+hero\.jpg"/);
  for (const path of ["/c/sea", "/c/demo", "/c/none", "/"]) {
    assert.doesNotMatch(await (await fetch(app.base + path)).text(), /__[A-Z]+(_[A-Z]+)*__/, path);
  }
});

test("the program that opens the demo card every half hour is not counted", async (t) => {
  const app = await startApp(t);
  const linux = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
  const views = () => app.store.db.prepare("SELECT COUNT(*) AS n FROM analytics_events WHERE event_type = 'demo_view'").get().n;
  const open = (ua, ip) => fetch(`${app.base}/api/cards/demo`, { headers: { "User-Agent": ua, "CF-Connecting-IP": ip } });
  await open(linux, "2a09:bac5:5903:183c::26a:59");
  assert.equal(views(), 0);
  await open(mac, "2a09:bac5:5903:183c::26a:59");
  await open(linux, "2001:db8::1");
  assert.equal(views(), 2);
});

test("a picture the visitor already has is not sent again, and a resumed download never mixes two versions", async (t) => {
  const app = await startApp(t);
  const url = `${app.base}/api/uploads/staging/${await app.upload(Buffer.from("first picture"))}`;
  const first = await fetch(url);
  const etag = first.headers.get("etag");
  assert.match(etag, /^"[a-z0-9-]+"$/);
  await first.arrayBuffer();
  for (const tag of [etag, `W/${etag}`, `"other", ${etag}`]) {
    const again = await fetch(url, { headers: { "If-None-Match": tag } });
    assert.equal(again.status, 304, tag);
    assert.equal((await again.arrayBuffer()).byteLength, 0);
  }
  assert.equal((await fetch(url, { headers: { "If-None-Match": '"other"' } })).status, 200);
  assert.equal((await fetch(url, { headers: { Range: "bytes=0-4", "If-Range": etag } })).status, 206);
  const changed = await fetch(url, { headers: { Range: "bytes=0-4", "If-Range": '"older"' } });
  assert.equal(changed.status, 200);
  assert.equal(await changed.text(), "first picture");
});
