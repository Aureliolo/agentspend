import { expect, it } from "vitest";

import { ada, attemptConfirmed, attemptSubmitted, attemptUnseen, formatHistory, formatState, showHistory, showState } from "./format.js";
import type { AccountState } from "./types.js";

it("says an attempt was submitted before it says the chain recorded it", () => {
  const hash = "ab".repeat(32);
  expect(attemptSubmitted(hash)).not.toMatch(/recorded|confirmed/i);
  expect(attemptConfirmed(hash)).toMatch(/^Confirmed on chain/);
  expect(attemptUnseen(hash)).toMatch(/^Not seen on chain yet/);
});

it("shows lovelace as ADA", () => {
  expect(ada(147_073_110n)).toBe("147.07311 ADA");
  expect(ada(5_000_000n)).toBe("5.0 ADA");
});

it("prints a history line with ISO time, ADA and the tx hash", () => {
  const out = formatHistory([
    {
      txHash: "ab".repeat(32),
      time: 1_796_975_139_000,
      invoice: { supplier: "cd".repeat(32), nonce: 3n, payee: "addr_test1payee", unit: "", amount: 10_000_000n },
    },
  ]);
  expect(out).toBe(
    `2026-12-11T07:45:39Z  10.0 ADA  to addr_test1payee  supplier cdcdcdcd..cdcdcd  nonce 3  tx ${"ab".repeat(32)}`,
  );
});

it("prints a state with labels", () => {
  const out = formatState({
    ref: { walletScriptHash: "aa", walletTokenName: "bb", walletAddress: "addr_test1w" },
    balance: [{ unit: "lovelace", quantity: 147_073_110n }],
    suppliers: [
      { supplier: "cd".repeat(32), policy: "", asset: "", maxPerInvoice: 5_000_000n, cosignAbove: 3_000_000n, maxPerPeriod: 9_000_000n, period: 1n, spentInPeriod: 0n, lastNonce: 0n },
    ],
    periodCap: { periodMs: 86_400_000, maxLovelace: 100_000_000n, spentThisPeriod: 55_000_000n, periodEnd: 1_796_975_139_000 },
    feeCap: 5_000_000n,
    allowedAssets: [],
    frozen: false,
  } as unknown as AccountState);
  expect(out).toContain("Frozen:   no");
  expect(out).toContain("Balance:  147.07311 ADA");
  expect(out).toContain("55.0 ADA spent of 100.0 ADA, ends 2026-12-11T07:45:39Z");
  expect(out).toContain("cdcdcdcd..cdcdcd: up to 5.0 ADA per invoice");
});

const base = {
  ref: { walletScriptHash: "aa", walletTokenName: "bb", walletAddress: "addr_test1w", scripts: { big: "code" } },
  balance: [],
  suppliers: [
    { supplier: "cd".repeat(32), name: "acme", policy: "", asset: "", maxPerInvoice: 5_000_000n, cosignAbove: 3_000_000n, maxPerPeriod: 9_000_000n, period: 20_798n, spentInPeriod: 4_000_000n, lastNonce: 3n },
  ],
  periodCap: { periodMs: 86_400_000, maxLovelace: 100_000_000n, spentThisPeriod: 0n, periodEnd: 0 },
  feeCap: 5_000_000n,
  allowedAssets: [],
  frozen: true,
} as unknown as AccountState;
const inPeriod = 20_798 * 86_400_000 + 1000;

it("shows the supplier's spending and last nonce, the name and a frozen account", () => {
  const out = formatState(base, inPeriod);
  expect(out).toContain("Frozen:   yes");
  expect(out).toContain("acme: up to 5.0 ADA per invoice");
  expect(out).toContain("4.0 ADA of 9.0 ADA per period used, last nonce 3");
});

it("counts a supplier's spending as 0 once its period has passed", () => {
  expect(formatState(base, inPeriod + 86_400_000)).toContain("0.0 ADA of 9.0 ADA per period used");
});

it("state prints the summary by default and JSON without scripts behind --json", () => {
  expect(showState(base, false, inPeriod)).toContain("Frozen:   yes");
  const json = JSON.parse(showState(base, true)) as { frozen: boolean; ref: Record<string, unknown> };
  expect(json.frozen).toBe(true);
  expect(json.ref).not.toHaveProperty("scripts");
});

it("history prints lines by default and JSON behind --json", () => {
  const payments = [
    { txHash: "ab".repeat(32), time: 0, invoice: { supplier: "cd", nonce: 3n, payee: "p", unit: "", amount: 1_000_000n } },
  ];
  expect(showHistory(payments, false)).toContain("1.0 ADA  to p");
  expect((JSON.parse(showHistory(payments, true)) as { invoice: { nonce: string } }[])[0]?.invoice.nonce).toBe("3");
  expect(showHistory([], false)).toBe("No payments.");
});
