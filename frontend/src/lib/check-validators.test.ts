import * as offChain from "agentspend-off-chain";
import { AgentSpend } from "agentspend-off-chain";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runValidatorChecks, type BillResult } from "./check-validators";

afterEach(() => {
  vi.restoreAllMocks();
});

const seen: string[] = [];
let rows: BillResult[] = [];

beforeAll(async () => {
  rows =
    (await runValidatorChecks(
      (m) => seen.push(m),
      () => undefined,
    )) ?? [];
}, 120_000);

describe("the validator check", () => {
  it("accepts the good bills and refuses the bad ones", () => {
    expect(rows.map((r) => r.outcome)).toEqual([
      "accepted",
      "refused",
      "refused",
      "refused",
      "refused",
      "accepted",
      "refused",
    ]);
    expect(seen).toContain("Loading the compiled validators…");
    expect(seen).toContain("Opening the account…");
  });

  // Each refused row breaks one rule alone, so turning that rule off would let the row through.
  it.each([
    [1, "mandate", "replayed-nonce"],
    [2, "mandate", "unknown-supplier"],
    [3, "mandate", "over-invoice-cap"],
    [4, "mandate", "needs-owner-cosign"],
    [6, "periodLimit", "over-period-cap"],
  ])(
    "row %i is refused by the %s validator for one rule, %s",
    (i, script, rule) => {
      expect(rows[i]?.script).toBe(script);
      expect(rows[i]?.reasons).toEqual([rule]);
    },
  );

  it("turns every refusal into an acceptance when the evaluator accepts", async () => {
    vi.spyOn(AgentSpend.prototype, "buildPay").mockResolvedValue({
      unsignedTx: "00",
      needsOwner: false,
    });
    const rows = await runValidatorChecks(
      () => undefined,
      () => undefined,
    );
    expect(rows?.map((r) => r.outcome)).toEqual([
      "accepted",
      "accepted",
      "accepted",
      "accepted",
      "accepted",
      "accepted",
      "accepted",
    ]);
  }, 120_000);

  it("reports nothing to run when no blueprint was bundled", async () => {
    vi.spyOn(offChain, "hasBundledBlueprint").mockReturnValue(false);
    expect(
      await runValidatorChecks(
        () => undefined,
        () => undefined,
      ),
    ).toBeUndefined();
  });
});
