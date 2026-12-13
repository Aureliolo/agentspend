import type {
  CheckReason,
  Invoice,
  SignedInvoice,
  SupplierTerms,
} from "agentspend-off-chain";

const LOVELACE = 1_000_000n;

/** ADA with no trailing zeros. `places` rounds a figure that only needs to be read, not parsed back. */
export function formatAda(lovelace: bigint, places = 6): string {
  const unit = 10n ** BigInt(6 - places);
  const rounded = ((lovelace + unit / 2n) / unit) * unit;
  const frac = (rounded % LOVELACE)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");
  const whole = (rounded / LOVELACE).toLocaleString("en-US");
  return frac === "" ? whole : `${whole}.${frac}`;
}

/** The one wording for an amount that is empty, zero or negative. */
export const ABOVE_ZERO = "Enter an amount above zero.";

/** The one wording for an ADA amount that does not parse. */
export const ADA_ERROR = "Enter a number in ADA, such as 2.5";

/** Whole or decimal ADA (up to six places) to lovelace, or undefined. */
export function parseAda(text: string): bigint | undefined {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return undefined;
  return BigInt(m[1] ?? "0") * LOVELACE + BigInt((m[2] ?? "").padEnd(6, "0"));
}

const two = (n: number): string => n.toString().padStart(2, "0");

/** Day, month and 24-hour time in the viewer's time zone. Pair it with utcStamp in a title. */
export function formatTime(ms: number): string {
  const d = new Date(ms);
  const month = d.toLocaleString("en-GB", { month: "short" });
  return `${d.getDate().toString()} ${month}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The same moment in UTC, for a title attribute. */
export function utcStamp(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** A span in the largest whole unit, as days, hours or minutes. */
export function formatSpan(ms: number): string {
  const day = 86_400_000;
  if (ms >= day) {
    const days = Math.round(ms / day);
    return `${days.toString()} ${days === 1 ? "day" : "days"}`;
  }
  return ms >= 3_600_000
    ? `${Math.round(ms / 3_600_000).toString()} h`
    : `${Math.max(1, Math.round(ms / 60_000)).toString()} min`;
}

/**
 * Drops the co-sign hint when the owner signs, and when the invoice is over the per-invoice cap,
 * which an owner's signature cannot lift.
 */
export function withoutCosignHint(
  reasons: CheckReason[],
  ownerSigns: boolean,
): CheckReason[] {
  return reasons.filter(
    (r) =>
      r !== "needs-owner-cosign" ||
      (!ownerSigns && !reasons.includes("over-invoice-cap")),
  );
}

export function shortHex(hex: string, keep = 8): string {
  return hex.length <= keep * 2 + 1
    ? hex
    : `${hex.slice(0, keep)}…${hex.slice(-keep)}`;
}

/** ADA is "lovelace" or the empty unit, which is how the chain records an ADA payment. */
const isAda = (unit: string): boolean => unit === "" || unit === "lovelace";

export function formatAmount(
  unit: string,
  quantity: bigint,
  places = 6,
): string {
  return isAda(unit)
    ? `${formatAda(quantity, places)} ADA`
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

/** "policy.nameHex" (or a bare policy id) to the wallet's policy and name, "" for ADA. */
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

export { REASON_TEXT } from "agentspend-off-chain";

export function supplierLabel(
  suppliers: SupplierTerms[] | undefined,
  key: string,
): string {
  const name = suppliers?.find((s) => s.supplier === key)?.name;
  return name !== undefined && name !== "" ? name : shortHex(key, 6);
}

/** A bill's supplier by name, or "Unknown supplier" for a key the account does not approve. */
export function billSupplier(
  suppliers: SupplierTerms[] | undefined,
  key: string,
): string {
  return suppliers?.some((s) => s.supplier === key)
    ? supplierLabel(suppliers, key)
    : "Unknown supplier";
}

/** What a supplier has spent in the open period, zero once the period it was counted in has ended. */
export function spentInPeriod(
  t: SupplierTerms,
  periodMs: number,
  now: number,
  periodOver: boolean,
): bigint {
  return !periodOver && t.period === BigInt(Math.floor(now / periodMs))
    ? t.spentInPeriod
    : 0n;
}
