import type { AccountState, Payment } from "./types.js";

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

export function formatState(s: AccountState): string {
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
    lines.push(
      `  ${t.name ?? short(t.supplier)}: up to ${amount(unit, t.maxPerInvoice)} per invoice, owner co-signs above ${amount(unit, t.cosignAbove)}, ${amount(unit, t.spentInPeriod)} of ${amount(unit, t.maxPerPeriod)} per period used`,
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
