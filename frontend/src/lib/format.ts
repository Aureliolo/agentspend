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
/** The one wording for an ADA amount that does not parse. */
export const ADA_ERROR = "Enter a number in ADA, such as 2.5";

export function parseAda(text: string): bigint | undefined {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return undefined;
  return BigInt(m[1] ?? "0") * LOVELACE + BigInt((m[2] ?? "").padEnd(6, "0"));
}

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function shortHex(hex: string, keep = 8): string {
  return hex.length <= keep * 2 + 1
    ? hex
    : `${hex.slice(0, keep)}…${hex.slice(-keep)}`;
}

/** ADA is "lovelace" or the empty unit, which is how the library records an ADA payment. */
const isAda = (unit: string): boolean => unit === "" || unit === "lovelace";

export function formatAmount(unit: string, quantity: bigint): string {
  return isAda(unit)
    ? `${formatAda(quantity)} ADA`
    : `${quantity.toString()} ${shortHex(unit, 6)}`;
}

export function invoiceUnit(i: Pick<Invoice, "policy" | "asset">): string {
  return i.policy + i.asset || "lovelace";
}

/** An amount in the asset's own units: ADA with decimals, or a whole number of tokens. */
export function parseAmount(text: string, ada: boolean): bigint | undefined {
  if (ada) return parseAda(text);
  return /^\d+$/.test(text.trim()) ? BigInt(text.trim()) : undefined;
}

/** "policy.nameHex" (or a bare policy id) to the library's policy and name, "" for ADA. */
export function parseAsset(
  text: string,
): { policy: string; asset: string } | undefined {
  const t = text.trim();
  if (t === "") return { policy: "", asset: "" };
  const m = /^([0-9a-f]{56})(?:\.((?:[0-9a-f]{2}){0,32}))?$/.exec(t);
  return m ? { policy: m[1] ?? "", asset: m[2] ?? "" } : undefined;
}

export const assetText = (t: { policy: string; asset: string }): string =>
  t.policy === "" ? "" : `${t.policy}.${t.asset}`;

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
  "invalid-amount": "The amount must be above zero",
  "wrong-asset": "Not the asset this supplier is approved for",
  "over-supplier-period-cap": "Would exceed this supplier's cap for the period",
  "below-min-utxo":
    "Too little ADA travels with this payment to be a valid output",
  "wallet-below-min-utxo": "The account would be left with too little ADA",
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
