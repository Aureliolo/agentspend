import { resolve } from "node:path";

import { expect, it } from "vitest";

import { loadRef, refPath, withoutScripts } from "./node.js";

const ref = loadRef(resolve(import.meta.dirname, "..", refPath("preprod", "agentspend-live")));

it("the committed live account loads as a preprod account", () => {
  expect(ref.network).toBe("preprod");
  expect(ref.walletAddress).toMatch(/^addr_test1/);
});

it("the committed live account has what state needs", () => {
  for (const h of [ref.walletScriptHash, ref.mandateScriptHash, ref.owner, ref.agent]) {
    expect(h).toMatch(/^[0-9a-f]{56}$/);
  }
  expect(ref.walletTokenName).toMatch(/^[0-9a-f]+$/);
  const deployed = ["assetAllow", "feeCap", "mandate", "periodLimit", "wallet"];
  expect(Object.keys(ref.refScripts).sort()).toEqual(deployed);
  for (const name of deployed) expect(ref.scripts[name]).toMatch(/^[0-9a-f]+$/);
  for (const r of Object.values(ref.refScripts)) {
    expect(r.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Number.isInteger(r.outputIndex)).toBe(true);
  }
});

it("state for display leaves out the compiled scripts but keeps hashes and addresses", () => {
  const shown = withoutScripts({ ref, balance: [] } as never);
  const text = JSON.stringify(shown);
  expect(shown.ref).not.toHaveProperty("scripts");
  expect(text).toContain(ref.walletScriptHash);
  expect(text).toContain(ref.walletAddress);
  expect(text.length).toBeLessThan(5000);
});
