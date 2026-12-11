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

/** Mirrors every rule invoice_mandate and the library spenders enforce, in batch order, and the ledger's min-UTxO. */
export function checkInvoices(
  state: AccountState,
  invoices: SignedInvoice[],
  at: number,
): CheckResult {
  const walletUnit = state.ref.walletScriptHash + state.ref.walletTokenName;
  const periodIndex = BigInt(Math.floor(at / state.periodCap.periodMs));
  const terms = new Map(state.suppliers.map((t) => [t.supplier, { ...t }]));
  const remaining = new Map(state.balance.map((b) => [b.unit, b.quantity]));
  const lovelaceLeft = () => remaining.get("lovelace") ?? 0n;
  let periodLeft = state.periodCap.maxLovelace - state.periodCap.spentThisPeriod;

  const perInvoice = invoices.map((signed) => {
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
  return { ok: perInvoice.every((x) => x.ok), perInvoice };
}
