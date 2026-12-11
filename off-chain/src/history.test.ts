import { resolve } from "node:path";

import { deserializeDatum, serializeData, type UTxO } from "@meshsdk/core";
import { describe, expect, it, vi } from "vitest";

import { AgentSpend } from "./account.js";
import { receiptData, signedInvoiceData, signInvoice, newSupplierKey } from "./invoice.js";
import type { Json } from "./mandate.js";
import { loadRef, refPath, StrictKoiosProvider } from "./node.js";
import { TestLedger } from "./test-ledger.js";
import type { Invoice } from "./types.js";

const ref = loadRef(resolve(import.meta.dirname, "..", refPath("preprod", "agentspend-live")));
const nft = ref.walletScriptHash + ref.walletTokenName;
const supplier = newSupplierKey();
const payee = await (await new TestLedger().newWallet()).getChangeAddress();

const invoice = (nonce: bigint, over: Partial<Invoice> = {}) =>
  signInvoice(
    { account: nft, supplier: supplier.publicKey, nonce, payee, policy: "", asset: "", amount: 5_000_000n, due: 0, reference: "", ...over },
    supplier.secretKey,
  );

const receiptOutput = (txHash: string, nonce: bigint, amount = "5000000"): UTxO => ({
  input: { txHash, outputIndex: 1 },
  output: {
    address: payee,
    amount: [{ unit: "lovelace", quantity: amount }],
    plutusData: serializeData(receiptData({ account: nft, supplier: supplier.publicKey, nonce }), "Mesh"),
  },
});

const payRedeemer = (...invoices: ReturnType<typeof invoice>[]) =>
  deserializeDatum<Json>(serializeData({ alternative: 0, fields: [invoices.map(signedInvoiceData)] }, "Mesh"));

/** One wallet transaction that spent the previous one's wallet output. */
const koiosTx = (hash: string, prev: string | undefined, pay: Json | undefined) => ({
  tx_timestamp: 1,
  inputs: prev === undefined ? [] : [{ tx_hash: prev, asset_list: [{ policy_id: ref.walletScriptHash, asset_name: ref.walletTokenName }] }],
  plutus_contracts:
    pay === undefined
      ? []
      : [{ script_hash: ref.mandateScriptHash, input: { redeemer: { purpose: "reward", datum: { value: pay } } } }],
  hash,
});

async function historyOf(txs: { tx: ReturnType<typeof koiosTx>; outputs: UTxO[] }[]) {
  const p = new StrictKoiosProvider("preprod");
  vi.spyOn(p, "post").mockImplementation((_path, body) =>
    Promise.resolve(txs.filter((t) => t.tx.hash === (body as { _tx_hashes: string[] })._tx_hashes[0]).map((t) => t.tx)),
  );
  vi.spyOn(p, "fetchUTxOs").mockImplementation((hash) => Promise.resolve(txs.find((t) => t.tx.hash === hash)?.outputs ?? []));
  const account = AgentSpend.load(ref, p);
  const head = txs[0]?.tx.hash ?? "";
  vi.spyOn(account as unknown as { readWallet(): Promise<unknown> }, "readWallet").mockResolvedValue({ utxo: { input: { txHash: head } } });
  return (await account.history()).map((h) => h.invoice.nonce);
}

describe("history reads the Pay redeemer", () => {
  it("lists every payment whose redeemer names the receipt", async () => {
    const a = invoice(1n);
    const b = invoice(2n);
    const c = invoice(3n);
    const nonces = await historyOf([
      { tx: koiosTx("c3", "b2", payRedeemer(c)), outputs: [receiptOutput("c3", 3n)] },
      { tx: koiosTx("b2", "a1", payRedeemer(b)), outputs: [receiptOutput("b2", 2n)] },
      { tx: koiosTx("a1", undefined, payRedeemer(a)), outputs: [receiptOutput("a1", 1n)] },
    ]);
    expect(nonces).toEqual([1n, 2n, 3n]);
  });

  it("drops a receipt in a transaction that has no Pay redeemer", async () => {
    expect(await historyOf([{ tx: koiosTx("f1", undefined, undefined), outputs: [receiptOutput("f1", 1n)] }])).toEqual([]);
  });

  it("drops a receipt when the Pay redeemer names another invoice", async () => {
    const other = invoice(2n);
    expect(await historyOf([{ tx: koiosTx("f1", undefined, payRedeemer(other)), outputs: [receiptOutput("f1", 1n)] }])).toEqual([]);
    const smaller = invoice(1n, { amount: 1_000_000n });
    expect(await historyOf([{ tx: koiosTx("f2", undefined, payRedeemer(smaller)), outputs: [receiptOutput("f2", 1n)] }])).toEqual([]);
  });
});
