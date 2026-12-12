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

const otherPayee = await (await new TestLedger().newWallet()).getChangeAddress();
const POLICY = "aa".repeat(28);
const TOKEN = "746f6b";

const tokenOutput = (txHash: string, nonce: bigint, quantity: string): UTxO => {
  const base = receiptOutput(txHash, nonce);
  return { ...base, output: { ...base.output, amount: [{ unit: "lovelace", quantity: "2000000" }, { unit: POLICY + TOKEN, quantity }] } };
};

const second = (o: UTxO): UTxO => ({ ...o, input: { ...o.input, outputIndex: o.input.outputIndex + 1 } });

/** One wallet transaction that spent the previous one's wallet output. */
const koiosTx = (hash: string, prev: string | undefined, pay: Json | undefined, script = ref.mandateScriptHash) => ({
  tx_timestamp: 1,
  inputs: prev === undefined ? [] : [{ tx_hash: prev, asset_list: [{ policy_id: ref.walletScriptHash, asset_name: ref.walletTokenName }] }],
  plutus_contracts:
    pay === undefined
      ? []
      : [{ script_hash: script, input: { redeemer: { purpose: "reward", datum: { value: pay } } } }],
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
    const larger = invoice(1n, { amount: 6_000_000n });
    expect(await historyOf([{ tx: koiosTx("f2", undefined, payRedeemer(larger)), outputs: [receiptOutput("f2", 1n)] }])).toEqual([]);
  });

  it("lists one payment when an agent adds a second output with the same receipt", async () => {
    const a = invoice(1n);
    const out = receiptOutput("d1", 1n);
    expect(await historyOf([{ tx: koiosTx("d1", undefined, payRedeemer(a)), outputs: [out, second(out)] }])).toEqual([1n]);
  });

  it("lists a payment split across outputs once the parts reach the amount", async () => {
    const a = invoice(1n);
    const half = receiptOutput("s1", 1n, "2500000");
    expect(await historyOf([{ tx: koiosTx("s1", undefined, payRedeemer(a)), outputs: [half, second(half)] }])).toEqual([1n]);
    expect(await historyOf([{ tx: koiosTx("s2", undefined, payRedeemer(a)), outputs: [receiptOutput("s2", 1n, "2500000")] }])).toEqual([]);
  });

  it("lists an overpaid invoice", async () => {
    expect(await historyOf([{ tx: koiosTx("o1", undefined, payRedeemer(invoice(1n))), outputs: [receiptOutput("o1", 1n, "6000000")] }])).toEqual([1n]);
  });

  it("lists a token invoice and drops a receipt of the wrong asset", async () => {
    const t = invoice(1n, { policy: POLICY, asset: TOKEN, amount: 100n });
    expect(await historyOf([{ tx: koiosTx("t1", undefined, payRedeemer(t)), outputs: [tokenOutput("t1", 1n, "100")] }])).toEqual([1n]);
    expect(await historyOf([{ tx: koiosTx("t2", undefined, payRedeemer(t)), outputs: [receiptOutput("t2", 1n, "100")] }])).toEqual([]);
    expect(await historyOf([{ tx: koiosTx("t3", undefined, payRedeemer(t)), outputs: [tokenOutput("t3", 1n, "99")] }])).toEqual([]);
  });

  it("drops a receipt when the Pay names another account", async () => {
    const elsewhere = invoice(1n, { account: "bb".repeat(30) });
    expect(await historyOf([{ tx: koiosTx("f1", undefined, payRedeemer(elsewhere)), outputs: [receiptOutput("f1", 1n)] }])).toEqual([]);
  });

  it("drops a receipt when the Pay names another supplier", async () => {
    const other = newSupplierKey();
    const foreign = signInvoice(
      { account: nft, supplier: other.publicKey, nonce: 1n, payee, policy: "", asset: "", amount: 5_000_000n, due: 0, reference: "" },
      other.secretKey,
    );
    expect(await historyOf([{ tx: koiosTx("f1", undefined, payRedeemer(foreign)), outputs: [receiptOutput("f1", 1n)] }])).toEqual([]);
  });

  it("drops a receipt paid to a payee the Pay does not name", async () => {
    const elsewhere = invoice(1n, { payee: otherPayee });
    expect(await historyOf([{ tx: koiosTx("f1", undefined, payRedeemer(elsewhere)), outputs: [receiptOutput("f1", 1n)] }])).toEqual([]);
  });

  it("drops a receipt when only another script's redeemer names it", async () => {
    const tx = koiosTx("f1", undefined, payRedeemer(invoice(1n)), "ee".repeat(28));
    expect(await historyOf([{ tx, outputs: [receiptOutput("f1", 1n)] }])).toEqual([]);
  });

  it("drops a receipt carried by a redeemer that is not Pay", async () => {
    const manage = deserializeDatum<Json>(serializeData({ alternative: 1, fields: [[signedInvoiceData(invoice(1n))]] }, "Mesh"));
    expect(await historyOf([{ tx: koiosTx("f1", undefined, manage), outputs: [receiptOutput("f1", 1n)] }])).toEqual([]);
  });
});
