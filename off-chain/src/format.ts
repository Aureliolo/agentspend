import { withoutScripts } from "./node.js";
import type { AccountState, Payment } from "./types.js";

const bigintToString = (_key: string, value: unknown) => (typeof value === "bigint" ? value.toString() : value);
export const stringify = (value: unknown) => JSON.stringify(value, bigintToString, 2);

/** Lovelace as ADA with the decimals it has, at least one. */
export function ada(lovelace: bigint): string {
  const whole = lovelace / 1_000_000n;
  const frac = (lovelace % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole.toString()}.${frac === "" ? "0" : frac} ADA`;
}

const short = (hex: string) => (hex.length > 20 ? `${hex.slice(0, 8)}..${hex.slice(-6)}` : hex);
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function amount(unit: string, quantity: bigint): string {
  return unit === "" || unit === "lovelace" ? ada(quantity) : `${quantity.toString()} ${short(unit)}`;
}

/** A supplier counts spending only in the period its datum names, as check.ts does. */
export function formatState(s: AccountState, now = Date.now()): string {
  const periodIndex = BigInt(Math.floor(now / s.periodCap.periodMs));
  const lines = [
    `Account:  ${s.ref.walletScriptHash}${s.ref.walletTokenName}`,
    `Address:  ${s.ref.walletAddress}`,
    `Frozen:   ${s.frozen ? "yes" : "no"}`,
    `Balance:  ${s.balance.length === 0 ? "none" : s.balance.map((b) => amount(b.unit, b.quantity)).join(", ")}`,
    `Period:   ${ada(s.periodCap.spentThisPeriod)} spent of ${ada(s.periodCap.maxLovelace)}, ends ${iso(s.periodCap.periodEnd)}`,
    `Fee cap:  ${ada(s.feeCap)}`,
    `Other assets allowed: ${s.allowedAssets.length === 0 ? "none" : s.allowedAssets.map(short).join(", ")}`,
    `Suppliers (${s.suppliers.length.toString()}):`,
  ];
  for (const t of s.suppliers) {
    const unit = t.policy + t.asset;
    const spent = t.period === periodIndex ? t.spentInPeriod : 0n;
    lines.push(
      `  ${t.name ?? short(t.supplier)}: up to ${amount(unit, t.maxPerInvoice)} per invoice, owner co-signs above ${amount(unit, t.cosignAbove)}, ${amount(unit, spent)} of ${amount(unit, t.maxPerPeriod)} per period used, last nonce ${t.lastNonce.toString()}`,
    );
  }
  return lines.join("\n");
}

export function formatHistory(payments: Payment[]): string {
  if (payments.length === 0) return "No payments.";
  return payments
    .map((p) => {
      const i = p.invoice;
      return `${iso(p.time)}  ${amount(i.unit, i.amount)}  to ${i.payee}  supplier ${short(i.supplier)}  nonce ${i.nonce.toString()}  tx ${p.txHash}`;
    })
    .join("\n");
}

/** What the attempt command prints right after the node accepts the transaction. */
export const attemptSubmitted = (txHash: string) => `Submitted ${txHash} with the validity flag false. Waiting for the chain to show it.`;

/** What it prints once the transaction has been seen on chain. */
export const attemptConfirmed = (txHash: string) =>
  `Confirmed on chain: ${txHash} is recorded as a failed-script transaction and took only the collateral.`;

/** What it prints when the chain has not shown the transaction in time. The node did accept it. */
export const attemptUnseen = (txHash: string) => `Not seen on chain yet. Look up ${txHash} before sending another attempt.`;

export const showState = (state: AccountState, json: boolean, now = Date.now()) =>
  json ? stringify(withoutScripts(state)) : formatState(state, now);

export const showHistory = (payments: Payment[], json: boolean) => (json ? stringify(payments) : formatHistory(payments));
