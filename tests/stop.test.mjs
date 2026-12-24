// Docker sends SIGTERM on redeploy. A server that ignores it is killed 30 seconds later, and the site is down until then.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

test("a stop signal lets the running upload finish, closes the database and exits", { timeout: 15_000 }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-stop-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const spare = net.createServer().listen(0, "127.0.0.1");
  await once(spare, "listening");
  const { port } = spare.address();
  spare.close();
  await once(spare, "close");

  const child = spawn(process.execPath, ["--no-warnings", fileURLToPath(new URL("../server/index.mjs", import.meta.url))], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir },
    stdio: ["ignore", "pipe", "inherit"]
  });
  const exited = once(child, "exit");
  t.after(() => child.kill("SIGKILL"));
  await once(child.stdout, "data");

  // The 100-continue reply proves the server is already handling this upload.
  const req = http.request({
    host: "127.0.0.1",
    port,
    method: "POST",
    path: "/api/uploads",
    agent: false,
    headers: { "X-File-Name": "a.jpg", Expect: "100-continue" }
  });
  const answered = once(req, "response");
  answered.catch(() => {});
  req.flushHeaders();
  await once(req, "continue");
  req.write("first half,");

  child.kill("SIGTERM");
  // Send the rest only after the server has stopped taking new connections.
  for (let open = true; open; ) {
    const probe = net.connect(port, "127.0.0.1");
    open = await Promise.race([
      once(probe, "connect").then(() => true),
      once(probe, "close").then(() => false)
    ]).catch(() => false);
    probe.destroy();
  }
  req.end("second half");
  const [res] = await answered;
  assert.equal(res.statusCode, 201);
  let body = "";
  for await (const part of res) body += part;

  assert.deepEqual(await exited, [0, null]);
  const saved = path.join(dataDir, "uploads", "_staging", JSON.parse(body).stagingId);
  assert.equal(fs.readFileSync(saved, "utf8"), "first half,second half");
  assert.ok(!fs.existsSync(path.join(dataDir, "cards.sqlite-wal")), "the write-ahead log is merged back");
});
