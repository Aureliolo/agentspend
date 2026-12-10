import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { encodeInvoice, newSupplierKey, publicKeyOf, signInvoice, verifyInvoice } from "./invoice.js";
import type { Invoice } from "./types.js";

interface Vector {
  name: string;
  invoice: Record<string, string | number | undefined>;
  cbor: string;
  signature: string;
  verifyOnly?: boolean;
}
const file = JSON.parse(readFileSync("../spec/invoice-vectors.json", "utf-8")) as {
  secretKey: string;
  vectors: Vector[];
};

const toInvoice = (v: Vector["invoice"]): Invoice => ({
  account: String(v.account),
  supplier: String(v.supplier),
  nonce: BigInt(v.nonce ?? 0),
  payee: String(v.payee),
  policy: String(v.policy),
  asset: String(v.asset),
  amount: BigInt(v.amount ?? 0),
  due: Number(v.due),
  reference: String(v.reference),
});

const firstVector = file.vectors[0];
if (firstVector === undefined) throw new Error("no vectors");

describe("invoice encoding", () => {
  for (const v of file.vectors) {
    it(`encodes and signs the ${v.name} vector exactly`, () => {
      const invoice = toInvoice(v.invoice);
      expect(encodeInvoice(invoice)).toBe(v.cbor);
      if (v.verifyOnly === true) {
        expect(verifyInvoice({ invoice, signature: v.signature })).toBe(true);
        return;
      }
      expect(publicKeyOf(file.secretKey)).toBe(invoice.supplier);
      const signed = signInvoice(invoice, file.secretKey);
      expect(signed.signature).toBe(v.signature);
      expect(verifyInvoice(signed)).toBe(true);
    });
  }

  it("rejects a signature once any signed field changes", () => {
    const signed = signInvoice(toInvoice(firstVector.invoice), file.secretKey);
    expect(verifyInvoice({ ...signed, invoice: { ...signed.invoice, amount: 1n } })).toBe(false);
    expect(verifyInvoice({ ...signed, invoice: { ...signed.invoice, payee: String(firstVector.invoice.payee) + "x" } })).toBe(false);
  });

  it("rejects a signature by another key and malformed input", () => {
    const signed = signInvoice(toInvoice(firstVector.invoice), newSupplierKey().secretKey);
    expect(verifyInvoice(signed)).toBe(false);
    expect(verifyInvoice({ ...signed, signature: "00" })).toBe(false);
  });

  it("generates distinct supplier keys whose public half matches", () => {
    const a = newSupplierKey();
    expect(a.secretKey).not.toBe(newSupplierKey().secretKey);
    expect(publicKeyOf(a.secretKey)).toBe(a.publicKey);
  });
});
