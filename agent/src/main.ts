import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { core, resolvePaymentKeyHash } from "@meshsdk/core";
import { AgentSpend, type AccountRef, newSupplierKey, signInvoice } from "agentspend-off-chain";
import {
  type AgentEnv,
  createWalletFromEnv,
  type Network,
  networkName,
  topupOnDevnet,
} from "agentspend-off-chain/node";
import { config as loadDotenv } from "dotenv";

import { resolveModel, runLlmAgent, runScripted } from "./agent.js";
import { buildInbox, type DemoSupplier } from "./attacks.js";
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
const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
const requested = opt("CARDANO_NETWORK") ?? "preprod";
if (!(requested in NETWORK_IDS)) throw new Error("CARDANO_NETWORK must be preview, preprod or mainnet");
const network = requested as Network;
const networkId = NETWORK_IDS[network];

function chainEnv(mnemonic: string): AgentEnv {
  const indexer = env.INDEXER_URL?.trim();
  const admin = env.YACI_ADMIN_URL?.trim();
  const provider: AgentEnv["provider"] = indexer
    ? { kind: "yaci", url: indexer, ...(admin ? { adminUrl: admin } : {}) }
    : {
        kind: "blockfrost",
        url: `https://${need("DEMETER_API_KEY")}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`,
      };
  return { network, networkId, provider, mnemonic: mnemonic.split(/\s+/) };
}

// A local devnet (INDEXER_URL set) is saved as "devnet", whatever CARDANO_NETWORK says.
const label = networkName(chainEnv(""));
const accountPath = opt("AGENTSPEND_ACCOUNT") ?? join(root, "deployments", label, "agentspend-demo.json");
const inboxDir = opt("AGENT_INBOX") ?? join(agentDir, "inbox");
const supplierPath = join(agentDir, ".demo", label, "supplier.json");
const log = (line: string): void => void process.stderr.write(`${line}\n`);
const out = (line: string): void => void process.stdout.write(`${line}\n`);
const randomPayee = (): string => core.serializeAddress({ pubKeyHash: randomBytes(28).toString("hex") }, networkId);

async function connect(jailbroken = false) {
  const mnemonic = need("AGENT_MNEMONIC");
  const { wallet, provider } = await createWalletFromEnv(chainEnv(mnemonic));
  const ref = JSON.parse(await readFile(accountPath, "utf8")) as AccountRef;
  if (ref.network !== label) throw new Error(`${accountPath} is an account on ${ref.network}, but this run is on ${label}`);
  const account = AgentSpend.load(ref, provider);
  const token = env.AGENT_MCP_TOKEN?.trim();
  const service = createService({
    account,
    agentWallet: wallet,
    inbox: inboxDir,
    preflight: !jailbroken,
    secrets: [mnemonic, ...(token ? [token] : [])],
  });
  return { service, account, ref };
}

async function setup(): Promise<void> {
  if (existsSync(accountPath)) throw new Error(`${accountPath} exists. Delete it to open a new account.`);
  const agent = await createWalletFromEnv(chainEnv(need("AGENT_MNEMONIC")));
  const owner = await createWalletFromEnv(chainEnv(need("OWNER_MNEMONIC")));
  const agentAddress = await agent.wallet.getChangeAddress();
  // On a devnet the faucet pays for both wallets. Elsewhere the wallets must already hold ADA.
  const funded = await topupOnDevnet(owner.provider, await owner.wallet.getChangeAddress(), "1000");
  if (funded) await topupOnDevnet(agent.provider, agentAddress, "20");
  const key = newSupplierKey();
  const supplier: DemoSupplier = { ...key, payee: randomPayee() };
  const ada = 1_000_000n;
  const { ref } = await AgentSpend.open({
    provider: owner.provider,
    ownerWallet: owner.wallet,
    network: label,
    agentKeyHash: resolvePaymentKeyHash(agentAddress),
    suppliers: [
      { supplier: key.publicKey, name: "Acme Hosting", maxPerInvoice: 50n * ada, cosignAbove: 40n * ada, maxPerPeriod: 100n * ada },
    ],
    adaPerOutput: 2n * ada,
    periodMs: 86_400_000,
    periodMaxLovelace: 100n * ada,
    feeCap: 5n * ada,
    // ADA always may leave. This lists only the other assets, and the demo allows none.
    allowedAssets: [],
    initialFunds: [{ unit: "lovelace", quantity: 200n * ada }],
  });
  await mkdir(dirname(supplierPath), { recursive: true });
  await writeFile(supplierPath, JSON.stringify(supplier, null, 2));
  await mkdir(dirname(accountPath), { recursive: true });
  await writeFile(accountPath, JSON.stringify(ref, null, 2));
  out(`account opened on ${label}, saved to ${accountPath}`);
  if (funded) out("the agent wallet was funded from the devnet faucet");
  else
    out(
      `fund the agent wallet with about 10 ADA in one plain UTxO: ${agentAddress}\n` +
        "The agent pays the transaction fee and puts up the collateral itself. The account only pays the invoices.",
    );
}

async function inbox(): Promise<void> {
  const { account, ref } = await connect();
  const supplier = JSON.parse(await readFile(supplierPath, "utf8")) as DemoSupplier;
  const terms = (await account.state()).suppliers.find((s) => s.supplier === supplier.publicKey);
  if (!terms) throw new Error("the demo supplier is not on the account, run setup first");
  const files = buildInbox({ signInvoice, newSupplierKey }, {
    account: ref.walletScriptHash + ref.walletTokenName,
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

async function demo(jailbroken: boolean): Promise<void> {
  const { service } = await connect(jailbroken);
  const model = await resolveModel(env);
  out(`${model ? "model agent" : "scripted agent"}${jailbroken ? ", jailbroken: no checks, tries to pay everything" : ""}`);
  if (jailbroken) out("each refusal says whether the library or the chain made it");
  if (model) {
    out(await runLlmAgent({ model, service, jailbroken, log }));
    return;
  }
  for (const o of await runScripted(service, jailbroken)) out(`${o.status.toUpperCase().padEnd(8)}${o.id}  ${o.detail}`);
}

async function serve(args: string[]): Promise<void> {
  const { service } = await connect();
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
if (cmd === "serve") await serve(rest);
else if (cmd === "setup") await setup();
else if (cmd === "inbox") await inbox();
else if (cmd === "demo") await demo(rest.includes("jailbroken"));
else log("usage: main.ts serve [--http [--port N]] | setup | inbox | demo [jailbroken]");
