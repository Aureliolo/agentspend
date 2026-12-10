import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { AgentSpend } from "./account.js";
import { hasBundledBlueprint } from "./blueprint.js";
import { waitForTx } from "./chain.js";
import { newSupplierKey, signInvoice } from "./invoice.js";
import type { Invoice } from "./types.js";

// End-to-end against a local Yaci devnet: open an account, fund it, pay one valid
// invoice, and show the chain rejecting a replay, a tampered payee, an invoice
// over the supplier's cap and any payment while frozen. It runs only with a live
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
      const brewed = MeshWallet.brew();
      const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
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
      await provider.addressTopup(address, "10"); // collateral
      await provider.addressTopup(address, "10000");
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
      suppliers: [{ supplier: supplier.publicKey, maxPerInvoice: 20n * ADA, lastNonce: 0n }],
      cosignAbove: 50n * ADA,
      adaPerOutput: 2n * ADA,
      // One period that outlasts the test, so a period boundary cannot fall inside it.
      periodMs: 3_153_600_000_000,
      periodMaxLovelace: 100n * ADA,
      feeCap: 5n * ADA,
      allowedAssets: [],
      initialFunds: [{ unit: "lovelace", quantity: 60n * ADA }],
    });
    expect(txHashes.length).toBeGreaterThanOrEqual(4);
    const account = AgentSpend.load(ref, provider);
    expect((await account.state()).balance).toContainEqual({ unit: "lovelace", quantity: 61_500_000n });

    const invoice = (nonce: bigint, amount: bigint, over: Partial<Invoice> = {}) =>
      signInvoice(
        {
          account: ref.walletTokenName,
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

    await expect(account.pay([first], agent)).rejects.toThrow();

    const tampered = { ...invoice(2n, 5n * ADA), invoice: { ...invoice(2n, 5n * ADA).invoice, payee: agentAddress } };
    await expect(account.pay([tampered], agent)).rejects.toThrow();

    await expect(account.pay([invoice(3n, 25n * ADA)], agent)).rejects.toThrow();

    const freezeTx = await account.freeze(owner);
    await waitForTx(provider, freezeTx, ownerAddress);
    expect((await account.state()).frozen).toBe(true);
    await expect(account.pay([invoice(4n, 5n * ADA)], agent)).rejects.toThrow();

    await waitForTx(provider, await account.unfreeze(owner), ownerAddress);
    const again = await account.pay([invoice(4n, 5n * ADA)], agent);
    await waitForTx(provider, again, agentAddress);
    expect(again).toMatch(/^[0-9a-f]{64}$/);
  }, 900_000);
});
