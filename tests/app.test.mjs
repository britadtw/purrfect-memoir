import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { createAppServer } from "../server/index.mjs";
import { generateQrMatrix } from "../server/qrcode.mjs";
import { PRESET_ROLES, getTodayDateParts, buildPresetPayload } from "../public/js/presets.mjs";
import { THEMES, getTheme } from "../public/js/themes.mjs";

function invokeHandler(handler, { method = "GET", url = "/", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.headers = { host: "localhost:3210", ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };

    const res = new PassThrough();
    const resChunks = [];
    res.statusCode = 200;
    res.headers = {};
    res.headersSent = false;

    res.writeHead = (status, hdrs = {}) => {
      res.statusCode = status;
      res.headersSent = true;
      for (const [k, v] of Object.entries(hdrs)) {
        res.headers[k.toLowerCase()] = v;
      }
    };

    res.on("data", (chunk) => resChunks.push(Buffer.from(chunk)));
    res.on("finish", () => {
      const buffer = Buffer.concat(resChunks);
      resolve({
        status: res.statusCode,
        headers: res.headers,
        buffer,
        text: () => buffer.toString("utf8"),
        json: () => JSON.parse(buffer.toString("utf8"))
      });
    });
    res.on("error", reject);

    Promise.resolve(handler(req, res)).catch(reject);

    if (body !== null) {
      const buf = Buffer.isBuffer(body)
        ? body
        : typeof body === "string"
          ? Buffer.from(body)
          : Buffer.from(JSON.stringify(body));
      req.end(buf);
    } else {
      req.end();
    }
  });
}

test("QR Code generator builds valid versioned matrix with finder patterns", () => {
  const { size, modules } = generateQrMatrix("https://example.com/c/test-card");
  assert.ok(size >= 25);
  assert.equal(modules[0][0], 1);
  assert.equal(modules[0][6], 1);
  assert.equal(modules[6][0], 1);
  assert.equal(modules[3][3], 1);
});

test("Full lifecycle: upload photo & video, publish 30-day card, HTTP 206 video range, passcode, permanent seal, OG tags, and offline capsule", async (t) => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-test-"));
  const { store, handler } = createAppServer({ dataDir: tmpDataDir });

  t.after(() => {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  // 1. Dynamic Demo card uses today's date and picks from the 5 role presets
  const demoRes = await invokeHandler(handler, { url: "/api/cards/demo" });
  assert.equal(demoRes.status, 200);
  assert.equal(demoRes.headers["cache-control"], "no-store");
  const demoJson = demoRes.json();
  assert.equal(demoJson.isPermanent, true);
  assert.equal(demoJson.payload.celebrationDate, getTodayDateParts().dotDate);
  assert.ok(PRESET_ROLES.some((r) => r.id === demoJson.payload.presetId));
  assert.ok(demoJson.payload.photos.length >= 3);

  // 2. Upload photo & video streams
  const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const upPhotoRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/uploads",
    headers: { "X-File-Name": "memory1.jpg", "Content-Type": "image/jpeg" },
    body: fakeJpg
  });
  assert.equal(upPhotoRes.status, 201);
  const upPhoto = upPhotoRes.json();
  assert.ok(upPhoto.stagingId.endsWith(".jpg"));

  const fakeMp4 = Buffer.alloc(4096, 0x42);
  const upVidRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/uploads",
    headers: { "X-File-Name": "clip.mp4", "Content-Type": "video/mp4" },
    body: fakeMp4
  });
  assert.equal(upVidRes.status, 201);
  const upVid = upVidRes.json();
  assert.ok(upVid.stagingId.endsWith(".mp4"));

  // 3. Create card with 30-day default retention + passcode + scratch gift
  const createRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards",
    headers: { "Content-Type": "application/json" },
    body: {
      preferredSlug: "test-card-love",
      foreverCode: "LOVE-2468",
      passcode: "2468",
      payload: {
        themeId: "cat-atelier",
        recipientName: "老婆大人",
        senderName: "測試寄件人",
        celebrationDate: "2026.01.01",
        headline: "祝最愛的老婆生日快樂",
        letterBody: "這是專屬於妳的生日信！",
        passcodeHint: "生日四碼",
        giftRevealStyle: "scratch",
        photos: [{ stagingId: upPhoto.stagingId, caption: "第一張回憶" }],
        video: { stagingId: upVid.stagingId, caption: "生日影片" },
        mainGift: { title: "神秘大禮", description: "驚喜" },
        vouchers: [{ icon: "🐾", title: "按摩券", note: "隨時兌換" }]
      }
    }
  });
  assert.equal(createRes.status, 201);
  const created = createRes.json();
  assert.equal(created.slug, "test-card-love");
  assert.equal(created.isPermanent, false);
  assert.equal(created.foreverCode, "LOVE-2468");
  assert.ok(created.qrSvg.includes("<svg"));
  const daysDiff = (created.expiresAt - created.createdAt) / (24 * 60 * 60 * 1000);
  assert.equal(Math.round(daysDiff), 30);

  // 4. Passcode protection hides private letter until verified
  const lockedRes = await invokeHandler(handler, { url: "/api/cards/test-card-love" });
  const lockedData = lockedRes.json();
  assert.equal(lockedData.requiresPasscode, true);
  assert.equal(lockedData.payload.letterBody, undefined);

  const badVerify = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards/test-card-love/verify",
    headers: { "Content-Type": "application/json" },
    body: { passcode: "0000" }
  });
  assert.equal(badVerify.status, 403);

  const okVerify = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards/test-card-love/verify",
    headers: { "Content-Type": "application/json" },
    body: { passcode: "2468" }
  });
  assert.equal(okVerify.status, 200);
  const unlockedData = okVerify.json();
  const unlockCookie = okVerify.headers["set-cookie"].split(";")[0];
  assert.equal(unlockedData.payload.letterBody, "這是專屬於妳的生日信！");
  assert.ok(unlockedData.payload.video.url.startsWith("/media/"));

  // 5. HTTP 206 Partial Content Range streaming for iOS Safari video compatibility
  const rangeRes = await invokeHandler(handler, {
    url: unlockedData.payload.video.url,
    headers: { Range: "bytes=0-1023" }
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers["accept-ranges"], "bytes");
  assert.equal(rangeRes.headers["content-range"], "bytes 0-1023/4096");
  assert.equal(rangeRes.buffer.length, 1024);

  // 6. Dynamic Open Graph HTML injection on /c/:slug
  const ogRes = await invokeHandler(handler, { url: "/c/test-card-love" });
  assert.equal(ogRes.status, 200);
  assert.ok(ogRes.text().includes("給 老婆大人 的專屬驚喜信封"));
  assert.ok(!ogRes.text().includes("祝最愛的老婆生日快樂"));

  // 6b. Search visibility: the studio and demo card are public, personal cards are link-only
  assert.equal(ogRes.headers["x-robots-tag"], "noindex");
  assert.match(ogRes.text(), /<meta name="robots" content="noindex" \/>/);
  assert.doesNotMatch(ogRes.text(), /rel="canonical"|__[A-Z_]+__/);

  const seoDemoRes = await invokeHandler(handler, { url: "/c/demo" });
  assert.equal(seoDemoRes.status, 200);
  assert.equal(seoDemoRes.headers["x-robots-tag"], undefined);
  assert.match(seoDemoRes.text(), /<meta name="robots" content="index,follow/);
  assert.match(seoDemoRes.text(), /<link rel="canonical" href="http:\/\/localhost:3210\/c\/demo" \/>/);

  const seoHomeRes = await invokeHandler(handler, { url: "/" });
  assert.equal(seoHomeRes.status, 200);
  assert.equal(seoHomeRes.headers["x-robots-tag"], undefined);
  const seoHomeHtml = seoHomeRes.text();
  assert.match(seoHomeHtml, /<link rel="canonical" href="http:\/\/localhost:3210\/" \/>/);
  assert.match(seoHomeHtml, /<meta name="description" content="[^"]{40,}" \/>/);
  assert.match(seoHomeHtml, /href="\/c\/demo"/);
  assert.doesNotMatch(seoHomeHtml, /__ORIGIN__/);
  const seoLd = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(seoHomeHtml)[1]);
  assert.ok(seoLd["@graph"].some((node) => node["@type"] === "WebApplication"));
  for (const item of seoLd["@graph"].find((node) => node["@type"] === "FAQPage").mainEntity) {
    assert.ok(seoHomeHtml.includes(`<summary>${item.name}</summary><p>${item.acceptedAnswer.text}</p>`), item.name);
  }

  assert.equal((await invokeHandler(handler, { url: "/card.html" })).headers["x-robots-tag"], "noindex");
  assert.match((await invokeHandler(handler, { url: "/robots.txt" })).text(), /Sitemap: http:\/\/localhost:3210\/sitemap\.xml/);
  const seoSitemap = (await invokeHandler(handler, { url: "/sitemap.xml" })).text();
  assert.match(seoSitemap, /<loc>http:\/\/localhost:3210\/c\/demo<\/loc>/);
  assert.match(seoSitemap, /<loc>http:\/\/localhost:3210\/wishes<\/loc><lastmod>\d{4}-\d\d-\d\d<\/lastmod>/);
  assert.doesNotMatch(seoSitemap, /test-card-love/);

  // The wishes page keeps the promise in its title and is indexable; its raw template is not.
  assert.match(seoHomeHtml, /href="\/wishes"/);
  assert.equal(seoLd["@graph"].find((node) => node["@type"] === "WebSite").name, "拾光貓語");
  const wishesRes = await invokeHandler(handler, { url: "/wishes" });
  assert.equal(wishesRes.status, 200);
  assert.equal(wishesRes.headers["x-robots-tag"], undefined);
  const wishesHtml = wishesRes.text();
  assert.equal(new Set(wishesHtml.match(/<li><span>[^<]+<\/span><\/li>/g)).size, 60);
  assert.match(wishesHtml, /<link rel="canonical" href="http:\/\/localhost:3210\/wishes" \/>/);
  assert.match(wishesHtml, /匿名統計說明[\s\S]*ops\/event/);
  assert.doesNotMatch(wishesHtml, /__[A-Z_]+__/);
  assert.equal((await invokeHandler(handler, { url: "/wishes.html" })).headers["x-robots-tag"], "noindex");

  // HEAD answers like GET without counting a visit, versioned code is cacheable, unknown pages lead home.
  const countVisits = () => store.db.prepare("select count(*) as n from analytics_events where event_type='studio_visit'").get().n;
  const visitsBefore = countVisits();
  for (const url of ["/", "/wishes", "/c/demo", "/robots.txt"]) {
    assert.equal((await invokeHandler(handler, { method: "HEAD", url })).status, 200, url);
  }
  assert.equal(countVisits(), visitsBefore);
  const pinned = /\/styles\/card\.css\?v=\w+/.exec(seoHomeHtml)[0];
  assert.match((await invokeHandler(handler, { url: pinned })).headers["cache-control"], /immutable/);
  assert.match((await invokeHandler(handler, { url: "/styles/card.css" })).headers["cache-control"], /no-store/);
  assert.equal((await invokeHandler(handler, { url: "/favicon.ico" })).headers["content-type"], "image/x-icon");
  assert.match((await invokeHandler(handler, { url: "/indexnow.txt" })).text(), /^[a-f0-9]{32}$/);
  const missingPage = await invokeHandler(handler, { url: "/nope" });
  assert.equal(missingPage.status, 404);
  assert.match(missingPage.text(), /name="robots" content="noindex"/);
  assert.match((await invokeHandler(handler, { url: "/llms.txt" })).text(), /30 天/);

  // 7. Unlock Permanent Seal via foreverCode
  const permRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards/test-card-love/permanent",
    headers: { "Content-Type": "application/json" },
    body: { foreverCode: "love-2468" }
  });
  assert.equal(permRes.status, 200);

  const afterPerm = (await invokeHandler(handler, { url: "/api/cards/test-card-love" })).json();
  assert.equal(afterPerm.isPermanent, true);

  // 8. Compile Offline Single-File Time Capsule HTML
  const capRes = await invokeHandler(handler, { url: "/api/cards/test-card-love/capsule", headers: { Cookie: unlockCookie } });
  assert.equal(capRes.status, 200);
  const capHtml = capRes.text();
  assert.ok(capHtml.includes("永久時光膠囊珍藏版"));
  assert.ok(capHtml.includes("這是專屬於妳的生日信！"));
  assert.ok(capHtml.includes('data-file="/media/'));

  // 9. Voucher redemption records timestamp and persists across card reloads
  const claimRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards/test-card-love/claim",
    headers: { "Content-Type": "application/json", Cookie: unlockCookie },
    body: { voucherIndex: 0 }
  });
  assert.equal(claimRes.status, 200);
  const claimJson = claimRes.json();
  assert.equal(claimJson.status, "ok");
  assert.equal(claimJson.voucherIndex, 0);
  assert.ok(claimJson.claimedAt > 0);
  assert.equal(claimJson.voucherClaims["0"].title, "按摩券");

  // Re-verify passcode card returns persisted voucherClaims
  const reVerify = (
    await invokeHandler(handler, {
      method: "POST",
      url: "/api/cards/test-card-love/verify",
      headers: { "Content-Type": "application/json" },
      body: { passcode: "2468" }
    })
  ).json();
  assert.equal(reVerify.voucherClaims["0"].claimedAt, claimJson.claimedAt);

  // 10. Studio index.html has no Nextcloud test UI exposed
  const studioHtml = (await invokeHandler(handler, { url: "/" })).text();
  assert.ok(!studioHtml.includes("testNextcloudBtn"));
  assert.ok(!studioHtml.includes("nextcloudBanner"));

  // Public proxied requests to /api/nextcloud/test are blocked (403)
  const blockedNc = await invokeHandler(handler, {
    method: "POST",
    url: "/api/nextcloud/test",
    headers: { "X-Forwarded-For": "203.0.113.10" }
  });
  assert.equal(blockedNc.status, 403);

  // 11. All 5 preset roles (老婆 / 老公 / 爸爸 / 媽媽 / 朋友) exist with today's date
  const labels = PRESET_ROLES.map((r) => r.label);
  assert.deepEqual(labels, ["老婆", "老公", "爸爸", "媽媽", "朋友"]);
  for (const role of PRESET_ROLES) {
    const built = buildPresetPayload(role.id);
    assert.equal(built.payload.celebrationDate, getTodayDateParts().dotDate);
    assert.ok(built.payload.vouchers.length >= 3);
  }

  // 12. Verify 30-day expiration sweep deletes non-permanent expired cards
  const expCard = store.createCard({
    preferredSlug: "temp-expire-test",
    payload: { recipientName: "Test" },
    retentionDays: 1,
    isPermanent: false
  });
  store.db.prepare(`UPDATE cards SET expires_at = ? WHERE id = ?`).run(Date.now() - 5000, expCard.id);
  const goneRes = await invokeHandler(handler, { url: "/api/cards/temp-expire-test" });
  assert.equal(goneRes.status, 410);
});

test("Chunked Cloudflare-safe video upload + Nextcloud WebDAV auto-archive on permanent seal", async (t) => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-nc-test-"));
  const webdavCalls = [];

  const mockNextcloudRequest = async (urlStr, opts = {}) => {
    const u = new URL(urlStr);
    let size = 0;
    if (Buffer.isBuffer(opts.body)) {
      size = opts.body.length;
    } else if (opts.body && typeof opts.body.on === "function") {
      for await (const chunk of opts.body) {
        size += chunk.length;
      }
    }
    webdavCalls.push({ method: opts.method, pathname: decodeURIComponent(u.pathname), size });

    if (u.pathname.endsWith("/ocs/v2.php/cloud/user")) {
      return {
        status: 200,
        text: () => JSON.stringify({ ocs: { data: { id: "tester_nc" } } })
      };
    }
    if (opts.method === "PROPFIND") {
      return { status: 207, text: () => "" };
    }
    if (opts.method === "MKCOL") {
      return { status: 201, text: () => "" };
    }
    if (opts.method === "PUT") {
      return { status: 201, text: () => "" };
    }
    return { status: 200, text: () => "" };
  };

  const { handler } = createAppServer({
    dataDir: tmpDataDir,
    env: {
      PUBLIC_BASE_URL: "https://card.example.com",
      NEXTCLOUD_URL: "https://cloud.example.com",
      NEXTCLOUD_USERNAME: "tester@example.com",
      NEXTCLOUD_APP_PASSWORD: "app-pass-1234",
      NEXTCLOUD_BASE_DIR: "/Birthday-Memoirs"
    },
    nextcloudRequestFn: mockNextcloudRequest
  });

  t.after(() => {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  // 1. Test Nextcloud connection endpoint (resolves OCS user id 'tester_nc')
  const ncTestRes = await invokeHandler(handler, { method: "POST", url: "/api/nextcloud/test" });
  assert.equal(ncTestRes.status, 200);
  const ncTestData = ncTestRes.json();
  assert.equal(ncTestData.ok, true);
  assert.equal(ncTestData.userId, "tester_nc");

  // 2. Test 3-chunk video upload reassembly
  const part0 = Buffer.from("AAAA_CHUNK_0_");
  const part1 = Buffer.from("BBBB_CHUNK_1_");
  const part2 = Buffer.from("CCCC_CHUNK_2!");
  const uploadId = "chunkedvid001";

  for (const [idx, buf] of [[0, part0], [1, part1], [2, part2]]) {
    const r = await invokeHandler(handler, {
      method: "POST",
      url: "/api/uploads",
      headers: {
        "X-File-Name": "wife-birthday.mov",
        "Content-Type": "video/quicktime",
        "X-Upload-Id": uploadId,
        "X-Chunk-Index": String(idx),
        "X-Total-Chunks": "3"
      },
      body: buf
    });
    assert.equal(r.status, 201);
    const j = r.json();
    assert.equal(j.stagingId, "chunkedvid001.mov");
    assert.equal(j.complete, idx === 2);
  }

  // 3. Publish card and verify PUBLIC_BASE_URL is used
  const pubRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards",
    headers: { "Content-Type": "application/json" },
    body: {
      preferredSlug: "my-love-test",
      foreverCode: "MEOW-2468",
      payload: {
        themeId: "cat-atelier",
        recipientName: "親愛的老婆",
        celebrationDate: "2026.01.01",
        letterBody: "永遠愛妳！",
        video: { stagingId: "chunkedvid001.mov", caption: "合體分段影片" }
      }
    }
  });
  assert.equal(pubRes.status, 201);
  const pubData = pubRes.json();
  assert.equal(pubData.shareUrl, "https://card.example.com/c/my-love-test");

  // Verify reassembled video content matches exact concatenation
  const cardData = (await invokeHandler(handler, { url: "/api/cards/my-love-test" })).json();
  const fullVideoRes = await invokeHandler(handler, { url: cardData.payload.video.url });
  assert.equal(fullVideoRes.text(), "AAAA_CHUNK_0_BBBB_CHUNK_1_CCCC_CHUNK_2!");

  // 4. Trigger permanent seal -> automatically archives Capsule HTML + TXT + JSON + MOV to Nextcloud!
  const sealRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards/my-love-test/permanent",
    headers: { "Content-Type": "application/json" },
    body: { foreverCode: "MEOW-2468" }
  });
  assert.equal(sealRes.status, 200);
  const sealJson = sealRes.json();
  assert.equal(sealJson.isPermanent, true);
  assert.equal(sealJson.nextcloud.archived, true);
  assert.ok(sealJson.nextcloud.folderPath.startsWith("/Birthday-Memoirs/2026-01-01-my-love-test-"));

  const putPaths = webdavCalls.filter((c) => c.method === "PUT").map((c) => c.pathname);
  assert.ok(putPaths.some((p) => p.includes("生日時光膠囊-永久離線版.html")));
  assert.ok(putPaths.some((p) => p.endsWith("/信件與禮物紀錄.txt")));
  assert.ok(putPaths.some((p) => p.endsWith("/card-metadata.json")));
  assert.ok(putPaths.some((p) => p.endsWith("/video/birthday-video.mov")));
});

test("Admin password: every guess counts, whichever way it is sent, and signed-in admins stay in", async (t) => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-admin-guess-"));
  const { handler, adminAuth } = createAppServer({ dataDir: tmpDataDir, env: { ADMIN_PASSWORD: "right-pw" } });
  t.after(() => fs.rmSync(tmpDataDir, { recursive: true, force: true }));
  const login = (ip, password) =>
    invokeHandler(handler, {
      method: "POST",
      url: "/api/admin/login",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: { password }
    });
  const tally = (results, status) => results.filter((r) => r.status === status).length;

  // The password is not accepted in a header, right or wrong
  for (const headers of [{ "X-Admin-Token": "right-pw" }, { Authorization: "Bearer right-pw" }]) {
    assert.equal((await invokeHandler(handler, { url: "/api/admin/stats", headers })).status, 401);
    assert.equal((await invokeHandler(handler, { url: "/api/admin/session", headers })).json().authenticated, false);
    assert.equal((await invokeHandler(handler, { method: "DELETE", url: "/api/admin/cards/any", headers })).status, 401);
    assert.equal((await invokeHandler(handler, { url: "/api/nextcloud/status", headers })).status, 403);
  }

  const cookie = (await login("203.0.113.1", "right-pw")).headers["set-cookie"].split(";")[0];

  // A burst sent at the same time gets no more guesses than one after another
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) => login("203.0.113.2", `wrong-${i}`)));
  assert.deepEqual([tally(burst, 401), tally(burst, 429)], [8, 22]);
  const locked = await login("203.0.113.2", "right-pw");
  assert.equal(locked.status, 429);
  assert.match(locked.json().error, /嘗試次數過多/);

  // One home can use every address in its IPv6 /64
  const sameHome = [];
  for (let i = 1; i <= 12; i += 1) sameHome.push(await login(`2001:db8:1:2::${i}`, "wrong"));
  assert.equal(tally(sameHome, 401), 8);
  assert.equal((await login("2001:db8:1:3::1", "right-pw")).status, 200);

  // A new address for every guess runs into the shared limit; signed-in admins do not
  const everywhere = [];
  for (let i = 0; i < 150; i += 1) everywhere.push(await login(`198.51.100.${i}`, "wrong"));
  assert.equal(tally(everywhere, 401), 100 - 8 - 8);
  assert.equal((await login("203.0.113.9", "right-pw")).status, 429);
  assert.equal((await invokeHandler(handler, { url: "/api/admin/stats", headers: { Cookie: cookie } })).status, 200);

  // Ten minutes later everything is open again, and a success clears earlier typing mistakes
  const from = (ip) => ({ headers: { "cf-connecting-ip": ip } });
  const later = Date.now() + 10 * 60 * 1000 + 1000;
  assert.equal(adminAuth.tryPassword(from("203.0.113.2"), "right-pw", later).ok, true);
  for (let round = 0; round < 3; round += 1) {
    for (let i = 0; i < 7; i += 1) assert.equal(adminAuth.tryPassword(from("203.0.113.3"), "wrong", later).status, 401);
    assert.equal(adminAuth.tryPassword(from("203.0.113.3"), "right-pw", later).ok, true);
  }
});

test("Admin-only analytics dashboard: session login, funnel tracking, device breakdown, and card management", async (t) => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-admin-test-"));
  const { handler } = createAppServer({
    dataDir: tmpDataDir,
    env: { ADMIN_PASSWORD: "super-secret-admin-pw" }
  });

  t.after(() => {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  // 1. Unauthenticated requests to /api/admin/stats are strictly rejected
  const unauthRes = await invokeHandler(handler, { url: "/api/admin/stats" });
  assert.equal(unauthRes.status, 401);

  // 2. Wrong password fails
  const badLogin = await invokeHandler(handler, {
    method: "POST",
    url: "/api/admin/login",
    headers: { "Content-Type": "application/json" },
    body: { password: "wrong" }
  });
  assert.equal(badLogin.status, 401);

  // 3. Valid password issues HttpOnly session cookie
  const okLogin = await invokeHandler(handler, {
    method: "POST",
    url: "/api/admin/login",
    headers: { "Content-Type": "application/json" },
    body: { password: "super-secret-admin-pw" }
  });
  assert.equal(okLogin.status, 200);
  const setCookie = okLogin.headers["set-cookie"];
  assert.ok(setCookie && setCookie.includes("pm_admin_session="));
  assert.ok(setCookie.includes("HttpOnly"));
  const cookiePair = setCookie.split(";")[0];

  // 4. Simulate studio visit, card creation, iPhone view, and recipient milestone interactions
  const iphoneUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";
  await invokeHandler(handler, { url: "/", headers: { "User-Agent": iphoneUa } });
  await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards",
    headers: { "Content-Type": "application/json", "User-Agent": iphoneUa },
    body: {
      preferredSlug: "mom-bday",
      payload: {
        presetId: "mom",
        themeId: "champagne-film",
        recipientName: "最愛的媽媽",
        letterBody: "媽媽生日快樂！",
        vouchers: [{ icon: "☕", title: "下午茶券" }]
      }
    }
  });

  await invokeHandler(handler, { url: "/api/cards/mom-bday", headers: { "User-Agent": iphoneUa } });
  for (const ev of ["envelope_open", "candle_blow", "letter_read", "gift_unbox"]) {
    const evRes = await invokeHandler(handler, {
      method: "POST",
      url: "/api/cards/mom-bday/events",
      headers: { "Content-Type": "application/json", "User-Agent": iphoneUa },
      body: { eventType: ev }
    });
    assert.equal(evRes.status, 200);
  }
  await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards/mom-bday/claim",
    headers: { "Content-Type": "application/json", "User-Agent": iphoneUa },
    body: { voucherIndex: 0 }
  });

  // 5. Fetch authenticated admin stats and verify metrics
  const statsRes = await invokeHandler(handler, {
    url: "/api/admin/stats",
    headers: { Cookie: cookiePair }
  });
  assert.equal(statsRes.status, 200);
  const stats = statsRes.json();
  assert.equal(stats.overview.totalCards, 1);
  assert.equal(stats.overview.totalViews, 1);
  assert.equal(stats.overview.studioVisits30d, 1);
  assert.equal(stats.overview.totalVouchersIssued, 1);
  assert.equal(stats.overview.totalVouchersRedeemed, 1);
  assert.equal(stats.overview.voucherRedeemRate, 100);
  assert.ok(stats.distributions.devices.ios >= 1);
  assert.equal(stats.distributions.presets.mom, 1);
  assert.equal(stats.cards[0].slug, "mom-bday");
  assert.equal(stats.cards[0].milestones.openedEnvelope, true);
  assert.equal(stats.cards[0].milestones.blewCandle, true);
  assert.equal(stats.cards[0].milestones.readLetter, true);
  assert.equal(stats.cards[0].milestones.unboxedGift, true);

  // 6. Admin can upgrade card to permanent and delete test card
  const permRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/admin/cards/mom-bday/permanent",
    headers: { Cookie: cookiePair }
  });
  assert.equal(permRes.status, 200);

  const delRes = await invokeHandler(handler, {
    method: "DELETE",
    url: "/api/admin/cards/mom-bday",
    headers: { Cookie: cookiePair }
  });
  assert.equal(delRes.status, 200);

  const afterDel = (await invokeHandler(handler, { url: "/api/admin/stats", headers: { Cookie: cookiePair } })).json();
  assert.equal(afterDel.overview.totalCards, 0);
});

test("Returning visitors reuse an unlock token, and the creator's own preview is not counted", async (t) => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-test-"));
  const { handler } = createAppServer({ dataDir: tmpDataDir });
  t.after(() => {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  const post = (url, body) =>
    invokeHandler(handler, { method: "POST", url, headers: { "Content-Type": "application/json" }, body });

  const createRes = await post("/api/cards", {
    preferredSlug: "remember-me",
    passcode: "1207",
    payload: { themeId: "cat-atelier", recipientName: "小明", letterBody: "秘密的信" }
  });
  assert.equal(createRes.status, 201);
  const { manageToken } = createRes.json();
  assert.ok(manageToken);

  // First visit: the right passcode hands back a token the device can keep instead of the passcode
  const firstVerify = await post("/api/cards/remember-me/verify", { passcode: "1207" });
  assert.equal(firstVerify.status, 200);
  const { unlockToken } = firstVerify.json();
  assert.equal(typeof unlockToken, "string");
  assert.ok(!unlockToken.includes("1207"));

  // Next visit: the token alone unlocks the letter
  const tokenVerify = await post("/api/cards/remember-me/verify", { unlockToken });
  assert.equal(tokenVerify.status, 200);
  assert.equal(tokenVerify.json().payload.letterBody, "秘密的信");

  // A forged token or an empty request does not
  assert.equal((await post("/api/cards/remember-me/verify", { unlockToken: "forged" })).status, 403);
  assert.equal((await post("/api/cards/remember-me/verify", {})).status, 403);

  // The creator unlocks with their manage token, never needing the passcode
  assert.equal((await post("/api/cards/remember-me/verify", { manageToken })).status, 200);
  assert.equal((await post("/api/cards/remember-me/verify", { manageToken: "nope" })).status, 403);

  // Creator preview: flagged, and the view count stays put
  const ownerView = await invokeHandler(handler, {
    url: "/api/cards/remember-me",
    headers: { "X-PM-Manage-Token": manageToken }
  });
  assert.equal(ownerView.status, 200);
  assert.equal(ownerView.json().isOwnerPreview, true);
  assert.equal(ownerView.json().viewsCount, 0);

  // A recipient visit (or a wrong token) counts as a real view
  const recipientView = await invokeHandler(handler, {
    url: "/api/cards/remember-me",
    headers: { "X-PM-Manage-Token": "wrong" }
  });
  assert.equal(recipientView.json().isOwnerPreview, false);
  assert.equal(recipientView.json().viewsCount, 1);
});

test("Sakura Teahouse theme: assets exist on disk, OG image resolves, and offline capsule embeds all illustrations", async (t) => {
  const sakura = getTheme("sakura-teahouse");
  assert.equal(sakura.id, "sakura-teahouse");
  assert.equal(sakura.particles, "sakura-petals");
  assert.ok(THEMES["sakura-teahouse"]);

  for (const key of ["hero", "seal", "gift", "vignette"]) {
    const rel = sakura.assets[key].replace(/^\//, "");
    const diskPath = path.resolve(process.cwd(), "public", rel);
    assert.ok(fs.existsSync(diskPath), `Missing asset ${diskPath}`);
    assert.ok(fs.statSync(diskPath).size > 10_000, `Asset ${diskPath} unexpectedly small`);
  }

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-sakura-test-"));
  const { handler } = createAppServer({ dataDir: tmpDataDir });
  t.after(() => {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  const createRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards",
    headers: { "Content-Type": "application/json" },
    body: {
      preferredSlug: "sakura-party",
      payload: {
        themeId: "sakura-teahouse",
        recipientName: "小櫻",
        headline: "春櫻茶屋生日快樂",
        letterBody: "願每個春天都有櫻花與小貓陪著妳！"
      }
    }
  });
  assert.equal(createRes.status, 201);
  assert.ok(createRes.json().qrSvg.includes("#C85A78"));

  const ogHtml = (await invokeHandler(handler, { url: "/c/sakura-party" })).text();
  assert.ok(ogHtml.includes("/assets/themes/sakura-teahouse/hero.jpg"));

  const capHtml = (await invokeHandler(handler, { url: "/api/cards/sakura-party/capsule" })).text();
  assert.ok(capHtml.includes("/assets/themes/sakura-teahouse/hero.jpg"));
  assert.ok(capHtml.includes("/assets/themes/sakura-teahouse/seal.jpg"));
  assert.ok(capHtml.includes("/assets/themes/sakura-teahouse/gift.jpg"));
  assert.ok(capHtml.includes("/assets/themes/sakura-teahouse/vignette.jpg"));
});

test("Seaside Party theme: no cat motif, assets exist, OG image and offline capsule use its own art", async (t) => {
  const seaside = getTheme("seaside-party");
  assert.equal(seaside.id, "seaside-party");
  assert.equal(seaside.particles, "sea-bubbles");
  assert.equal(seaside.motif, "🐚");
  assert.ok(!/貓|喵|🐾/.test(JSON.stringify(seaside)), "Seaside theme should not mention cats");

  for (const key of ["hero", "seal", "gift", "vignette"]) {
    assert.ok(seaside.assets[key].startsWith("/assets/themes/seaside-party/"), `${key} should be the theme's own art`);
    const diskPath = path.resolve(process.cwd(), "public", seaside.assets[key].replace(/^\//, ""));
    assert.ok(fs.existsSync(diskPath), `Missing asset ${diskPath}`);
    assert.ok(fs.statSync(diskPath).size > 10_000, `Asset ${diskPath} unexpectedly small`);
  }

  // The public pages describe how many themes there are; keep that in step with THEMES
  assert.equal(Object.keys(THEMES).length, 6);
  const studioHtml = fs.readFileSync(path.resolve(process.cwd(), "public/index.html"), "utf8");
  assert.ok(studioHtml.includes("六種手繪主題"));
  assert.ok(!studioHtml.includes("五種手繪主題"));

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-seaside-test-"));
  const { handler } = createAppServer({ dataDir: tmpDataDir });
  t.after(() => {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  const createRes = await invokeHandler(handler, {
    method: "POST",
    url: "/api/cards",
    headers: { "Content-Type": "application/json" },
    body: {
      preferredSlug: "seaside-party",
      payload: { themeId: "seaside-party", recipientName: "小海", headline: "海邊生日快樂", letterBody: "生日快樂！" }
    }
  });
  assert.equal(createRes.status, 201);
  assert.ok(createRes.json().qrSvg.includes("#2F7F9C"));

  const ogHtml = (await invokeHandler(handler, { url: "/c/seaside-party" })).text();
  assert.ok(ogHtml.includes("/assets/themes/seaside-party/hero.jpg"));

  const capHtml = (await invokeHandler(handler, { url: "/api/cards/seaside-party/capsule" })).text();
  for (const key of ["hero", "seal", "gift", "vignette"]) {
    assert.ok(capHtml.includes(`/assets/themes/seaside-party/${key}.jpg`));
  }
});

test("One ad on the canonical /wishes address and nowhere else", async (t) => {
  const adCode = /home-ad|adsbygoogle|googlesyndication|data-ad-|ca-pub-|關閉個人化廣告/;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "purrfect-ad-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const open = (AD_SLOT) => createAppServer({ dataDir, env: { AD_SLOT, ADMIN_PASSWORD: "ad-test-pw" } });

  const { handler, store } = open("1234567890");
  const read = async (url) => (await invokeHandler(handler, { url })).text();
  const html = await read("/wishes");
  assert.equal(html.match(/<ins class="adsbygoogle"/g).length, 1);
  assert.ok(html.includes('data-ad-client="ca-pub-4436419368682749" data-ad-slot="1234567890"'));
  assert.ok(html.includes('<aside class="home-ad" data-at="http://localhost:3210/wishes" hidden><small>廣告</small>'));
  assert.ok(html.indexOf('id="letter"') < html.indexOf('<aside class="home-ad"') && html.indexOf('<aside class="home-ad"') < html.indexOf("把祝福放進會動的生日卡片</h2>"));
  assert.ok(html.includes("policies.google.com/technologies/partner-sites") && html.includes("myadcenter.google.com"));
  assert.doesNotMatch(html, /__[A-Z_]+__|<!--\/?ad-->/);
  const loader = await invokeHandler(handler, { url: /src="(\/js\/home-ad\.js\?v=\w+)"/.exec(html)[1] });
  assert.equal(loader.status, 200);
  assert.match(loader.headers["content-type"], /javascript/);
  for (const url of ["/wishes?a=1", "/wishes.html", "/", "/c/demo", "/c/not-a-card", "/card.html", "/admin", "/nope"]) assert.doesNotMatch(await read(url), adCode, url);
  store.db.close();

  for (const slot of [undefined, "", '12"><script>']) {
    const off = open(slot);
    assert.doesNotMatch((await invokeHandler(off.handler, { url: "/wishes" })).text(), adCode);
    off.store.db.close();
  }
});
