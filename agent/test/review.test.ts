import { request } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { loadInbox } from "../src/inbox.js";
import { startHttp } from "../src/server.js";
import { TOOLS } from "../src/tools.js";
import { demoSetup } from "./helpers.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("read_inbox takes no source argument", () => {
  const tool = TOOLS.find((t) => t.name === "read_inbox");
  expect(Object.keys(tool?.shape ?? { x: 1 })).toEqual([]);
});

it("reads only files in the inbox folder, not folders named like files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "x-"));
  await mkdir(join(dir, "sub.json"));
  await writeFile(join(dir, "sub.json", "a.json"), "{}");
  const inbox = await loadInbox(dir);
  expect(inbox.items).toHaveLength(0);
  expect(inbox.problems).toEqual([]);
});

it("refuses plain http and private or loopback https addresses", async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  for (const url of [
    "http://93.184.216.34/",
    "https://127.0.0.1/",
    "https://localhost/",
    "https://10.0.0.5/",
    "https://192.168.1.1/",
    "https://169.254.169.254/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
  ])
    await expect(loadInbox(url)).rejects.toThrow();
  expect(fetchSpy).not.toHaveBeenCalled();
});

it("does not follow redirects", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(null, { status: 302, headers: { location: "https://127.0.0.1/" } }))));
  await expect(loadInbox("https://93.184.216.34/")).rejects.toThrow(/redirect/);
});

it("requires a token and checks the Host header", async () => {
  const { service } = await demoSetup({ preflight: true });
  await expect(startHttp(service, { port: 0, token: "" })).rejects.toThrow(/TOKEN/);
  const http = await startHttp(service, { port: 0, token: "s3cret" });
  try {
    const url = new URL(http.url);
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const send = (host: string) =>
      new Promise<number>((resolve, reject) => {
        const r = request(
          { host: "127.0.0.1", port: url.port, path: "/mcp", method: "POST", headers: { host, authorization: "Bearer s3cret", "content-type": "application/json", accept: "application/json, text/event-stream" } },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        r.on("error", reject);
        r.end(body);
      });
    expect(await send("attacker.example")).toBe(403);
    expect(await send(`localhost:${url.port}`)).toBe(200);
  } finally {
    await http.close();
  }
});
