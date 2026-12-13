import type { Payment } from "agentspend-off-chain";
import type { Attempt } from "./attempts";

export type FeedItem =
  | { kind: "paid"; time: number; key: string; payment: Payment }
  | {
      kind: "refused";
      time: number;
      key: string;
      attempt: Attempt;
      /** A later payment of the same supplier and invoice exists. */
      paidLater: boolean;
    };

/** The status a bill shows: a refusal for the co-sign rule alone is a wait, not a failure. */
export type BillStatus = "paid" | "cosign" | "refused";

/** The tabs of the bills register: every bill, or one status. */
export type BillTab = "all" | BillStatus;

export function billStatus(item: FeedItem): BillStatus {
  if (item.kind === "paid") return "paid";
  const { reasons } = item.attempt;
  return !item.paidLater &&
    reasons.length === 1 &&
    reasons[0] === "needs-owner-cosign"
    ? "cosign"
    : "refused";
}

export function buildFeed(
  payments: Payment[],
  attempts: Attempt[],
): FeedItem[] {
  return [
    ...payments.map((payment): FeedItem => ({
      kind: "paid",
      time: payment.time,
      key: `p-${payment.txHash}-${payment.invoice.supplier}-${payment.invoice.nonce.toString()}`,
      payment,
    })),
    ...attempts.map((attempt): FeedItem => ({
      kind: "refused",
      time: attempt.time,
      key: `a-${attempt.id}`,
      attempt,
      paidLater: payments.some(
        (p) =>
          p.invoice.supplier === attempt.supplier &&
          p.invoice.nonce === attempt.nonce &&
          p.time >= attempt.time,
      ),
    })),
  ].sort((a, b) => b.time - a.time);
}
