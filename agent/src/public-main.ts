import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { config as loadDotenv } from "dotenv";

import { ConfigError, SIM_BASE } from "./config.js";
import { startPublic } from "./public.js";
import { startSimHost } from "./sim-host.js";

const agentDir = resolve(import.meta.dirname, "..");
const root = dirname(agentDir);
// quiet: nothing here may reach stdout.
for (const path of [join(agentDir, ".env"), join(root, ".env")]) loadDotenv({ path, quiet: true });

const env = process.env;
const opt = (key: string): string | undefined => {
  const v = env[key]?.trim();
  return v === "" ? undefined : v;
};
const log = (line: string): void => void process.stderr.write(`${line}\n`);

// Hosted mode: one simulated account per MCP session, never a real key or chain.
// The server listens at once. The chain boots in a worker, and until it is ready /healthz says "starting".
async function servePublic(preflight: boolean): Promise<void> {
  const allowedHost = opt("AGENT_PUBLIC_HOST");
  if (!allowedHost) throw new ConfigError("--public needs AGENT_PUBLIC_HOST, the Host header the proxy sends", { env: true, sim: false });
  const token = opt("AGENT_MCP_TOKEN");
  if (!token) throw new ConfigError("The HTTP transport needs AGENT_MCP_TOKEN", { env: true, sim: false });
  const staticDir = opt("AGENT_STATIC_DIR") ?? join(root, "frontend", "dist");
  let stop: (code: number) => void = () => undefined;
  const sim = startSimHost((e) => {
    log(`The simulated chain worker stopped: ${e.message}`);
    stop(1);
  });
  const http = await startPublic({
    port: Number(opt("PORT") ?? 3939),
    allowedHost,
    token,
    staticDir: existsSync(join(staticDir, "index.html")) ? staticDir : undefined,
    trustProxy: Math.max(0, Number.parseInt(opt("TRUST_PROXY") ?? "0", 10) || 0),
    clientHeader: opt("CLIENT_IP_HEADER"),
    ready: () => sim.isReady(),
    open: () => sim.open({ preflight }),
  });
  log(`Public mode: one account per session, host ${allowedHost}, MCP on ${http.url}`);
  stop = (code: number): void => void http.close().finally(() => void sim.stop().finally(() => process.exit(code)));
  process.once("SIGINT", () => { stop(130); });
  process.once("SIGTERM", () => { stop(143); });
  try {
    await sim.ready;
  } catch (e) {
    log(`The simulated chain failed to start: ${e instanceof Error ? e.message : String(e)}`);
    stop(1);
    return;
  }
  log(SIM_BASE + "Chain ready.");
}

try {
  await servePublic(process.argv.includes("--preflight"));
} catch (e) {
  if (!(e instanceof ConfigError)) throw e;
  log(`${e.message}. Set it in agent/.env (copy agent/.env.example) or in the environment.`);
  process.exitCode = 1;
}
