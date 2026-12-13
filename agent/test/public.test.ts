import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { startPublic } from "../src/public.js";
import { startSimHost } from "../src/sim-host.js";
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
    minOpenGapMs: 0,
    clientGapMs: 0,
    protectMs: 0,
    maxPerClient: 100,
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

it("keeps /healthz answering while the worker opens sessions and runs pays", async () => {
  const sim = startSimHost();
  closers.push(() => sim.stop());
  await sim.ready;
  const { port, http } = await start({ ready: () => sim.isReady(), open: () => sim.open({ preflight: false }) });
  const state = { polling: true };
  const answered: number[] = [];
  const poll = (async () => {
    while (state.polling) {
      await fetch(`http://127.0.0.1:${String(port)}/healthz`).then((r) => r.text());
      answered.push(performance.now());
      await new Promise((r) => setTimeout(r, 5));
    }
  })();
  const rateBetween = (from: number, to: number): number => answered.filter((a) => a > from && a < to).length / (to - from);
  // The idle rate sets the scale, so a slow runner lowers both rates alike. Work held on the main thread
  // leaves /healthz unanswered for about the whole job, and the rate during it falls to a small share of idle.
  const idleFrom = performance.now();
  await new Promise((r) => setTimeout(r, 1000));
  const idle = rateBetween(idleFrom, performance.now());
  const from = performance.now();
  const clients = await Promise.all([0, 1, 2].map(() => connect(port)));
  const pays = await Promise.all(clients.map((c) => call(c, "pay_invoices", { invoices: ["01-honest.json"] })));
  const busy = rateBetween(from, performance.now());
  state.polling = false;
  await poll;
  expect(pays.map((p) => p.status)).toEqual(["submitted", "submitted", "submitted"]);
  expect(http.live()).toBe(3);
  expect(idle).toBeGreaterThan(0);
  expect(busy).toBeGreaterThan(idle / 4);
}, 300_000);

it("says starting and refuses a new session until the chain is ready", async () => {
  const state = { ready: false };
  const { port } = await start({ ready: () => state.ready });
  const healthz = async () => (await fetch(`http://127.0.0.1:${String(port)}/healthz`)).text();
  expect(await healthz()).toBe("starting");
  expect((await sessionOf(port)).status).toBe(503);
  state.ready = true;
  expect(await healthz()).toBe("ready");
  expect((await sessionOf(port)).status).toBe(200);
});

const headersFor = (port: number, extra: Record<string, string> = {}): Record<string, string> => ({
  host: `127.0.0.1:${String(port)}`,
  authorization: `Bearer ${TOKEN}`,
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  ...extra,
});

const sessionOf = async (port: number, headers: Record<string, string> = {}): Promise<{ status: number; id?: string }> => {
  const r = await fetch(`http://127.0.0.1:${String(port)}/mcp`, {
    method: "POST",
    headers: headersFor(port, headers),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } },
    }),
  });
  return { status: r.status, id: r.headers.get("mcp-session-id") ?? undefined };
};

const send = (port: number, id: string, method: string, params: Record<string, unknown> = {}): Promise<number> =>
  fetch(`http://127.0.0.1:${String(port)}/mcp`, {
    method: "POST",
    headers: headersFor(port, { "mcp-session-id": id, "mcp-protocol-version": "2025-03-26" }),
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, params }),
  }).then((r) => r.status);

const initialise = (port: number): Promise<number> => sessionOf(port).then((r) => r.status);

it("drops the oldest session when the cap is reached", async () => {
  let t = 0;
  const { port, http, closed } = await start({ maxSessions: 2, now: () => t });
  const first = await connect(port);
  t = 10;
  await connect(port);
  t = 20;
  await connect(port);
  expect(http.live()).toBe(2);
  expect(closed).toEqual([0]);
  await expect(first.callTool({ name: "payment_history", arguments: {} })).rejects.toThrow();
});

it("drops only the idle sessions on a sweep", async () => {
  let t = 0;
  const { port, http, closed } = await start({ idleMs: 1000, now: () => t });
  await initialise(port);
  t = 4500;
  await initialise(port);
  t = 5000;
  await http.sweep();
  expect(http.live()).toBe(1);
  expect(closed).toEqual([0]);
});

it("holds the cap when initialisations arrive in parallel", async () => {
  const { port, http } = await start({ maxSessions: 3, protectMs: 60_000 });
  const codes = await Promise.all(Array.from({ length: 12 }, () => initialise(port)));
  expect(codes.filter((c) => c === 200)).toHaveLength(3);
  expect(codes.filter((c) => c === 503)).toHaveLength(9);
  expect(http.live()).toBe(3);
});

it("makes a new session inside the gap wait its turn, and refuses one that would wait too long", async () => {
  const { port, http } = await start({ minOpenGapMs: 60, maxOpenWaitMs: 100, now: () => 0 });
  expect(await initialise(port)).toBe(200);
  expect(await initialise(port)).toBe(200);
  expect(await initialise(port)).toBe(429);
  expect(http.live()).toBe(2);
});

it("lets three judges from three addresses open at the same moment", async () => {
  const { port, http } = await start({ minOpenGapMs: 300, trustProxy: 1 });
  const codes = await Promise.all(["1.1.1.1", "2.2.2.2", "3.3.3.3"].map(async (ip) => (await sessionOf(port, { "x-forwarded-for": ip })).status));
  expect(codes).toEqual([200, 200, 200]);
  expect(http.live()).toBe(3);
});

it("tells the host when the worker dies after it was ready", async () => {
  const lost: Error[] = [];
  const sim = startSimHost((e) => { lost.push(e); });
  await sim.ready;
  await sim.crash();
  await vi.waitFor(() => { expect(lost).toHaveLength(1); });
  await sim.stop();
  expect(lost).toHaveLength(1);
}, 120_000);

it("does not report an orderly stop as a lost worker", async () => {
  const lost: Error[] = [];
  const sim = startSimHost((e) => { lost.push(e); });
  await sim.ready;
  await sim.stop();
  await new Promise((r) => setTimeout(r, 100));
  expect(lost).toHaveLength(0);
}, 120_000);

it("never evicts a recently used session, and refuses with 503 when all are recent", async () => {
  let t = 0;
  const { port, http, closed } = await start({ maxSessions: 1, protectMs: 120_000, now: () => t });
  expect(await initialise(port)).toBe(200);
  t = 119_999;
  expect(await initialise(port)).toBe(503);
  expect(closed).toEqual([]);
  t = 120_000;
  expect(await initialise(port)).toBe(200);
  expect(closed).toEqual([0]);
  expect(http.live()).toBe(1);
});

it("builds no account for an initialise the SDK would refuse", async () => {
  const { port, closed } = await start();
  const res = await fetch(`http://127.0.0.1:${String(port)}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } } }),
  });
  expect(res.status).toBe(406);
  expect(closed).toEqual([]);
});

it("guards /mcp by Host, while /healthz and the site answer any Host", async () => {
  const { port } = await start();
  const auth = { authorization: `Bearer ${TOKEN}` };
  expect(await status(port, { ...auth, host: "evil.example" })).toBe(403);
  expect(await status(port, { ...auth, host: `127.0.0.1:${String(port)}` })).toBe(400);
  expect((await fetch(`http://127.0.0.1:${String(port)}/healthz`, { headers: { host: "probe.internal" } })).status).toBe(200);
});

describe("static site", () => {
  let dir = "";
  beforeAll(async () => {
    const parent = await mkdtemp(join(tmpdir(), "agentspend-site-"));
    dir = join(parent, "dist");
    await mkdir(join(dir, "assets"), { recursive: true });
    await writeFile(join(dir, "index.html"), "<html><head></head><body>shell</body></html>");
    await writeFile(join(dir, "assets", "app.js"), "console.log(1)");
    await writeFile(join(parent, "secret.txt"), "SECRET");
  });
  afterAll(() => rm(join(dir, ".."), { recursive: true, force: true }));
  const get = async (path: string, host = "elsewhere.example") => {
    const { port } = await start({ staticDir: dir });
    return fetch(`http://127.0.0.1:${String(port)}${path}`, { headers: { host } });
  };

  it("serves a file with its type, any Host", async () => {
    const res = await get("/assets/app.js");
    expect(res.headers.get("content-type")).toContain("text/javascript");
    expect(await res.text()).toBe("console.log(1)");
  });
  it("gives the shell, with the connect tag, for / and unknown paths", async () => {
    for (const path of ["/", "/nothing/here"]) {
      const body = await (await get(path)).text();
      expect(body).toContain("shell");
      expect(body).toContain('<meta name="agent-connect" content="/connect">');
    }
  });
  it.each(["/..%2Fsecret.txt", "/%2e%2e/secret.txt", "/..%5Csecret.txt", "/assets/..%2F..%2Fsecret.txt"])("does not climb out of the site folder with %s", async (path) => {
    expect(await (await get(path)).text()).not.toContain("SECRET");
  });
  it("shows the token and the URL on /connect, escaped", async () => {
    const { port } = await start({ staticDir: dir, token: "t<k>&" });
    const body = await (await fetch(`http://127.0.0.1:${String(port)}/connect`)).text();
    expect(body).toContain(`http://127.0.0.1:${String(port)}/mcp`);
    expect(body).toContain("Bearer t&#60;k&#62;&#38;");
  });
});

it("refuses to start without a token", async () => {
  await expect(startPublic({ port: 0, allowedHost: "x", token: "", open: () => Promise.reject(new Error("unused")) })).rejects.toThrow(
    /AGENT_MCP_TOKEN/,
  );
});

it("holds one client to three sessions and drops its oldest", async () => {
  const { port, http, closed } = await start({ maxPerClient: 3 });
  for (let i = 0; i < 5; i++) expect((await sessionOf(port)).status).toBe(200);
  expect(http.live()).toBe(3);
  expect(closed).toEqual([0, 1]);
});

it("keeps clients apart by the forwarded address only when the proxy is trusted", async () => {
  const trusted = await start({ maxPerClient: 1, trustProxy: 1 });
  expect((await sessionOf(trusted.port, { "x-forwarded-for": "1.1.1.1, 10.0.0.1" })).status).toBe(200);
  expect((await sessionOf(trusted.port, { "x-forwarded-for": "2.2.2.2" })).status).toBe(200);
  expect(trusted.http.live()).toBe(2);
  // A forged first entry does not make a new client: the proxy's appended entry is the key.
  await sessionOf(trusted.port, { "x-forwarded-for": "9.9.9.9, 10.0.0.1" });
  expect(trusted.http.live()).toBe(2);
  const open = await start({ maxPerClient: 1 });
  await sessionOf(open.port, { "x-forwarded-for": "1.1.1.1" });
  await sessionOf(open.port, { "x-forwarded-for": "2.2.2.2" });
  expect(open.http.live()).toBe(1);
});

it("takes the client from the Nth entry from the end of X-Forwarded-For", async () => {
  const two = await start({ maxPerClient: 1, trustProxy: 2 });
  await sessionOf(two.port, { "x-forwarded-for": "1.1.1.1, 10.0.0.1, 172.16.0.1" });
  await sessionOf(two.port, { "x-forwarded-for": "2.2.2.2, 10.0.0.1, 172.16.0.1" });
  await sessionOf(two.port, { "x-forwarded-for": "3.3.3.3, 172.16.0.1" });
  expect(two.http.live()).toBe(2);
  const off = await start({ maxPerClient: 1, trustProxy: 0 });
  await sessionOf(off.port, { "x-forwarded-for": "1.1.1.1" });
  await sessionOf(off.port, { "x-forwarded-for": "2.2.2.2" });
  expect(off.http.live()).toBe(1);
});

it("prefers the client header when it is set and present", async () => {
  const { port, http } = await start({ maxPerClient: 1, trustProxy: 1, clientHeader: "CF-Connecting-IP" });
  const edge = { "x-forwarded-for": "10.0.0.9" };
  await sessionOf(port, { ...edge, "cf-connecting-ip": "1.1.1.1" });
  await sessionOf(port, { ...edge, "cf-connecting-ip": "2.2.2.2" });
  expect(http.live()).toBe(2);
  await sessionOf(port, edge);
  expect(http.live()).toBe(3);
  await sessionOf(port, { ...edge, "cf-connecting-ip": "1.1.1.1" });
  expect(http.live()).toBe(3);
});

it("spaces new sessions of one client by default at 3 s", async () => {
  let t = 0;
  const { port } = await start({ minOpenGapMs: undefined, clientGapMs: undefined, trustProxy: 1, now: () => t });
  const a = { "x-forwarded-for": "1.1.1.1" };
  expect((await sessionOf(port, a)).status).toBe(200);
  t = 2999;
  expect((await sessionOf(port, a)).status).toBe(429);
  t = 3000;
  expect((await sessionOf(port, a)).status).toBe(200);
});

it("does not let a client that only pings lock a new client out", async () => {
  let t = 0;
  const { port, http } = await start({ maxSessions: 2, protectMs: 60_000, maxPerClient: 2, trustProxy: 1, now: () => t });
  const squat = [];
  squat.push((await sessionOf(port, { "x-forwarded-for": "6.6.6.6" })).id ?? "");
  squat.push((await sessionOf(port, { "x-forwarded-for": "6.6.6.6" })).id ?? "");
  for (const at of [30_000, 60_000, 90_000]) {
    t = at;
    for (const id of squat) expect(await send(port, id, "ping")).toBe(200);
    await send(port, squat[0] ?? "", "tools/list");
  }
  expect((await sessionOf(port, { "x-forwarded-for": "7.7.7.7" })).status).toBe(200);
  expect(http.live()).toBe(2);
});

it("still protects a session whose tool call is recent", async () => {
  let t = 0;
  const { port } = await start({ maxSessions: 1, protectMs: 60_000, trustProxy: 1, now: () => t });
  const id = (await sessionOf(port, { "x-forwarded-for": "6.6.6.6" })).id ?? "";
  t = 50_000;
  await send(port, id, "tools/call", { name: "account_state", arguments: {} });
  t = 100_000;
  expect((await sessionOf(port, { "x-forwarded-for": "7.7.7.7" })).status).toBe(503);
});

it("spaces one client's new sessions by the client gap", async () => {
  let t = 0;
  const { port } = await start({ clientGapMs: 10_000, trustProxy: 1, now: () => t });
  const a = { "x-forwarded-for": "1.1.1.1" };
  expect((await sessionOf(port, a)).status).toBe(200);
  t = 9_999;
  expect((await sessionOf(port, a)).status).toBe(429);
  expect((await sessionOf(port, { "x-forwarded-for": "2.2.2.2" })).status).toBe(200);
  t = 10_000;
  expect((await sessionOf(port, a)).status).toBe(200);
});

it("keeps a client's oldest session when its new one is refused", async () => {
  let t = 0;
  const { port, http } = await start({ maxPerClient: 1, clientGapMs: 10_000, now: () => t });
  const first = await sessionOf(port);
  t = 5_000;
  expect((await sessionOf(port)).status).toBe(429);
  expect(await send(port, first.id ?? "", "ping")).toBe(200);
  expect(http.live()).toBe(1);
});

it("sets TRUST_PROXY in the image, since the hosted server sits behind one proxy", async () => {
  expect(await readFile(new URL("../../Dockerfile", import.meta.url), "utf8")).toContain("TRUST_PROXY=1");
});

it("caps the V8 old space at 256 MB in the image, leaving room for the 150 MB outside the heap on a 512 MB plan", async () => {
  expect(await readFile(new URL("../../Dockerfile", import.meta.url), "utf8")).toContain("--max-old-space-size=256");
});
