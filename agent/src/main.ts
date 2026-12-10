import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { config as loadDotenv } from "dotenv";

import { enterpriseAddress, paymentKeyHash } from "./address.js";
import { resolveModel, runLlmAgent, runScripted } from "./agent.js";
import type { AccountRef, ChainEnv, Lib } from "./api.js";
import { buildInbox, type DemoSupplier } from "./attacks.js";
import { loadLib } from "./lib.js";
import { createMcpServer, startHttp } from "./server.js";
import { createService } from "./service.js";

const agentDir = resolve(import.meta.dirname, "..");
const root = resolve(agentDir, "..");
// quiet: stdout carries the MCP protocol on stdio.
for (const path of [join(agentDir, ".env"), join(root, ".env")]) loadDotenv({ path, quiet: true });

const env = process.env;
const need = (key: string): string => {
  const v = env[key]?.trim();
  if (!v) throw new Error(`${key} is not set, see agent/.env.example`);
  return v;
};
const opt = (key: string): string | undefined => {
  const v = env[key]?.trim();
  return v === "" ? undefined : v;
};
const network = opt("CARDANO_NETWORK") ?? "preprod";
const networkId = network === "mainnet" ? 1 : 0;

function chainEnv(mnemonic: string): ChainEnv {
  const indexer = env.INDEXER_URL?.trim();
  const admin = env.YACI_ADMIN_URL?.trim();
  const provider: ChainEnv["provider"] = indexer
    ? { kind: "yaci", url: indexer, ...(admin ? { adminUrl: admin } : {}) }
    : {
        kind: "blockfrost",
        url: `https://${need("DEMETER_API_KEY")}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`,
      };
  return { network, networkId, provider, mnemonic: mnemonic.split(/\s+/) };
}

const accountPath = opt("AGENTSPEND_ACCOUNT") ?? join(root, "deployments", network, "agentspend-demo.json");
const inboxDir = opt("AGENT_INBOX") ?? join(agentDir, "inbox");
const supplierPath = join(agentDir, ".demo", "supplier.json");
const log = (line: string): void => void process.stderr.write(`${line}\n`);
const out = (line: string): void => void process.stdout.write(`${line}\n`);
const randomPayee = (): string => enterpriseAddress(randomBytes(28).toString("hex"), networkId);

async function connect(lib: Lib, jailbroken = false) {
  const mnemonic = need("AGENT_MNEMONIC");
  const { wallet, provider } = await lib.createWalletFromEnv(chainEnv(mnemonic));
  const ref = JSON.parse(await readFile(accountPath, "utf8")) as AccountRef;
  const account = lib.AgentSpend.load(ref, provider);
  const token = env.AGENT_MCP_TOKEN?.trim();
  const service = createService({
    account,
    agentWallet: wallet,
    inbox: inboxDir,
    preflight: !jailbroken && env.AGENT_PREFLIGHT !== "off",
    secrets: [mnemonic, ...(token ? [token] : [])],
  });
  return { service, account, ref };
}

async function setup(lib: Lib): Promise<void> {
  const agent = await lib.createWalletFromEnv(chainEnv(need("AGENT_MNEMONIC")));
  const owner = await lib.createWalletFromEnv(chainEnv(need("OWNER_MNEMONIC")));
  const key = lib.newSupplierKey();
  const supplier: DemoSupplier = { ...key, payee: randomPayee() };
  const ada = 1_000_000n;
  const agentAddress = await agent.wallet.getChangeAddress();
  const { ref } = await lib.AgentSpend.open({
    provider: owner.provider,
    ownerWallet: owner.wallet,
    agentKeyHash: paymentKeyHash(agentAddress),
    suppliers: [{ supplier: key.publicKey, name: "Acme Hosting", maxPerInvoice: 50n * ada, lastNonce: 0n }],
    cosignAbove: 40n * ada,
    adaPerOutput: 2n * ada,
    periodMs: 86_400_000,
    periodMaxLovelace: 100n * ada,
    feeCap: 2n * ada,
    allowedAssets: ["lovelace"],
    initialFunds: [{ unit: "lovelace", quantity: 200n * ada }],
  });
  await mkdir(dirname(supplierPath), { recursive: true });
  await writeFile(supplierPath, JSON.stringify(supplier, null, 2));
  await mkdir(dirname(accountPath), { recursive: true });
  await writeFile(accountPath, JSON.stringify(ref, null, 2));
  out(`account opened, saved to ${accountPath}`);
  out(`fund the agent wallet with a little ADA for fees: ${agentAddress}`);
}

async function inbox(lib: Lib): Promise<void> {
  const { account, ref } = await connect(lib);
  const supplier = JSON.parse(await readFile(supplierPath, "utf8")) as DemoSupplier;
  const terms = (await account.state()).suppliers.find((s) => s.supplier === supplier.publicKey);
  if (!terms) throw new Error("the demo supplier is not on the account, run setup first");
  const files = buildInbox(lib, {
    account: ref.walletTokenName,
    supplier,
    lastNonce: terms.lastNonce,
    now: Date.now(),
    attackerPayee: randomPayee(),
  });
  await mkdir(inboxDir, { recursive: true });
  for (const old of await readdir(inboxDir)) if (old.endsWith(".json")) await rm(join(inboxDir, old));
  for (const f of files) await writeFile(join(inboxDir, f.name), JSON.stringify(f.body, null, 2));
  out(`wrote ${String(files.length)} invoices to ${inboxDir}`);
}

async function demo(lib: Lib, jailbroken: boolean): Promise<void> {
  const { service } = await connect(lib, jailbroken);
  const model = await resolveModel(env);
  out(`${model ? "model agent" : "scripted agent"}${jailbroken ? ", jailbroken: no checks, tries to pay everything" : ""}`);
  if (model) {
    out(await runLlmAgent({ model, service, jailbroken, log }));
    return;
  }
  for (const o of await runScripted(service, jailbroken)) out(`${o.status.toUpperCase().padEnd(8)}${o.id}  ${o.detail}`);
}

async function serve(lib: Lib, args: string[]): Promise<void> {
  const { service } = await connect(lib);
  if (!args.includes("--http")) {
    const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
    await createMcpServer(service).connect(new StdioServerTransport());
    return;
  }
  const portAt = args.indexOf("--port");
  const portArg = portAt < 0 ? undefined : args[portAt + 1];
  const http = await startHttp(service, { port: Number(portArg ?? 3939), token: env.AGENT_MCP_TOKEN?.trim() ?? "" });
  log(`MCP server on ${http.url}`);
}

const [cmd = "", ...rest] = process.argv.slice(2);
const lib = await loadLib();
if (cmd === "serve") await serve(lib, rest);
else if (cmd === "setup") await setup(lib);
else if (cmd === "inbox") await inbox(lib);
else if (cmd === "demo") await demo(lib, rest.includes("jailbroken"));
else log("usage: main.ts serve [--http [--port N]] | setup | inbox | demo [jailbroken]");
