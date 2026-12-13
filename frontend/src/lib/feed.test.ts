import type { Payment } from "agentspend-off-chain";
import type { Attempt } from "./attempts";
import { billStatus, buildFeed } from "./feed";

const supplier = "aa".repeat(28);
const attempt = (over: Partial<Attempt> = {}): Attempt => ({
  id: "a1",
  time: 100,
  supplier,
  nonce: 4n,
  amount: 150_000_000n,
  unit: "lovelace",
  reasons: ["needs-owner-cosign"],
  ...over,
});
const payment = (time: number, nonce = 4n): Payment => ({
  txHash: "bb".repeat(32),
  time,
  invoice: {
    supplier,
    nonce,
    payee: "addr_test1",
    unit: "lovelace",
    amount: 150_000_000n,
  },
});
const statuses = (payments: Payment[], attempts: Attempt[]) =>
  buildFeed(payments, attempts).map(billStatus);

describe("a bill waiting for the owner's co-signature", () => {
  it("waits while nothing paid it", () => {
    expect(statuses([], [attempt()])).toEqual(["cosign"]);
  });

  it("stops waiting once a later payment of the same supplier and invoice exists", () => {
    expect(statuses([payment(200)], [attempt()])).toEqual(["paid", "refused"]);
  });

  it("keeps waiting when the payment is for another invoice or came earlier", () => {
    expect(statuses([payment(200, 5n)], [attempt()])).toContain("cosign");
    expect(statuses([payment(50)], [attempt()])).toContain("cosign");
  });
});
