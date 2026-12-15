import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { createAppServer } from "../server/index.mjs";

// SQLite keeps freed rows in the database file and old page copies in the write-ahead log unless told otherwise.
function leftovers(dbFile, markers) {
  const bytes = Buffer.concat(
    ["", "-wal"].filter((suffix) => fs.existsSync(dbFile + suffix)).map((suffix) => fs.readFileSync(dbFile + suffix))
  );
  return markers.filter((marker) => bytes.includes(marker));
}

test("Expired and deleted cards leave no bytes in the database files while the server runs", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-erase-test-"));
  const dbFile = path.join(dataDir, "cards.sqlite");
  const { server, store } = createAppServer({ dataDir, env: { ADMIN_PASSWORD: "erase-admin-pw" } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, headers = {}) =>
    fetch(origin + url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

  const cards = [
    ["swept-card-c", { recipientName: "排程到期的小丙", letterBody: "排程到期的信", vouchers: [{ title: "排程到期的兌換券" }] }],
    ["opened-card-d", { recipientName: "開啟時到期的小丁", letterBody: "開啟時到期的信" }],
    ["deleted-card-e", { recipientName: "被刪除的小戊", letterBody: "被刪除的信" }]
  ];
  for (const [preferredSlug, payload] of cards) {
    assert.equal((await post("/api/cards", { preferredSlug, payload })).status, 201);
    assert.equal((await fetch(`${origin}/api/cards/${preferredSlug}`)).status, 200);
  }
  assert.equal((await post("/api/cards/swept-card-c/claim", { voucherIndex: 0 })).status, 200);
  assert.deepEqual(leftovers(dbFile, ["排程到期的小丙", "swept-card-c"]), ["排程到期的小丙", "swept-card-c"]);

  // Hourly sweep, expiry noticed on open, and admin deletion.
  const expire = store.db.prepare("UPDATE cards SET expires_at = 1 WHERE slug = ?");
  expire.run("swept-card-c");
  assert.equal(store.sweepExpiredCards(), 1);
  expire.run("opened-card-d");
  assert.equal((await fetch(`${origin}/api/cards/opened-card-d`)).status, 410);
  const login = await post("/api/admin/login", { password: "erase-admin-pw" });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(`${origin}/api/admin/cards/deleted-card-e`, { method: "DELETE", headers: { Cookie: cookie } })).status, 200);

  assert.deepEqual(
    leftovers(dbFile, [
      "排程到期的小丙", "排程到期的信", "排程到期的兌換券", "swept-card-c",
      "開啟時到期的小丁", "開啟時到期的信", "opened-card-d",
      "被刪除的小戊", "被刪除的信", "deleted-card-e"
    ]),
    []
  );
  // Funnel counts survive; they just no longer name a card that is gone.
  const views = store.db.prepare("SELECT COUNT(*) AS n, COUNT(slug) AS named FROM analytics_events WHERE event_type = 'card_view'").get();
  assert.deepEqual({ ...views }, { n: 3, named: 0 });
});
