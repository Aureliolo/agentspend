import { addressToData } from "@contracts-library/meshjs";
import { type Data, mConStr0, serializeData } from "@meshsdk/core";
import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/curves/utils.js";

import type { Hex, Invoice, SignedInvoice } from "./types.js";

/** The invoice as the validator's `Invoice` record, field for field. */
export function invoiceData(i: Invoice): Data {
  return mConStr0([
    i.account,
    i.supplier,
    i.nonce,
    addressToData(i.payee),
    i.policy,
    i.asset,
    i.amount,
    i.due,
    i.reference,
  ]);
}

export function signedInvoiceData(s: SignedInvoice): Data {
  return mConStr0([invoiceData(s.invoice), s.signature]);
}

/** The datum on the output that pays an invoice. */
export function receiptData(i: Pick<Invoice, "account" | "supplier" | "nonce">): Data {
  return mConStr0([i.account, i.supplier, i.nonce]);
}

/** Plutus-data CBOR of the invoice, the bytes the supplier signs. */
export function encodeInvoice(i: Invoice): Hex {
  return serializeData(invoiceData(i), "Mesh");
}

export function signInvoice(i: Invoice, supplierSecretKey: Hex): SignedInvoice {
  const message = hexToBytes(encodeInvoice(i));
  return { invoice: i, signature: bytesToHex(ed25519.sign(message, hexToBytes(supplierSecretKey))) };
}

export function verifyInvoice(s: SignedInvoice): boolean {
  try {
    return ed25519.verify(
      hexToBytes(s.signature),
      hexToBytes(encodeInvoice(s.invoice)),
      hexToBytes(s.invoice.supplier),
    );
  } catch {
    return false;
  }
}

export function publicKeyOf(secretKey: Hex): Hex {
  return bytesToHex(ed25519.getPublicKey(hexToBytes(secretKey)));
}

export function newSupplierKey(): { secretKey: Hex; publicKey: Hex } {
  const secretKey = bytesToHex(ed25519.utils.randomSecretKey());
  return { secretKey, publicKey: publicKeyOf(secretKey) };
}
