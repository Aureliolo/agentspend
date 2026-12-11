import { z } from "zod";

import type { SignedInvoice } from "agentspend-off-chain";

const hex = z.string().regex(/^([0-9a-fA-F]{2})*$/, "must be hex");

const wireInvoiceSchema = z.object({
  account: hex.describe("The account this invoice is for: the wallet's full NFT unit, the policy id followed by the asset name (hex)"),
  supplier: hex.describe("Supplier Ed25519 public key (hex)"),
  nonce: z.string().regex(/^\d+$/).describe("Supplier invoice number as a decimal string"),
  payee: z.string().min(1).describe("Bech32 address that receives the payment"),
  policy: hex.describe("Asset policy id (hex), empty for ADA"),
  asset: hex.describe("Asset name (hex), empty for ADA"),
  amount: z.string().regex(/^[1-9]\d*$/).describe("Amount in the asset's smallest unit, decimal string"),
  due: z.number().int().nonnegative().describe("Last time it may be paid, POSIX milliseconds"),
  reference: hex.describe("Hash of the human-readable invoice"),
});
export const wireSignedSchema = z.object({
  invoice: wireInvoiceSchema,
  signature: hex.describe("Supplier Ed25519 signature of the invoice (hex)"),
});

export type WireSigned = z.infer<typeof wireSignedSchema>;

/** An inbox id as read_inbox returns it, or the full signed invoice. */
export const invoiceArgSchema = z.union([z.string().min(1), wireSignedSchema]);
export type InvoiceArg = z.infer<typeof invoiceArgSchema>;

export function fromWire(w: WireSigned): SignedInvoice {
  const i = w.invoice;
  return {
    invoice: { ...i, nonce: BigInt(i.nonce), amount: BigInt(i.amount) },
    signature: w.signature,
  };
}

export function toWire(s: SignedInvoice): WireSigned {
  const i = s.invoice;
  return {
    invoice: { ...i, nonce: i.nonce.toString(), amount: i.amount.toString() },
    signature: s.signature,
  };
}

export function jsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
}
