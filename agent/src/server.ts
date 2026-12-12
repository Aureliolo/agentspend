import { createServer, type IncomingMessage } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import type { Service } from "./service.js";
import { TOOLS } from "./tools.js";
import { jsonSafe } from "./wire.js";

export function createMcpServer(service: Service): McpServer {
  const server = new McpServer({ name: "agentspend", version: "0.0.0" });
  for (const t of TOOLS) {
    server.registerTool(
      t.name,
      {
        title: t.title,
        description: t.description,
        inputSchema: t.shape,
        annotations: { readOnlyHint: t.readOnly, openWorldHint: false },
      },
      async (args: unknown) => ({
        content: [{ type: "text" as const, text: JSON.stringify(jsonSafe(await t.run(service, args)), null, 2) }],
      }),
    );
  }
  return server;
}

export async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > 1_000_000) throw new Error("body too large");
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

/** Stateless Streamable HTTP on /mcp. Loopback only, bearer token required, Host header checked. */
export async function startHttp(
  service: Service,
  opts: { port: number; token: string },
): Promise<{ url: string; close(): Promise<void> }> {
  if (opts.token === "") throw new Error("the HTTP transport needs AGENT_MCP_TOKEN, refusing to start without one");
  let allowedHosts: string[] = [];
  const http = createServer((req, res) => {
    void (async () => {
      try {
        if (req.url?.split("?")[0] !== "/mcp") return void res.writeHead(404).end();
        if (req.headers.authorization !== `Bearer ${opts.token}`)
          return void res.writeHead(401).end();
        if (req.method !== "POST") return void res.writeHead(405, { allow: "POST" }).end();
        const body = await readBody(req);
        const server = createMcpServer(service);
        /* eslint-disable @typescript-eslint/no-deprecated -- the SDK's own Host check is the only one in this bare node:http server */
        const transport = new StreamableHTTPServerTransport({
          enableJsonResponse: true,
          enableDnsRebindingProtection: true,
          allowedHosts,
        });
        /* eslint-enable @typescript-eslint/no-deprecated */;
        res.on("close", () => {
          void transport.close();
          void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch {
        if (!res.headersSent) res.writeHead(400).end();
      }
    })();
  });
  await new Promise<void>((resolve) => http.listen(opts.port, "127.0.0.1", resolve));
  const addr = http.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;
  allowedHosts = [`127.0.0.1:${String(port)}`, `localhost:${String(port)}`];
  return {
    url: `http://127.0.0.1:${String(port)}/mcp`,
    close: () =>
      new Promise((resolve) => {
        http.close(() => {
          resolve();
        });
      }),
  };
}
