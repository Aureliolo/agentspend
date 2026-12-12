import * as offChain from "agentspend-off-chain";
import { AgentSpend } from "agentspend-off-chain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runValidatorChecks } from "./check-validators";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the validator check", () => {
  it("shows the validators refusing the story's bad bills and accepting the good ones", async () => {
    const seen: string[] = [];
    const rows = await runValidatorChecks(
      (m) => seen.push(m),
      () => undefined,
    );
    expect(rows?.map((r) => r.outcome)).toEqual([
      "accepted",
      "refused",
      "refused",
      "refused",
      "refused",
      "accepted",
      "refused",
    ]);
    expect(
      rows?.filter((r) => r.outcome === "refused").map((r) => r.script),
    ).toEqual(["mandate", "mandate", "mandate", "mandate", "periodLimit"]);
    expect(seen).toContain("Loading the compiled validators…");
    expect(seen).toContain("Opening the account…");
  }, 120_000);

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
