import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const main = resolve(import.meta.dirname, "../src/main.ts");
const tsx = resolve(import.meta.dirname, "../node_modules/tsx/dist/cli.mjs");
const BASE_ENV = { AGENT_MCP_TOKEN: "", AGENT_PUBLIC_HOST: "", AGENT_STATIC_DIR: "", AGENT_MNEMONIC: "", PORT: "" };

let tmp = "";
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "agentspend-public-test-"));
  await writeFile(join(tmp, "index.html"), "<title>demo</title>");
});
afterAll(() => rm(tmp, { recursive: true, force: true }));

const env = (extra: Record<string, string>) => ({ ...process.env, ...BASE_ENV, TEMP: tmp, TMP: tmp, TMPDIR: tmp, ...extra });

it.each<{ name: string; args: string[]; env: Record<string, string>; says: string }>([
  { name: "without --sim", args: ["serve", "--public"], env: { AGENT_MCP_TOKEN: "t", AGENT_PUBLIC_HOST: "h" }, says: "--sim" },
  { name: "without a host", args: ["serve", "--sim", "--public"], env: { AGENT_MCP_TOKEN: "t" }, says: "AGENT_PUBLIC_HOST" },
  { name: "without a token", args: ["serve", "--sim", "--public"], env: { AGENT_PUBLIC_HOST: "h" }, says: "AGENT_MCP_TOKEN" },
])("public mode $name exits with one error line", async (c) => {
  const failed = await execFileAsync(process.execPath, [tsx, main, ...c.args], { env: env(c.env) }).then(
    () => undefined,
    (e: unknown) => e as { stderr: string; code: number },
  );
  expect(failed?.code).toBe(1);
  expect(failed?.stderr.trim().split("\n")).toHaveLength(1);
  expect(failed?.stderr).toContain(c.says);
}, 60_000);

it("public mode serves the real validators and the site on PORT, for the configured Host only", async () => {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const { port } = probe.address() as { port: number };
  await new Promise<void>((r) => probe.close(() => { r(); }));
  const host = `127.0.0.1:${String(port)}`;
  const child = spawn(process.execPath, [tsx, main, "serve", "--sim", "--public"], {
    env: env({ PORT: String(port), AGENT_PUBLIC_HOST: host, AGENT_MCP_TOKEN: "tok", AGENT_STATIC_DIR: tmp }),
  });
  let stderr = "";
  child.stderr.on("data", (c: Buffer) => void (stderr += c.toString()));
  const exited = new Promise<void>((done) => child.on("close", () => { done(); }));
  try {
    while (!stderr.includes("Public mode")) {
      if (child.exitCode !== null) throw new Error(stderr);
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(await (await fetch(`http://${host}/`)).text()).toContain("<title>demo</title>");
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://${host}/mcp`), { requestInit: { headers: { authorization: "Bearer tok" } } }),
    );
    expect((await client.listTools()).tools).toHaveLength(5);
    const paid = (await client.callTool({ name: "pay_invoices", arguments: { invoices: ["02-overpay.json"] } })) as {
      content: { text: string }[];
    };
    expect(JSON.parse(paid.content[0]?.text ?? "")).toMatchObject({ status: "rejected", by: "validator" });
    await client.close();
  } finally {
    child.kill();
    await exited;
  }
}, 180_000);
