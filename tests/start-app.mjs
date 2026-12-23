import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAppServer } from "../server/index.mjs";

// Runs the real server on a free port with its own empty data folder.
export async function startApp(t, options = {}) {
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
  const upload = async (bytes, name = "a.jpg") => {
    const res = await fetch(`${base}/api/uploads`, { method: "POST", headers: { "X-File-Name": name }, body: bytes });
    return (await res.json()).stagingId;
  };
  return { store, dataDir, base, send, upload };
}
