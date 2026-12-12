import { request } from "node:http";
import { createServer } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, it } from "vitest";

import { startPublic } from "../src/public.js";
import { demoSetup } from "./helpers.js";

const TOKEN = "s3cret";
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as { port: number };
  await new Promise<void>((r) => s.close(() => { r(); }));
  return port;
}

async function start(extra: Partial<Parameters<typeof startPublic>[0]> = {}) {
  const port = await freePort();
  const closed: number[] = [];
  let n = 0;
  const http = await startPublic({
    port,
    allowedHost: `127.0.0.1:${String(port)}`,
    token: TOKEN,
    open: async () => {
      const id = n++;
      const { service } = await demoSetup({ preflight: false });
      return { service, close: () => void closed.push(id) };
    },
    ...extra,
  });
  closers.push(() => http.close());
  return { http, port, closed };
}

async function connect(port: number): Promise<Client> {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${String(port)}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
    }),
  );
  closers.push(() => client.close());
  return client;
}

const call = async (c: Client, name: string, args: Record<string, unknown> = {}) =>
  JSON.parse(((await c.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]?.text ?? "") as Record<string, unknown>;

const status = (port: number, headers: Record<string, string>, path = "/mcp"): Promise<number> =>
  new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, method: "POST", headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    })
      .on("error", reject)
      .end("{}");
  });

it("serves the five tools to a bearer client and refuses a wrong token", async () => {
  const { port } = await start();
  const names = (await (await connect(port)).listTools()).tools.map((t) => t.name).sort();
  expect(names).toEqual(["account_state", "check_invoices", "pay_invoices", "payment_history", "read_inbox"]);
  expect(await status(port, { host: `127.0.0.1:${String(port)}`, authorization: "Bearer nope" })).toBe(401);
});

it("gives each MCP session its own account", async () => {
  const { port, http } = await start();
  const [a, b] = [await connect(port), await connect(port)];
  expect(http.live()).toBe(2);
  expect(await call(a, "pay_invoices", { invoices: ["01-honest.json"] })).toMatchObject({ status: "submitted" });
  expect(await call(a, "payment_history")).toHaveLength(1);
  expect(await call(b, "payment_history")).toHaveLength(0);
});

it("drops the oldest session at the cap and idle sessions after the idle time", async () => {
  let t = 0;
  const { port, http, closed } = await start({ maxSessions: 2, idleMs: 1000, now: () => t });
  const first = await connect(port);
  t = 10;
  await connect(port);
  t = 20;
  await connect(port);
  expect(http.live()).toBe(2);
  expect(closed).toEqual([0]);
  await expect(first.callTool({ name: "payment_history", arguments: {} })).rejects.toThrow();
  t = 5000;
  await http.sweep();
  expect(http.live()).toBe(0);
  expect(closed.sort()).toEqual([0, 1, 2]);
});

it("refuses every Host header but the configured one, for the site as well", async () => {
  const { port } = await start();
  const auth = { authorization: `Bearer ${TOKEN}` };
  expect(await status(port, { ...auth, host: "evil.example" })).toBe(403);
  expect(await status(port, { ...auth, host: "evil.example" }, "/")).toBe(403);
  expect(await status(port, { ...auth, host: `127.0.0.1:${String(port)}` })).toBe(400);
});

it("refuses to start without a token", async () => {
  await expect(startPublic({ port: 0, allowedHost: "x", token: "", open: () => Promise.reject(new Error("unused")) })).rejects.toThrow(
    /AGENT_MCP_TOKEN/,
  );
});
