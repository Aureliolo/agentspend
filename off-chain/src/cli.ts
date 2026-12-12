import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { deserializeAddress } from "@meshsdk/core";

import { AgentSpend } from "./account.js";
import { hasBundledBlueprint } from "./blueprint.js";
import { waitForTx } from "./chain.js";
import { attemptConfirmed, attemptSubmitted, attemptUnseen, showHistory, showState, stringify } from "./format.js";
import { newSupplierKey, publicKeyOf, signInvoice } from "./invoice.js";
import {
  createProvider,
  createWalletFromEnv,
  loadEnv,
  loadRef,
  networkName,
  refPath,
  saveRef,
  sendLovelace,
  topupOnDevnet,
} from "./node.js";
import type { SignedInvoice } from "./types.js";

// Command line for an AgentSpend account. The owner is the wallet of MNEMONIC, the
// agent the wallet of AGENT_MNEMONIC. Accounts are saved under ../deployments.
//
//   npx tsx src/cli.ts status           (the blueprint and the environment, nothing on the chain)
//   npx tsx src/cli.ts --help
//   npx tsx src/cli.ts deploy <name>     (only needed if a reference script is gone: `open` already deploys them)
//   npx tsx src/cli.ts fund <name> <quantity> [unit]
//   npx tsx src/cli.ts fund-agent <lovelace>   (the owner sends the agent wallet collateral)
//   npx tsx src/cli.ts supplier-key
//   npx tsx src/cli.ts open <name> <supplierKey>:<maxPerInvoice>:<cosignAbove>:<maxPerPeriod>[:<unit>]... [options]
//   npx tsx src/cli.ts invoice <accountId> <payee> <amount> <nonce> [--unit u] [--due ms] [--reference text]
//     the supplier secret key is read from --key-file, else from SUPPLIER_SECRET_KEY.
//     It needs no owner key and no chain connection.
//   npx tsx src/cli.ts pay <name> <invoice.json>...
//   npx tsx src/cli.ts state|history|freeze|unfreeze <name>

function readInvoice(path: string): SignedInvoice {
  const raw = JSON.parse(readFileSync(path, "utf-8")) as {
    invoice: Record<string, string | number | undefined>;
    signature: string;
  };
  const i = raw.invoice;
  return {
    signature: raw.signature,
    invoice: {
      account: String(i.account),
      supplier: String(i.supplier),
      nonce: BigInt(i.nonce ?? 0),
      payee: String(i.payee),
      policy: String(i.policy),
      asset: String(i.asset),
      amount: BigInt(i.amount ?? 0),
      due: Number(i.due),
      reference: String(i.reference),
    },
  };
}

function readOnly(name: string) {
  const env = loadEnv(undefined, false);
  if (!env.ok)
    throw new Error(
      `Missing configuration: ${env.missing.join(", ")}. See .env.example.`,
    );
  return {
    env: env.env,
    provider: createProvider(env.env.provider),
    path: refPath(networkName(env.env), name),
  };
}

async function connect(name: string) {
  const env = loadEnv();
  if (!env.ok)
    throw new Error(
      `Missing configuration: ${env.missing.join(", ")}. See .env.example.`,
    );
  const { wallet: owner, provider } = await createWalletFromEnv(env.env);
  if (await topupOnDevnet(provider, await owner.getChangeAddress(), "10000")) {
    console.log("Funded the owner from the devnet faucet.");
  }
  return {
    env: env.env,
    owner,
    provider,
    name,
    path: refPath(networkName(env.env), name),
  };
}

async function agentWallet(
  provider: ReturnType<typeof createProvider>,
  networkId: 0 | 1,
) {
  const { MeshWallet } = await import("@meshsdk/core");
  const words = (process.env.AGENT_MNEMONIC ?? "").trim().split(/\s+/);
  if (words.length < 12)
    throw new Error("AGENT_MNEMONIC is not set (see .env.example)");
  const wallet = new MeshWallet({
    networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return wallet;
}

const USAGE = [
  "usage: cli.ts <command> ...",
  "",
  "  status                     whether the blueprint and environment are ready. No key needed.",
  "  supplier-key               make a supplier key pair. No key needed.",
  "  state <name> [--json]      the account's balance, limits and suppliers. No key needed.",
  "  history <name> [--json]    the payments made. No key needed.",
  "  open <name> <supplierKey>:<maxPerInvoice>:<cosignAbove>:<maxPerPeriod>[:<unit>]... [--fund <lovelace>] [--per-output <lovelace>] [--period-ms <ms>] [--period-max <lovelace>] [--fee-cap <lovelace>] [--allow <unit>]...",
  "                             create an account. Needs the owner key (MNEMONIC) and the agent key (AGENT_MNEMONIC).",
  "  deploy <name>              redeploy reference scripts that are gone. Needs the owner key.",
  "  fund <name> <quantity> [unit]",
  "                             add funds to the account. Needs the owner key.",
  "  fund-agent <lovelace>      send ADA from the owner wallet to the agent wallet, which pays fees and collateral. Needs the owner key and the agent key.",
  "  invoice <accountId> <payee> <amount> <nonce> [--key-file <file>] [--unit <unit>] [--due <ms>] [--reference <text>]",
  "                             sign an invoice for the account id (the wallet policy id followed by the asset name, which the account owner shares and sees in state or the dashboard). Needs only the supplier secret key (--key-file or SUPPLIER_SECRET_KEY): no owner key and no chain connection.",
  "  pay <name> <invoiceFile>...",
  "                             pay signed invoices. Needs the agent key, and the owner key for amounts above the co-sign limit.",
  "  attempt <name> <invoiceFile>...",
  "                             try to pay signed invoices that should be refused, to show the validators reject them. Needs the agent key.",
  "  freeze <name>              stop all payments. Needs the owner key.",
  "  unfreeze <name>            allow payments again. Needs the owner key.",
  "  --help                     this text",
].join("\n");

/** A whole, non-negative number, checked before anything connects so a typo is not a raw BigInt exception. */
function whole(label: string, text: string): bigint {
  if (!/^\d+$/.test(text)) throw new Error(`${label} must be a whole number, got "${text}"`);
  return BigInt(text);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "per-output": { type: "string", default: "2000000" },
      "period-ms": { type: "string", default: "86400000" },
      "period-max": { type: "string", default: "100000000" },
      "fee-cap": { type: "string", default: "5000000" },
      allow: { type: "string", multiple: true, default: [] },
      fund: { type: "string" },
      unit: { type: "string", default: "" },
      due: { type: "string" },
      reference: { type: "string", default: "" },
      "key-file": { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, name, ...rest] = positionals;

  if (values.help || command === undefined) {
    console.log(USAGE);
    return;
  }
  if (command === "status") {
    console.log(
      hasBundledBlueprint()
        ? "Blueprint bundled."
        : "No blueprint bundled: run the on-chain build first.",
    );
    const env = loadEnv();
    console.log(
      env.ok
        ? "Environment ready."
        : `Environment incomplete, missing: ${env.missing.join(", ")}.`,
    );
    return;
  }
  if (command === "supplier-key") {
    console.log(stringify(newSupplierKey()));
    return;
  }
  // Every command that needs a chain or an account, with the words it needs after its name.
  // They are checked before anything connects.
  const wordsNeeded: Record<string, number> = {
    open: 1,
    fund: 1,
    pay: 1,
    attempt: 1,
    invoice: 3,
    state: 0,
    history: 0,
    freeze: 0,
    unfreeze: 0,
    deploy: 0,
    "fund-agent": 0,
  };
  if (!Object.hasOwn(wordsNeeded, command)) throw new Error(`Unknown command "${command}"\n${USAGE}`);
  if (name === undefined || rest.length < (wordsNeeded[command] ?? 0))
    throw new Error(USAGE);
  if (values.json && command !== "state" && command !== "history")
    throw new Error(`--json only works with state and history\n${USAGE}`);

  // Arguments are checked before anything connects, so a typo never reads as a missing key.
  const suppliers =
    command !== "open"
      ? []
      : rest.map((s) => {
          const [supplier, max, cosign, period, unit = ""] = s.split(":");
          if (!supplier || !max || !cosign || !period) {
            throw new Error(
              "suppliers are <verificationKey>:<maxPerInvoice>:<cosignAbove>:<maxPerPeriod>[:<unit>]",
            );
          }
          return {
            supplier,
            maxPerInvoice: whole("maxPerInvoice", max),
            cosignAbove: whole("cosignAbove", cosign),
            maxPerPeriod: whole("maxPerPeriod", period),
            policy: unit.slice(0, 56),
            asset: unit.slice(56),
          };
        });
  const amounts = {
    perOutput: whole("--per-output", values["per-output"]),
    periodMax: whole("--period-max", values["period-max"]),
    feeCap: whole("--fee-cap", values["fee-cap"]),
    fund: values.fund === undefined ? undefined : whole("--fund", values.fund),
    quantity: command === "fund" ? whole("quantity", rest[0] ?? "") : 0n,
    agentFunds: command === "fund-agent" ? whole("lovelace", name) : 0n,
    invoiceAmount: command === "invoice" ? whole("amount", rest[1] ?? "") : 0n,
    nonce: command === "invoice" ? whole("nonce", rest[2] ?? "") : 0n,
  };
  const secretKey =
    command !== "invoice"
      ? ""
      : (
          (values["key-file"] === undefined
            ? process.env.SUPPLIER_SECRET_KEY
            : readFileSync(values["key-file"], "utf-8")) ?? ""
        ).trim();
  if (command === "invoice" && !secretKey) {
    throw new Error(
      `${USAGE}\n\ninvoice needs the supplier secret key in --key-file or SUPPLIER_SECRET_KEY`,
    );
  }

  if (command === "invoice") {
    const [payee = ""] = rest;
    if (!/^([0-9a-f]{2}){28,60}$/.test(name))
      throw new Error("accountId must be the wallet policy id followed by the asset name, in lowercase hex");
    const unit = values.unit;
    console.log(
      stringify(
        signInvoice(
          {
            account: name,
            supplier: publicKeyOf(secretKey),
            nonce: amounts.nonce,
            payee,
            policy: unit.slice(0, 56),
            asset: unit.slice(56),
            amount: amounts.invoiceAmount,
            due: Number(values.due ?? Date.now() + 86_400_000),
            reference: values.reference,
          },
          secretKey,
        ),
      ),
    );
    return;
  }

  if (command === "state" || command === "history") {
    const r = readOnly(name);
    const ref = loadRef(r.path);
    if (r.env.provider.kind === "koios")
      console.error(`Reading the account from ${r.env.network} through Koios. This takes about half a minute.`);
    const account = AgentSpend.load(ref, r.provider);
    if (command === "state") {
      const state = await account.state();
      console.log(showState(state, values.json));
    } else {
      const payments = await account.history();
      console.log(showHistory(payments, values.json));
    }
    return;
  }

  const c = await connect(name);
  if (command === "open") {
    const agent = await agentWallet(c.provider, c.env.networkId);
    const { pubKeyHash } = deserializeAddress(await agent.getChangeAddress());
    const { txHashes, ref } = await AgentSpend.open({
      provider: c.provider,
      ownerWallet: c.owner,
      network: networkName(c.env),
      agentKeyHash: pubKeyHash,
      suppliers,
      adaPerOutput: amounts.perOutput,
      periodMs: Number(values["period-ms"]),
      periodMaxLovelace: amounts.periodMax,
      feeCap: amounts.feeCap,
      allowedAssets: values.allow,
      initialFunds: amounts.fund !== undefined
        ? [{ unit: "lovelace", quantity: amounts.fund }]
        : undefined,
    });
    saveRef(c.path, ref);
    console.log(
      `Opened ${name} (${c.path}). Transactions: ${txHashes.join(" ")}`,
    );
    return;
  }

  if (command === "fund-agent") {
    const agent = await agentWallet(c.provider, c.env.networkId);
    console.log(await sendLovelace(c.provider, c.owner, await agent.getChangeAddress(), amounts.agentFunds));
    return;
  }

  const account = AgentSpend.load(loadRef(c.path), c.provider);
  switch (command) {
    case "fund": {
      const unit = rest[1] ?? "lovelace";
      console.log(await account.fund([{ unit, quantity: amounts.quantity }], c.owner));
      break;
    }
    case "deploy": {
      const result = await AgentSpend.deploy(account.ref, c.provider, c.owner);
      saveRef(c.path, result.ref);
      console.log(
        result.txHashes.length === 0
          ? "Scripts are already deployed."
          : result.txHashes.join(" "),
      );
      break;
    }
    case "pay": {
      const invoices = rest.map(readInvoice);
      const result = await account.check(invoices);
      for (const p of result.perInvoice) {
        if (!p.ok)
          console.log(
            `invoice ${p.invoice.nonce.toString()}: ${p.reasons.join(", ")}`,
          );
      }
      if (
        !result.ok &&
        !result.perInvoice.every((p) =>
          p.reasons.every((r) => r === "needs-owner-cosign"),
        )
      ) {
        throw new Error("The account would reject these invoices.");
      }
      const agent = await agentWallet(c.provider, c.env.networkId);
      console.log(await account.pay(invoices, agent, c.owner));
      break;
    }
    case "attempt": {
      const agent = await agentWallet(c.provider, c.env.networkId);
      const { txHash, refusal } = await account.attempt(rest.map(readInvoice), agent);
      console.log(attemptSubmitted(txHash));
      console.log(refusal.message);
      const seen = await waitForTx(c.provider, txHash, await agent.getChangeAddress()).then(
        () => true,
        () => false,
      );
      console.log(seen ? attemptConfirmed(txHash) : attemptUnseen(txHash));
      break;
    }
    case "freeze":
      console.log(await account.freeze(c.owner));
      break;
    case "unfreeze":
      console.log(await account.unfreeze(c.owner));
      break;
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
