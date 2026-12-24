import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createQuota } from "../server/quota.mjs";
import { startApp } from "./start-app.mjs";

const staged = (app) => fs.readdirSync(path.join(app.dataDir, "uploads", "_staging"));
const post = (app, name, body, headers = {}) =>
  fetch(`${app.base}/api/uploads`, { method: "POST", headers: { "X-File-Name": name, ...headers }, body });

// Stands in for the real converter: it takes a moment, notes how many run at once, and refuses "bad" photos.
function fakeConverter(t, app) {
  const bin = path.join(app.dataDir, "bin");
  const log = path.join(app.dataDir, "converter.log");
  fs.mkdirSync(bin);
  const script = `#!/bin/sh\necho start >> "${log}"\nsleep 0.4\necho end >> "${log}"\ngrep -q bad "$3" && exit 1\nprintf jpeg > "$4"\n`;
  fs.writeFileSync(path.join(bin, "heif-convert"), script, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "sips"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => (process.env.PATH = before));
  return () => fs.readFileSync(log, "utf8").trim().split("\n");
}

test("converting HEIC photos does not hold up the site, two at a time", { timeout: 20_000 }, async (t) => {
  const app = await startApp(t);
  const log = fakeConverter(t, app);
  const uploads = Promise.all(Array.from({ length: 5 }, (_, i) => post(app, "p.HEIC", `photo ${i}`)));
  let finished = false;
  uploads.then(() => (finished = true));
  let slowest = 0;
  let asked = 0;
  while (!finished) {
    const at = performance.now();
    await (await fetch(`${app.base}/api/health`)).text();
    slowest = Math.max(slowest, performance.now() - at);
    asked += 1;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(asked > 20 && slowest < 300, `slowest of ${asked} answers took ${Math.round(slowest)} ms`);
  for (const res of await uploads) {
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.convertedFromHeic, true);
    assert.equal(await (await fetch(app.base + body.previewUrl)).text(), "jpeg");
  }
  let running = 0;
  let most = 0;
  for (const line of log()) most = Math.max(most, (running += line === "start" ? 1 : -1));
  assert.equal(most, 2);
  assert.ok(staged(app).every((name) => name.endsWith(".jpg")));
});

test("a HEIC photo that cannot be converted is refused, and the next one still works", { timeout: 20_000 }, async (t) => {
  const app = await startApp(t);
  fakeConverter(t, app);
  const refused = await post(app, "p.heic", "bad");
  assert.equal(refused.status, 422);
  assert.match((await refused.json()).error, /JPG/);
  assert.deepEqual(staged(app), []);
  assert.equal((await post(app, "p.heic", "fine")).status, 201);
});

test("uploads stop while the disk is nearly full; opening cards goes on", async (t) => {
  t.mock.method(console, "error", () => {});
  const app = await startApp(t, { env: { ADMIN_PASSWORD: "test-only", MIN_FREE_GB: "9999999" } });
  assert.equal((await post(app, "a.jpg", "x")).status, 507);
  assert.deepEqual(staged(app), []);
  assert.equal((await app.send("/api/cards", { preferredSlug: "words", payload: { recipientName: "小測" } })).status, 201);
  assert.equal((await fetch(`${app.base}/c/words`)).status, 200);
});

test("one visitor cannot fill the disk, and does not stop anyone else", { timeout: 20_000 }, async (t) => {
  const app = await startApp(t);
  t.mock.method(console, "error", () => {});
  const ip = (address) => ({ "CF-Connecting-IP": address });
  for (let i = 0; i < 20; i += 1) {
    const req = http.request(`${app.base}/api/uploads`, {
      method: "POST",
      agent: false,
      headers: { ...ip(`2001:db8:1:1::${i + 1}`), "X-File-Name": "v.mp4", "Content-Length": 500 * 1024 * 1024 }
    });
    req.on("error", () => {});
    const sent = staged(app).length;
    req.write("start");
    while (staged(app).length === sent) await new Promise((r) => setTimeout(r, 2));
  }
  assert.equal((await post(app, "v.mp4", Buffer.alloc(300 * 1024 * 1024), ip("2001:db8:1:1::99"))).status, 429);
  assert.equal((await post(app, "a.jpg", "x", ip("2001:db8:1:2::1"))).status, 201);

  const make = async (address) =>
    (await app.send("/api/cards", { payload: { recipientName: "小測" } }, ip(address))).status;
  for (let i = 0; i < 120; i += 1) assert.equal(await make("203.0.113.1"), 201);
  assert.equal(await make("203.0.113.1"), 429);
  assert.equal(await make("203.0.113.2"), 201);
});

test("quota: a refused amount is not counted, and every window starts fresh", () => {
  const take = createQuota({ limit: 10, windowMs: 1000 });
  assert.equal(take("a", 7, 0), true);
  assert.equal(take("a", 4, 1), false);
  assert.equal(take("a", 3, 2), true);
  assert.equal(take("b", 10, 3), true);
  assert.equal(take("a", 1, 999), false);
  assert.equal(take("a", 10, 1000), true);
});
