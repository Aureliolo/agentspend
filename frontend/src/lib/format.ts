import type {
  CheckReason,
  Invoice,
  SignedInvoice,
  SupplierTerms,
} from "agentspend-off-chain";

const LOVELACE = 1_000_000n;

export function formatAda(lovelace: bigint): string {
  const frac = (lovelace % LOVELACE)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");
  const whole = (lovelace / LOVELACE).toLocaleString("en-US");
  return frac === "" ? whole : `${whole}.${frac}`;
}

/** Whole or decimal ADA (up to six places) to lovelace, or undefined. */
export function parseAda(text: string): bigint | undefined {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return undefined;
  return BigInt(m[1] ?? "0") * LOVELACE + BigInt((m[2] ?? "").padEnd(6, "0"));
}

export function shortHex(hex: string, keep = 8): string {
  return hex.length <= keep * 2 + 1
    ? hex
    : `${hex.slice(0, keep)}…${hex.slice(-keep)}`;
}

export function formatAmount(unit: string, quantity: bigint): string {
  return unit === "lovelace"
    ? `${formatAda(quantity)} ADA`
    : `${quantity.toString()} ${shortHex(unit, 6)}`;
}

export function invoiceUnit(i: Pick<Invoice, "policy" | "asset">): string {
  return i.policy + i.asset || "lovelace";
}

export function explorerTx(hash: string): string {
  return `https://preprod.cardanoscan.io/transaction/${hash}`;
}

export function signedInvoiceJson(s: SignedInvoice): string {
  return JSON.stringify(
    s,
    (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
    2,
  );
}

export const REASON_TEXT: Record<CheckReason, string> = {
  "unknown-supplier": "Supplier is not on the approved list",
  "bad-signature": "Signature does not match the invoice",
  "wrong-account": "Invoice is for another account",
  "replayed-nonce": "Invoice number was already used",
  expired: "Invoice is past its due time",
  "over-invoice-cap": "Above the supplier cap per invoice",
  "needs-owner-cosign": "Above the co-sign threshold, the owner must sign",
  "over-period-cap": "Would exceed the spending cap for this period",
  "asset-not-allowed": "Asset is not on the allowed list",
  frozen: "Account is frozen",
  "insufficient-funds": "Not enough funds in the account",
};

export function supplierLabel(
  suppliers: SupplierTerms[] | undefined,
  key: string,
): string {
  const name = suppliers?.find((s) => s.supplier === key)?.name;
  return name !== undefined && name !== "" ? name : shortHex(key, 6);
}
