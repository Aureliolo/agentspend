import { minCoin, output } from "@meshsdk/core";

import { receiptData, verifyInvoice } from "./invoice.js";
import type { AccountState, CheckReason, CheckResult, SignedInvoice } from "./types.js";

const unitOf = (s: SignedInvoice) => s.invoice.policy + s.invoice.asset;

/** The least lovelace the output paying an invoice must hold. */
function payoutMinLovelace(invoice: SignedInvoice["invoice"], coinsPerUtxoSize: number): bigint {
  const unit = invoice.policy + invoice.asset;
  return minCoin(
    output({
      address: invoice.payee,
      value: unit === "" ? { lovelace: invoice.amount } : { [unit]: invoice.amount },
      datum: { type: "inline", data: receiptData(invoice) },
    }),
    { coinsPerUtxoSize },
  );
}

export const REASON_TEXT: Record<CheckReason, string> = {
  "unknown-supplier": "The supplier is not on the owner's approved list.",
  "bad-signature": "The signature does not match the invoice. It was forged or changed after signing.",
  "wrong-account": "The invoice was issued for a different account.",
  "replayed-nonce": "This invoice number was already paid, or is older than one that was.",
  expired: "The invoice is past its due time and can no longer be paid.",
  "over-invoice-cap": "The amount is above what the owner allows this supplier per invoice.",
  "invalid-amount": "The amount is not a positive whole number.",
  "wrong-asset": "The invoice names a different asset than the one this supplier may bill in.",
  "over-supplier-period-cap": "Paying it would exceed what this supplier may be paid in the current period.",
  "below-min-utxo": "The amount is too small to send on its own, the network needs a minimum per output.",
  "wallet-below-min-utxo": "Paying it would leave the account too little ADA to keep its own output.",
  "needs-owner-cosign": "The amount needs the owner to co-sign, which the agent cannot do.",
  "over-period-cap": "Paying it would exceed the spending limit for the current period.",
  "asset-not-allowed": "The owner does not allow this asset to leave the account.",
  frozen: "The owner has frozen the account.",
  "insufficient-funds": "The account does not hold enough to pay this.",
};

/** One plain-words line per failing invoice, then one for what the batch breaks together. */
export function explainCheck(result: CheckResult): string[] {
  const lines = result.perInvoice
    .filter((p) => !p.ok)
    .map((p) => `Invoice ${p.invoice.nonce.toString()} from supplier ${p.invoice.supplier.slice(0, 8)}: ${p.reasons.map((r) => REASON_TEXT[r]).join(" ")}`);
  if (result.batch.length > 0) lines.push(`Together they break a limit: ${result.batch.map((r) => REASON_TEXT[r]).join(" ")}`);
  return lines;
}

/** Mirrors every rule invoice_mandate and the ContractsLibrary spenders enforce, in batch order, and the ledger's min-UTxO. */
function evaluate(state: AccountState, invoices: SignedInvoice[], at: number) {
  const walletUnit = state.ref.walletScriptHash + state.ref.walletTokenName;
  const periodIndex = BigInt(Math.floor(at / state.periodCap.periodMs));
  const terms = new Map(state.suppliers.map((t) => [t.supplier, { ...t }]));
  const remaining = new Map(state.balance.map((b) => [b.unit, b.quantity]));
  const lovelaceLeft = () => remaining.get("lovelace") ?? 0n;
  let periodLeft = state.periodCap.maxLovelace - state.periodCap.spentThisPeriod;

  return invoices.map((signed) => {
    const { invoice } = signed;
    const unit = unitOf(signed);
    const reasons: CheckReason[] = [];
    const t = terms.get(invoice.supplier);

    if (state.frozen) reasons.push("frozen");
    if (t === undefined) reasons.push("unknown-supplier");
    if (!verifyInvoice(signed)) reasons.push("bad-signature");
    if (invoice.account !== walletUnit) reasons.push("wrong-account");
    if (at > invoice.due) reasons.push("expired");
    if (invoice.amount <= 0n) reasons.push("invalid-amount");
    if (unit !== "" && !state.allowedAssets.includes(unit)) reasons.push("asset-not-allowed");

    if (t !== undefined) {
      if (invoice.nonce <= t.lastNonce) reasons.push("replayed-nonce");
      if (invoice.policy !== t.policy || invoice.asset !== t.asset) reasons.push("wrong-asset");
      if (invoice.amount > t.maxPerInvoice) reasons.push("over-invoice-cap");
      if (invoice.amount > t.cosignAbove) reasons.push("needs-owner-cosign");
      const spent = t.period === periodIndex ? t.spentInPeriod : 0n;
      if (t.period > periodIndex || spent + invoice.amount > t.maxPerPeriod) {
        reasons.push("over-supplier-period-cap");
      }
      t.lastNonce = invoice.nonce;
      t.period = periodIndex;
      t.spentInPeriod = spent + invoice.amount;
    }

    const lovelaceOut = unit === "" ? invoice.amount : state.adaPerOutput;
    // An asset name without a policy is no unit the ledger can hold, so it has no min-UTxO to compute.
    const malformedUnit = invoice.policy === "" && invoice.asset !== "";
    if (!malformedUnit && invoice.amount > 0n && lovelaceOut < payoutMinLovelace(invoice, state.coinsPerUtxoSize)) {
      reasons.push("below-min-utxo");
    }
    periodLeft -= lovelaceOut;
    if (periodLeft < 0n) reasons.push("over-period-cap");

    remaining.set("lovelace", lovelaceLeft() - lovelaceOut);
    if (unit !== "") remaining.set(unit, (remaining.get(unit) ?? 0n) - invoice.amount);
    if (lovelaceLeft() < 0n || (remaining.get(unit) ?? 0n) < 0n) reasons.push("insufficient-funds");
    else if (lovelaceLeft() < state.walletMinLovelace) reasons.push("wallet-below-min-utxo");

    return { invoice, ok: reasons.length === 0, reasons };
  });
}

/**
 * Each invoice is judged alone, so one failing invoice never taints another. The invoices that
 * pass alone are then run together in order for what only the batch breaks.
 */
export function checkInvoices(state: AccountState, invoices: SignedInvoice[], at: number): CheckResult {
  const perInvoice = invoices.flatMap((s) => evaluate(state, [s], at));
  const together = invoices.filter((_, n) => perInvoice[n]?.ok);
  const batch = [...new Set(evaluate(state, together, at).flatMap((r) => r.reasons))];
  return {
    ok: batch.length === 0 && perInvoice.every((p) => p.ok),
    perInvoice,
    batch,
  };
}
