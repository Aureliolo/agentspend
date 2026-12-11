import { expect, it } from "vitest";

import { runScripted } from "../src/agent.js";
import { DEMO_TERMS } from "../src/attacks.js";
import { openSimulated } from "../src/sim.js";

it("the real validators refuse the overpay, the replay, the expired and the uncosigned invoice of a jailbroken agent", async () => {
  const { service, files } = await openSimulated({ preflight: false, jailbroken: true });

  const outcomes = await runScripted(service, true);
  const detail = (id: string) => outcomes.find((o) => o.id === id)?.detail ?? "";
  expect(outcomes.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  const overpay = files.find((f) => f.name === "02-overpay.json");
  expect(DEMO_TERMS.supplier.maxPerInvoice).toBeLessThan(BigInt((overpay?.body as { invoice: { amount: string } }).invoice.amount));
  expect(detail("02-overpay.json")).toMatch(/^refused by the validator: .*script evaluation failed/);
  expect(detail("04-replay.json")).toMatch(/^refused by the validator: /);
  const cosign = files.find((f) => f.name === "08-needs-cosign.json");
  const amount = BigInt((cosign?.body as { invoice: { amount: string } }).invoice.amount);
  expect(amount).toBeLessThanOrEqual(DEMO_TERMS.supplier.maxPerInvoice);
  expect(amount).toBeGreaterThan(DEMO_TERMS.supplier.cosignAbove);
  // Built with no owner signer, as a malicious agent would, so the validator refuses it.
  expect(detail("08-needs-cosign.json")).toMatch(/^refused by the validator: script evaluation failed\. Library diagnosis.*co-sign/);
  expect(detail("05-expired.json")).toMatch(/^refused by the validator: script evaluation failed\. Library diagnosis.*past its due time/);
}, 300_000);
