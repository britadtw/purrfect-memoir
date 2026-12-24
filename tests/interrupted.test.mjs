// Visitors close the page halfway through a video, and phones lose their connection halfway through an upload.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { startApp } from "./start-app.mjs";

const BIG = 8 * 1024 * 1024; // more than fits in the network buffers, so the file is still being read
const staging = (app) => path.join(app.dataDir, "uploads", "_staging");
const closed = (stream) => stream.closed || new Promise((resolve) => stream.once("close", resolve));
const chunk = (index, total = 3) => ({ "X-File-Name": "v.mp4", "X-Upload-Id": "one", "X-Chunk-Index": index, "X-Total-Chunks": total });
const post = (app, headers, body) => fetch(`${app.base}/api/uploads`, { method: "POST", headers, body });

// Starts an upload, waits until the server is writing it to disk, then drops the connection.
async function dropUpload(app, headers, file) {
  const req = http.request(`${app.base}/api/uploads`, { method: "POST", agent: false, headers: { ...headers, "Content-Length": BIG } });
  req.on("error", () => {});
  const before = fs.existsSync(file()) ? fs.statSync(file()).size : 0;
  req.write(Buffer.alloc(100_000, 1));
  while (!fs.existsSync(file()) || fs.statSync(file()).size === before) await new Promise((r) => setTimeout(r, 5));
  req.destroy();
}

test("a visitor leaving halfway closes the file that was being sent", { timeout: 15_000 }, async (t) => {
  const app = await startApp(t);
  const reads = t.mock.method(fs, "createReadStream").mock;
  const logged = t.mock.method(console, "error", () => {}).mock;
  fs.writeFileSync(path.join(staging(app), "big.mp4"), Buffer.alloc(BIG, 7));

  for (const headers of [{}, { Range: "bytes=0-" }, { Range: `bytes=1000-${BIG - 1}` }]) {
    const req = http.get(`${app.base}/api/uploads/staging/big.mp4`, { agent: false, headers });
    req.on("error", () => {});
    const [res] = await once(req, "response");
    res.on("error", () => {});
    await once(res, "data");
    req.destroy();
    const file = reads.calls.at(-1).result;
    await closed(file);
    assert.ok(file.bytesRead < BIG, "it stopped before reading everything");
  }

  const whole = await fetch(`${app.base}/api/uploads/staging/big.mp4`);
  assert.equal(whole.headers.get("content-length"), String(BIG));
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(Buffer.alloc(BIG, 7)));
  const part = await fetch(`${app.base}/api/uploads/staging/big.mp4`, { headers: { Range: "bytes=5-14" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes 5-14/${BIG}`);
  assert.equal((await part.arrayBuffer()).byteLength, 10);
  await Promise.all(reads.calls.map((call) => closed(call.result)));
  assert.equal(logged.callCount(), 0, "leaving is not an error worth logging");
});

test("a file that cannot be read ends that reply, not the server", { timeout: 15_000 }, async (t) => {
  const app = await startApp(t);
  const id = await app.upload(Buffer.from("photo"));
  const open = fs.createReadStream;
  const broken = t.mock.method(fs, "createReadStream", (file, range) => open(`${file}.gone`, range));
  t.mock.method(console, "error", () => {});
  for (const headers of [{}, { Range: "bytes=0-2" }]) {
    const res = await fetch(`${app.base}/api/uploads/staging/${id}`, { headers });
    assert.equal(res.status, 500);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await res.text(), /ENOENT|uploads/);
  }
  broken.mock.restore();
  assert.equal(await (await fetch(`${app.base}/api/uploads/staging/${id}`)).text(), "photo");
});

test("an upload that breaks off leaves nothing open and nothing behind", { timeout: 15_000 }, async (t) => {
  const app = await startApp(t);
  const writes = t.mock.method(fs, "createWriteStream").mock;
  t.mock.method(console, "error", () => {});
  const only = () => path.join(staging(app), fs.readdirSync(staging(app))[0] || "none");
  const settled = async () => {
    await closed(writes.calls.at(-1).result);
    assert.deepEqual(fs.readdirSync(staging(app)), []);
  };

  await dropUpload(app, { "X-File-Name": "a.mp4" }, only);
  await settled();

  // A chunk that breaks off is undone, and can be sent again
  assert.equal((await post(app, chunk(2), "third")).status, 409, "no video without its beginning");
  assert.deepEqual(fs.readdirSync(staging(app)), []);
  const send = async (index, text, offset) => {
    const res = await post(app, { ...chunk(index), ...(offset === undefined ? {} : { "X-Chunk-Offset": offset }) }, text);
    return res.status === 201 ? (await res.json()).size : res.status;
  };
  const saved = path.join(staging(app), "one.mp4");
  for (const withOffset of [true, false]) {
    const at = (n) => (withOffset ? n : undefined);
    assert.equal(await send(0, "first,", at(0)), 6);
    await dropUpload(app, { ...chunk(1), ...(withOffset ? { "X-Chunk-Offset": 6 } : {}) }, () => saved);
    assert.equal(await send(1, "second,", at(6)), 13);
    assert.equal(await send(2, "third", at(13)), 18);
    assert.equal(fs.readFileSync(saved, "utf8"), "first,second,third");
  }

  // The chunk arrived but its answer got lost, so the browser sends it once more
  assert.equal(await send(1, "second,", 6), 13);
  assert.equal(await send(2, "third", 13), 18);
  assert.equal(await send(2, "third", 13), 18);
  assert.equal(fs.readFileSync(saved, "utf8"), "first,second,third");
  for (const odd of [99, -1, "x", 0, 1.5]) assert.equal(await send(1, "?", odd), 409);
  assert.equal(fs.readFileSync(saved, "utf8"), "first,second,third");
  await Promise.all(writes.calls.map((call) => closed(call.result)));
});

test("the same chunk sent twice at once is kept once", { timeout: 15_000 }, async (t) => {
  const app = await startApp(t);
  t.mock.method(console, "error", () => {});
  const file = path.join(staging(app), "one.mp4");
  for (const [index, offset, start] of [[0, 0, ""], [1, 6, "first,"]]) {
    fs.writeFileSync(file, start);
    // The first try is still open on the server when the second arrives
    const first = http.request(`${app.base}/api/uploads`, { method: "POST", agent: false, headers: { ...chunk(index), "X-Chunk-Offset": offset, "Content-Length": 1000 } });
    first.on("error", () => {});
    first.write("half of it");
    while (!fs.readFileSync(file, "utf8").endsWith("half of it")) await new Promise((r) => setTimeout(r, 5));
    assert.equal((await post(app, { ...chunk(index), "X-Chunk-Offset": offset }, "all of it")).status, 201);
    first.destroy();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(fs.readFileSync(file, "utf8"), `${start}all of it`);
  }
});

test("a video over the limit is refused with a reason and removed", { timeout: 15_000 }, async (t) => {
  const app = await startApp(t);
  t.mock.method(console, "error", () => {});
  const file = path.join(staging(app), "one.mp4");
  fs.writeFileSync(file, "");
  fs.truncateSync(file, 500 * 1024 * 1024 - 3);
  assert.equal((await post(app, chunk(1), "abc")).status, 201);
  const res = await post(app, chunk(2), "d");
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /500MB/);
  assert.equal(fs.existsSync(file), false);
});
