import { readFileSync } from "node:fs";
import { join } from "node:path";

import { toAttempt, type WireAttempt } from "./lib/attempts";
import { REASON_TEXT } from "./lib/format";

// Vitest runs from the frontend folder.
const file = join(
  process.cwd(),
  "..",
  "deployments",
  "preprod",
  "agentspend-live-attempts.json",
);
const recorded = JSON.parse(readFileSync(file, "utf-8")) as {
  attempts: {
    hash: string;
    time: string;
    reasons: string[];
    supplier: string;
    nonce: string;
    amount: string;
    unit: string;
  }[];
};

describe("the recorded preprod attempts the snapshot carries", () => {
  it("each name a known rule, a transaction hash and a readable time", () => {
    expect(recorded.attempts.length).toBeGreaterThanOrEqual(7);
    for (const a of recorded.attempts) {
      expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isNaN(Date.parse(a.time))).toBe(false);
      expect(a.reasons.length).toBeGreaterThan(0);
      for (const r of a.reasons) expect(Object.keys(REASON_TEXT)).toContain(r);
      const wire = { ...a, id: a.hash, time: 0 } as unknown as WireAttempt;
      expect(toAttempt(wire).amount).toBeGreaterThan(0n);
    }
  });

  it("holds every hash once, and the wrong-account, unknown-supplier, frozen and bad-signature refusals", () => {
    const hashes = recorded.attempts.map((a) => a.hash);
    expect(new Set(hashes).size).toBe(hashes.length);
    const rules = recorded.attempts.flatMap((a) => a.reasons);
    expect(rules).toContain("wrong-account");
    expect(rules).toContain("unknown-supplier");
    expect(rules).toContain("frozen");
    expect(rules.filter((r) => r === "bad-signature")).toHaveLength(2);
  });
});
