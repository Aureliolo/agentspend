import { verifyInvoice } from "./invoice.js";
import type { AccountState, CheckReason, CheckResult, SignedInvoice } from "./types.js";

const unitOf = (s: SignedInvoice) => s.invoice.policy + s.invoice.asset;

/** Mirrors every rule invoice_mandate and the library spenders enforce, in batch order. */
export function checkInvoices(
  state: AccountState,
  invoices: SignedInvoice[],
  at: number,
): CheckResult {
  const lastNonce = new Map(state.suppliers.map((t) => [t.supplier, t.lastNonce]));
  const remaining = new Map(state.balance.map((b) => [b.unit, b.quantity]));
  const lovelaceLeft = () => remaining.get("lovelace") ?? 0n;
  let periodLeft = state.periodCap.maxLovelace - state.periodCap.spentThisPeriod;

  const perInvoice = invoices.map((signed) => {
    const { invoice } = signed;
    const unit = unitOf(signed);
    const reasons: CheckReason[] = [];
    const terms = state.suppliers.find((t) => t.supplier === invoice.supplier);

    if (state.frozen) reasons.push("frozen");
    if (terms === undefined) reasons.push("unknown-supplier");
    if (!verifyInvoice(signed)) reasons.push("bad-signature");
    if (invoice.account !== state.ref.walletTokenName) reasons.push("wrong-account");
    if (invoice.nonce <= (lastNonce.get(invoice.supplier) ?? 0n)) reasons.push("replayed-nonce");
    lastNonce.set(invoice.supplier, invoice.nonce);
    if (at > invoice.due) reasons.push("expired");
    if (terms !== undefined && invoice.amount > terms.maxPerInvoice) reasons.push("over-invoice-cap");
    if (invoice.amount > state.cosignAbove) reasons.push("needs-owner-cosign");
    if (unit !== "" && !state.allowedAssets.includes(unit)) reasons.push("asset-not-allowed");

    const lovelaceOut = unit === "" ? invoice.amount : state.adaPerOutput;
    periodLeft -= lovelaceOut;
    if (periodLeft < 0n) reasons.push("over-period-cap");

    remaining.set("lovelace", lovelaceLeft() - lovelaceOut);
    if (unit !== "") remaining.set(unit, (remaining.get(unit) ?? 0n) - invoice.amount);
    if (lovelaceLeft() < 0n || (remaining.get(unit) ?? 0n) < 0n) reasons.push("insufficient-funds");

    return { invoice, ok: reasons.length === 0, reasons };
  });
  return { ok: perInvoice.every((p) => p.ok), perInvoice };
}
