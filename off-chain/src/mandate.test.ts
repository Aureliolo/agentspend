import { readFileSync } from "node:fs";

import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { receiptData, signInvoice } from "./invoice.js";
import { manageRedeemer, mandateStateData, payRedeemer } from "./mandate.js";

const file = JSON.parse(readFileSync("../spec/invoice-vectors.json", "utf-8")) as {
  secretKey: string;
  structures: {
    invoice: Record<string, string | number>;
    signature: string;
    mandate: string;
    receipt: string;
    pay: string;
    manage: string;
  };
};
const v = file.structures;
const invoice = {
  account: String(v.invoice.account),
  supplier: String(v.invoice.supplier),
  nonce: BigInt(String(v.invoice.nonce)),
  payee: String(v.invoice.payee),
  policy: String(v.invoice.policy),
  asset: String(v.invoice.asset),
  amount: BigInt(String(v.invoice.amount)),
  due: Number(v.invoice.due),
  reference: String(v.invoice.reference),
};

describe("datum and redeemer encoding", () => {
  it("encodes the mandate state as the validator reads it", () => {
    const state = {
      suppliers: [
        {
          supplier: invoice.supplier,
          policy: "",
          asset: "",
          maxPerInvoice: 20_000_000n,
          cosignAbove: 10_000_000n,
          maxPerPeriod: 40_000_000n,
          period: 5n,
          spentInPeriod: 7n,
          lastNonce: 3n,
        },
        {
          supplier: "bb".repeat(32),
          policy: "ab".repeat(28),
          asset: "544f4b",
          maxPerInvoice: 5n,
          cosignAbove: 4n,
          maxPerPeriod: 9n,
          period: 0n,
          spentInPeriod: 0n,
          lastNonce: 0n,
        },
      ],
      adaPerOutput: 2_000_000n,
      periodMs: 86_400_000,
    };
    expect(serializeData(mandateStateData(state), "Mesh")).toBe(v.mandate);
  });

  it("encodes the receipt, the Pay redeemer and the Manage redeemer", () => {
    expect(serializeData(receiptData(invoice), "Mesh")).toBe(v.receipt);
    const signed = signInvoice(invoice, file.secretKey);
    expect(signed.signature).toBe(v.signature);
    expect(serializeData(payRedeemer([signed]), "Mesh")).toBe(v.pay);
    expect(serializeData(manageRedeemer(), "Mesh")).toBe(v.manage);
  });
});
