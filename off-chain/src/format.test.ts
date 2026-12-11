import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { ada, formatHistory, formatState } from "./format.js";
import { loadRef } from "./node.js";
import type { AccountState } from "./types.js";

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

it("a missing account names the accounts that exist", () => {
  const dir = mkdtempSync(join(tmpdir(), "refs-"));
  writeFileSync(join(dir, "agentspend-live.json"), "{}");
  expect(() => loadRef(join(dir, "nosuch.json"))).toThrow(
    "No account named nosuch. Accounts here: agentspend-live.",
  );
});
