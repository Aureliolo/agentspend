import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it } from "vitest";

import { createMcpServer, startHttp } from "../src/server.js";
import { demoSetup } from "./helpers.js";

function text(result: unknown): string {
  const content = (result as { content: { text: string }[] }).content;
  return content[0]?.text ?? "";
}

it("serves the five tools and returns structured rejections", async () => {
  const { service } = await demoSetup({ preflight: true });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(service).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);

  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  expect(names).toEqual(["account_state", "check_invoices", "payment_history", "pay_invoices", "read_inbox"].sort());

  const inbox = JSON.parse(text(await client.callTool({ name: "read_inbox", arguments: {} }))) as {
    items: { signed: unknown }[];
  };
  const overpay = inbox.items[1]?.signed;
  const paid = JSON.parse(text(await client.callTool({ name: "pay_invoices", arguments: { invoices: [overpay] } }))) as {
    status: string;
    by: string;
    results: { reasons: string[] }[];
  };
  expect(paid).toMatchObject({ status: "rejected", by: "preflight" });
  expect(paid.results[0]?.reasons).toEqual(["over-invoice-cap", "needs-owner-cosign"]);

  const bad = await client.callTool({ name: "check_invoices", arguments: { invoices: [{ invoice: {}, signature: "" }] } });
  expect(bad.isError).toBe(true);
});

it("serves Streamable HTTP and demands the token", async () => {
  const { service } = await demoSetup({ preflight: true });
  const http = await startHttp(service, { port: 0, token: "s3cret" });
  try {
    expect((await fetch(http.url, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await fetch(http.url, { headers: { authorization: "Bearer s3cret" } })).status).toBe(405);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(http.url), { requestInit: { headers: { authorization: "Bearer s3cret" } } }),
    );
    const state = JSON.parse(text(await client.callTool({ name: "account_state", arguments: {} }))) as { frozen: boolean };
    expect(state.frozen).toBe(false);
    await client.close();
  } finally {
    await http.close();
  }
});
