import type { Payment } from "agentspend-off-chain";
import type { Attempt } from "./attempts";

export type FeedItem =
  | { kind: "paid"; time: number; key: string; payment: Payment }
  | { kind: "refused"; time: number; key: string; attempt: Attempt };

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
    })),
  ].sort((a, b) => b.time - a.time);
}
