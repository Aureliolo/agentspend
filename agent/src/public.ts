import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { pipeline } from "node:stream";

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
  /** The one Host header value accepted on /mcp, as the proxy sends it. */
  allowedHost: string;
  token: string;
  /** Opens one fresh simulated account. */
  open: () => Promise<SimSession>;
  /** False while the chain is still booting: /healthz says "starting" and a new session gets 503. Defaults to ready. */
  ready?: () => boolean;
  /** A built static site served at /. */
  staticDir?: string;
  maxSessions?: number;
  idleMs?: number;
  /** Fewest ms between two new sessions, for the whole server. An open that arrives sooner waits its turn. */
  minOpenGapMs?: number;
  /** Longest an open may wait for its turn before it gets 429. */
  maxOpenWaitMs?: number;
  /** Fewest ms between two new sessions of one client. */
  clientGapMs?: number;
  /** A session with a tool call within this many ms is never evicted to make room. A ping or a list does not count. */
  protectMs?: number;
  /** Most live sessions one client may hold. Its oldest goes first, whatever its protection. */
  maxPerClient?: number;
  /** Proxy hops that each append the peer to X-Forwarded-For: the client is that many entries from the end. 0 uses the socket address. Entries further left are client-chosen. */
  trustProxy?: number;
  /** Header the edge proxy sets to the client address, such as cf-connecting-ip. When present it wins. Safe only if the origin cannot be reached around that proxy. */
  clientHeader?: string;
  now?: () => number;
}

interface Live {
  transport: StreamableHTTPServerTransport;
  sim: SimSession;
  client: string;
  /** Any request, for the idle sweep. */
  lastSeen: number;
  /** The last tool call, for eviction protection. */
  lastUsed: number;
}

const callsTool = (body: unknown): boolean =>
  (Array.isArray(body) ? body : [body]).some((m) => typeof m === "object" && m !== null && (m as { method?: unknown }).method === "tools/call");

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

// The dashboard reads this tag to show its "Connect an agent" link in the sidebar.
const CONNECT_TAG = '<meta name="agent-connect" content="/connect">';

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

function connectPage(token: string, host: string, ready: boolean): string {
  const local = /^(127\.0\.0\.1|localhost)(:|$)/.test(host);
  const url = `${local ? "http" : "https"}://${host}/mcp`;
  const header = `Authorization: Bearer ${token}`;
  const cmd = `claude mcp add --transport http agentspend ${url} --header "${header}"`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect an agent</title></head><body style="font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem"><h1>Connect an agent</h1>${ready ? "" : "<p><strong>The demo chain is starting. Try again in a few seconds.</strong></p>"}<p>Any MCP client that takes a remote Streamable HTTP server can use this demo. Each session gets its own simulated account.</p><pre>URL:    ${escapeHtml(url)}
Header: ${escapeHtml(header)}</pre><p>Claude Code:</p><pre style="white-space:pre-wrap">${escapeHtml(cmd)}</pre><p><a href="/">Back to the dashboard</a></p></body></html>`;
}

async function sendStatic(root: string, shell: () => Promise<string>, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
  const index = join(root, "index.html");
  const file = normalize(join(root, path === "/" ? "index.html" : path));
  // A path outside the root, or a missing file, gets the app shell.
  const info = file.startsWith(root + sep) && file !== index ? await stat(file).catch(() => undefined) : undefined;
  if (!info?.isFile()) {
    const html = await shell();
    res.writeHead(200, { "content-type": TYPES[".html"], "content-length": Buffer.byteLength(html) });
    res.end(req.method === "HEAD" ? undefined : html);
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": info.size });
  // Streamed, so a client that stops reading holds one chunk, not the whole file.
  if (req.method === "HEAD") res.end();
  else pipeline(createReadStream(file), res, () => undefined);
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter: number,
  ) {
    super(`refused with ${String(status)}`);
  }
}

/**
 * Streamable HTTP for the public simulation: one simulated account per MCP session, a cap on live
 * sessions, idle sessions dropped. /mcp needs the configured Host and the bearer token. /healthz, /connect and the site are open.
 */
export async function startPublic(o: PublicOptions): Promise<{ url: string; close(): Promise<void>; sweep(): Promise<void>; live(): number }> {
  if (o.token === "") throw new Error("the HTTP transport needs AGENT_MCP_TOKEN, refusing to start without one");
  const now = o.now ?? Date.now;
  const maxSessions = o.maxSessions ?? 20;
  const idleMs = o.idleMs ?? 15 * 60_000;
  const minOpenGapMs = o.minOpenGapMs ?? 300;
  const isReady = o.ready ?? (() => true);
  const maxOpenWaitMs = o.maxOpenWaitMs ?? 5000;
  const clientGapMs = o.clientGapMs ?? 3000;
  const protectMs = o.protectMs ?? 2 * 60_000;
  const maxPerClient = o.maxPerClient ?? 3;
  const sessions = new Map<string, Live>();
  let opening = 0;
  const openingBy = new Map<string, number>();
  const lastOpenBy = new Map<string, number>();
  const clientOf = (req: IncomingMessage): string => {
    const entries = (name: string): string[] => {
      const v = req.headers[name];
      return (Array.isArray(v) ? v.join(",") : (v ?? "")).split(",").map((e) => e.trim()).filter((e) => e !== "");
    };
    const hops = o.trustProxy ?? 0;
    const viaHeader = o.clientHeader ? entries(o.clientHeader.toLowerCase()).at(-1) : undefined;
    const viaHops = hops > 0 ? entries("x-forwarded-for").at(-hops) : undefined;
    return viaHeader ?? viaHops ?? req.socket.remoteAddress ?? "unknown";
  };
  let lastOpen = -Infinity;
  const staticRoot = o.staticDir ? resolve(o.staticDir) : undefined;
  let shellHtml: Promise<string> | undefined;
  const shell = (): Promise<string> => {
    shellHtml ??= readFile(join(staticRoot ?? "", "index.html"), "utf8").then((h) =>
      h.includes("</head>") ? h.replace("</head>", () => CONNECT_TAG + "</head>") : CONNECT_TAG + h,
    );
    return shellHtml;
  };

  const drop = async (id: string): Promise<void> => {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    s.sim.close();
    await s.transport.close();
  };
  const sweep = async (): Promise<void> => {
    for (const [id, s] of [...sessions]) if (now() - s.lastSeen > idleMs) await drop(id);
    for (const [c, at] of [...lastOpenBy]) if (now() - at >= clientGapMs) lastOpenBy.delete(c);
  };
  // Synchronous from the check to the reservation, so parallel initialisations cannot pass the cap together.
  // Returns how long this open waits for its turn in the server-wide spacing.
  const admit = (client: string): number => {
    const t = now();
    const turn = Math.max(t, lastOpen + minOpenGapMs);
    if (turn - t > maxOpenWaitMs) throw new Refusal(429, Math.ceil(minOpenGapMs / 1000));
    const sinceClient = t - (lastOpenBy.get(client) ?? -Infinity);
    if (sinceClient < clientGapMs) throw new Refusal(429, Math.ceil((clientGapMs - sinceClient) / 1000));
    // Every refusal comes before any drop, so a refused open costs nobody a session.
    const mine = [...sessions].filter(([, s]) => s.client === client).sort((x, y) => x[1].lastSeen - y[1].lastSeen);
    const ownDrops = mine.slice(0, Math.max(0, mine.length + (openingBy.get(client) ?? 0) + 1 - maxPerClient));
    if (ownDrops.length === 0 && (openingBy.get(client) ?? 0) + 1 > maxPerClient) throw new Refusal(429, 1);
    const dropped = new Set(ownDrops.map(([id]) => id));
    const needed = sessions.size - dropped.size + opening + 1 - maxSessions;
    const victims = needed > 0
      ? [...sessions].filter(([id, s]) => !dropped.has(id) && t - s.lastUsed >= protectMs).sort((x, y) => x[1].lastUsed - y[1].lastUsed).slice(0, needed)
      : [];
    if (victims.length < needed) throw new Refusal(503, 30);
    for (const [id] of [...ownDrops, ...victims]) void drop(id);
    lastOpen = turn;
    lastOpenBy.set(client, t);
    opening += 1;
    openingBy.set(client, (openingBy.get(client) ?? 0) + 1);
    return turn - t;
  };

  /** The slot stays reserved until `done`, which runs once the session is registered or the request failed. */
  async function open(client: string): Promise<{ transport: StreamableHTTPServerTransport; done(): void }> {
    if (!isReady()) throw new Refusal(503, 5);
    const wait = admit(client);
    let sim: SimSession | undefined;
    let released = false;
    const release = (): void => {
      if (!released) {
        opening -= 1;
        openingBy.set(client, (openingBy.get(client) ?? 1) - 1);
      }
      released = true;
    };
    try {
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      sim = await o.open();
      const opened = sim;
      const server = createMcpServer(opened.service);
      const transport = new StreamableHTTPServerTransport({
        enableJsonResponse: true,
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (id) => void sessions.set(id, { transport, sim: opened, client, lastSeen: now(), lastUsed: now() }),
      });
      transport.onclose = () => {
        const id = transport.sessionId;
        if (id && sessions.delete(id)) opened.close();
        void server.close();
      };
      await server.connect(transport);
      return {
        transport,
        done: () => {
          release();
          if (!transport.sessionId || !sessions.has(transport.sessionId)) {
            opened.close();
            void transport.close();
          }
        },
      };
    } catch (e) {
      release();
      sim?.close();
      throw e;
    }
  }

  const http = createServer((req, res) => {
    void (async () => {
      try {
        const path = req.url?.split("?")[0];
        if (path !== "/mcp") {
          if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(404).end();
          if (path === "/healthz") return void res.writeHead(200, { "content-type": "text/plain" }).end(req.method === "HEAD" ? undefined : isReady() ? "ready" : "starting");
          if (path === "/connect") {
            const html = connectPage(o.token, o.allowedHost, isReady());
            res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-store" }).end(req.method === "HEAD" ? undefined : html);
            return;
          }
          if (!staticRoot) return void res.writeHead(404).end();
          await sendStatic(staticRoot, shell, req, res);
          return;
        }
        if (req.headers.host?.toLowerCase() !== o.allowedHost.toLowerCase()) return void res.writeHead(403).end();
        if (req.headers.authorization !== `Bearer ${o.token}`) return void res.writeHead(401).end();
        const id = req.headers["mcp-session-id"];
        if (typeof id === "string") {
          const live = sessions.get(id);
          if (!live) return void res.writeHead(404).end();
          live.lastSeen = now();
          const body = req.method === "POST" ? await readBody(req) : undefined;
          if (callsTool(body)) live.lastUsed = now();
          await live.transport.handleRequest(req, res, body);
          return;
        }
        if (req.method !== "POST") return void res.writeHead(405, { allow: "POST" }).end();
        const body = await readBody(req);
        if (!isInitializeRequest(body)) return void res.writeHead(400).end();
        // The SDK checks these too, but only after a simulated account has been built.
        const accept = req.headers.accept ?? "";
        if (!accept.includes("application/json") || !accept.includes("text/event-stream")) return void res.writeHead(406).end();
        if (!(req.headers["content-type"] ?? "").includes("application/json")) return void res.writeHead(415).end();
        const opened = await open(clientOf(req));
        try {
          await opened.transport.handleRequest(req, res, body);
        } finally {
          opened.done();
        }
      } catch (e) {
        if (res.headersSent) return;
        if (e instanceof Refusal) res.writeHead(e.status, { "retry-after": String(e.retryAfter) }).end();
        else res.writeHead(400).end();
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
