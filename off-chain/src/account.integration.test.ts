import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { AgentSpend } from "./account.js";
import { hasBundledBlueprint } from "./blueprint.js";
import { waitForTx } from "./chain.js";
import { newSupplierKey, signInvoice } from "./invoice.js";
import { topupOnDevnet } from "./node.js";
import type { CheckReason, Invoice, SignedInvoice } from "./types.js";

// End-to-end against a local Yaci devnet: open an account, fund it, pay one valid
// invoice, and show the chain refusing a replay, a forged signature, a swapped payee, an invoice
// over the supplier's cap and any payment while frozen. A refused payment is sent with the
// script-validity flag false, so the ledger records it and takes only its collateral. It runs only with a live
// devnet (INDEXER_URL, from ../.env or the devnet component) and a bundled
// blueprint, and otherwise skips.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

// A skip is a failure when CI says the devnet must run, once one is live.
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";
if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("AgentSpend on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error("Devnet is live but no bundled blueprint, build the on-chain component first.");
    });
  });
}

const ADA = 1_000_000n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));


async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 60): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(1000);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

(canRun ? describe : describe.skip)("AgentSpend on a Yaci devnet", () => {
  it("pays signed invoices within the limits and the chain rejects the rest", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const makeWallet = async () => {
      const words = MeshWallet.brew() as string[];
      const wallet = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words },
      });
      await wallet.init();
      return wallet;
    };
    const [owner, agent, payee] = [await makeWallet(), await makeWallet(), await makeWallet()];
    const agentAddress = await agent.getChangeAddress();
    const payeeAddress = await payee.getChangeAddress();
    const ownerAddress = await owner.getChangeAddress();
    for (const address of [ownerAddress, agentAddress]) {
      await topupOnDevnet(provider, address, "10"); // collateral
      await topupOnDevnet(provider, address, "10000");
    }
    for (const address of [ownerAddress, agentAddress]) {
      await poll(() => provider.fetchAddressUTxOs(address), (u) => u.length >= 2);
    }

    const supplier = newSupplierKey();
    const { deserializeAddress } = await import("@meshsdk/core");
    const { txHashes, ref } = await AgentSpend.open({
      provider,
      ownerWallet: owner,
      network: "devnet",
      agentKeyHash: deserializeAddress(agentAddress).pubKeyHash,
      suppliers: [
        { supplier: supplier.publicKey, maxPerInvoice: 20n * ADA, cosignAbove: 50n * ADA, maxPerPeriod: 60n * ADA },
      ],
      adaPerOutput: 2n * ADA,
      // One period that outlasts the test, so a period boundary cannot fall inside it.
      periodMs: 3_153_600_000_000,
      periodMaxLovelace: 100n * ADA,
      feeCap: 5n * ADA,
      allowedAssets: [],
      initialFunds: [{ unit: "lovelace", quantity: 60n * ADA }],
    });
    expect(txHashes.length).toBeGreaterThanOrEqual(6);
    for (const name of ["wallet", "mandate", "periodLimit", "feeCap", "assetAllow"] as const) {
      expect(ref.refScripts[name]).toBeDefined();
    }
    const account = AgentSpend.load(ref, provider);
    const funded = (await account.state()).balance.find((b) => b.unit === "lovelace")?.quantity ?? 0n;
    expect(funded).toBeGreaterThanOrEqual(60n * ADA);

    const invoice = (nonce: bigint, amount: bigint, over: Partial<Invoice> = {}) =>
      signInvoice(
        {
          account: ref.walletScriptHash + ref.walletTokenName,
          supplier: supplier.publicKey,
          nonce,
          payee: payeeAddress,
          policy: "",
          asset: "",
          amount,
          due: Date.now() + 3_600_000,
          reference: "",
          ...over,
        },
        supplier.secretKey,
      );

    const first = invoice(1n, 5n * ADA);
    expect((await account.check([first])).ok).toBe(true);
    const paid = await account.pay([first], agent);
    await waitForTx(provider, paid, agentAddress);
    const history = await account.history();
    expect(history).toMatchObject([{ txHash: paid, invoice: { nonce: 1n, payee: payeeAddress, amount: 5n * ADA } }]);

    const nonceOf = async () => (await account.state()).suppliers[0]?.lastNonce;
    expect(await nonceOf()).toBe(1n);

    const agentUtxos = () => provider.fetchAddressUTxOs(agentAddress);
    const agentLovelace = async () =>
      (await agentUtxos())
        .flatMap((u) => u.output.amount)
        .reduce((sum, a) => (a.unit === "lovelace" ? sum + BigInt(a.quantity) : sum), 0n);
    // The tx is on chain as a failed-script tx: its collateral is gone, the account UTxO is untouched.
    const refusedOnChain = async (signed: SignedInvoice[], rule: CheckReason) => {
      const before = { agent: await agentLovelace(), account: await account.state() };
      const listing = async () =>
        (await agentUtxos()).map((u) => `${u.input.txHash.slice(0, 6)}#${u.input.outputIndex.toString()}:${u.output.amount[0]?.quantity ?? ""}`).join(" ");
      const seen = await listing();
      const { txHash, refusal } = await account.attempt(signed, agent).catch((e: unknown) => {
        throw new Error(`attempt for ${rule} failed with agent UTxOs [${seen}]: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`);
      });
      expect(refusal.reasons).toContain(rule);
      // The collateral return is indexed with the spent collateral gone, so the next attempt picks a live UTxO.
      await poll(agentUtxos, (u) => u.some((x) => x.input.txHash === txHash));
      throw new Error("DIAG " + txHash.slice(0, 6) + " " + (await listing()));
      expect(await agentLovelace()).toBeLessThan(before.agent);
      expect(before.agent - (await agentLovelace())).toBeLessThan(5n * ADA);
      const after = await account.state();
      expect(after.balance).toEqual(before.account.balance);
      expect(after.suppliers).toEqual(before.account.suppliers);
      return txHash;
    };

    await refusedOnChain([first], "replayed-nonce");

    const tampered = { ...invoice(2n, 5n * ADA), invoice: { ...invoice(2n, 5n * ADA).invoice, payee: agentAddress } };
    await refusedOnChain([tampered], "bad-signature");

    const other = newSupplierKey();
    const forged = { ...invoice(2n, 5n * ADA), signature: signInvoice({ ...invoice(2n, 5n * ADA).invoice }, other.secretKey).signature };
    await refusedOnChain([forged], "bad-signature");

    await refusedOnChain([invoice(2n, 5n * ADA, { account: "00".repeat(28) })], "wrong-account");

    await refusedOnChain([invoice(3n, 25n * ADA)], "over-invoice-cap");
    expect(await nonceOf()).toBe(1n);

    const freezeTx = await account.freeze(owner);
    await waitForTx(provider, freezeTx, ownerAddress);
    expect((await account.state()).frozen).toBe(true);
    await refusedOnChain([invoice(4n, 5n * ADA)], "frozen");

    await waitForTx(provider, await account.unfreeze(owner), ownerAddress);
    const again = await account.pay([invoice(4n, 5n * ADA)], agent);
    await waitForTx(provider, again, agentAddress);
    expect(again).toMatch(/^[0-9a-f]{64}$/);
  }, 600_000);
});
