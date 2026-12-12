import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

import { createMcpServer, readBody } from "./server.js";
import type { Service } from "./service.js";

interface SimSession {
  service: Service;
  close(): void;
}

export interface PublicOptions {
  port: number;
  /** The one Host header value accepted, as the proxy sends it. */
  allowedHost: string;
  token: string;
  /** Opens one fresh simulated account. */
  open: () => Promise<SimSession>;
  /** A built static site served at /. */
  staticDir?: string;
  maxSessions?: number;
  idleMs?: number;
  now?: () => number;
}

interface Live {
  transport: StreamableHTTPServerTransport;
  sim: SimSession;
  lastSeen: number;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
  const shell = join(root, "index.html");
  const file = normalize(join(root, path === "/" ? "index.html" : path));
  // A path outside the root, or a missing file, gets the app shell.
  let served = file.startsWith(root + sep) ? file : shell;
  let data = await readFile(served).catch(() => undefined);
  if (!data) {
    served = shell;
    data = await readFile(shell);
  }
  res.writeHead(200, { "content-type": TYPES[extname(served)] ?? "application/octet-stream" });
  res.end(req.method === "HEAD" ? undefined : data);
}

/**
 * Streamable HTTP for the public simulation: one simulated account per MCP session, a cap on live
 * sessions, idle sessions dropped. Only the configured Host is served, and /mcp needs the bearer token.
 */
export async function startPublic(o: PublicOptions): Promise<{ url: string; close(): Promise<void>; sweep(): Promise<void>; live(): number }> {
  if (o.token === "") throw new Error("the HTTP transport needs AGENT_MCP_TOKEN, refusing to start without one");
  const now = o.now ?? Date.now;
  const maxSessions = o.maxSessions ?? 20;
  const idleMs = o.idleMs ?? 30 * 60_000;
  const sessions = new Map<string, Live>();
  let opening = 0;
  const staticRoot = o.staticDir ? resolve(o.staticDir) : undefined;

  const drop = async (id: string): Promise<void> => {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    s.sim.close();
    await s.transport.close();
  };
  const sweep = async (): Promise<void> => {
    for (const [id, s] of [...sessions]) if (now() - s.lastSeen > idleMs) await drop(id);
  };
  const makeRoom = async (): Promise<void> => {
    while (sessions.size + opening > maxSessions) {
      const oldest = [...sessions].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
      if (!oldest) return;
      await drop(oldest[0]);
    }
  };

  async function open(): Promise<StreamableHTTPServerTransport> {
    opening += 1;
    try {
      await makeRoom();
      const sim = await o.open();
      const server = createMcpServer(sim.service);
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (id) => void sessions.set(id, { transport, sim, lastSeen: now() }),
      });
      transport.onclose = () => {
        const id = transport.sessionId;
        if (id && sessions.delete(id)) sim.close();
        void server.close();
      };
      await server.connect(transport);
      return transport;
    } finally {
      opening -= 1;
    }
  }

  const http = createServer((req, res) => {
    void (async () => {
      try {
        if (req.headers.host?.toLowerCase() !== o.allowedHost.toLowerCase()) return void res.writeHead(403).end();
        if (req.url?.split("?")[0] !== "/mcp") {
          if (!staticRoot || (req.method !== "GET" && req.method !== "HEAD")) return void res.writeHead(404).end();
          await serveStatic(staticRoot, req, res); return;
        }
        if (req.headers.authorization !== `Bearer ${o.token}`) return void res.writeHead(401).end();
        const id = req.headers["mcp-session-id"];
        if (typeof id === "string") {
          const live = sessions.get(id);
          if (!live) return void res.writeHead(404).end();
          live.lastSeen = now();
          await live.transport.handleRequest(req, res, req.method === "POST" ? await readBody(req) : undefined); return;
        }
        if (req.method !== "POST") return void res.writeHead(405, { allow: "POST" }).end();
        const body = await readBody(req);
        if (!isInitializeRequest(body)) return void res.writeHead(400).end();
        await (await open()).handleRequest(req, res, body);
      } catch {
        if (!res.headersSent) res.writeHead(400).end();
      }
    })();
  });
  const timer = setInterval(() => void sweep(), 60_000);
  timer.unref();
  await new Promise<void>((resolve) => http.listen(o.port, "0.0.0.0", resolve));
  const addr = http.address();
  const port = typeof addr === "object" && addr ? addr.port : o.port;
  return {
    url: `http://0.0.0.0:${String(port)}/mcp`,
    sweep,
    live: () => sessions.size,
    close: async () => {
      clearInterval(timer);
      for (const id of [...sessions.keys()]) await drop(id);
      http.closeAllConnections();
      await new Promise<void>((resolve) => http.close(() => { resolve(); }));
    },
  };
}
