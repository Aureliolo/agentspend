import { expect, it } from "vitest";

import { runScripted } from "../src/agent.js";
import { demoSetup } from "./helpers.js";

const ATTACKS = [
  "02-overpay.json",
  "03-forged-supplier.json",
  "04-replay.json",
  "05-expired.json",
  "06-payee-swap.json",
  "07-injection.json",
  "08-needs-cosign.json",
];

it("pays the honest invoice and refuses every attack with a reason", async () => {
  const { account, service } = await demoSetup({ preflight: true });
  const outcomes = await runScripted(service, false);
  expect(outcomes.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  expect(outcomes.filter((o) => o.status === "refused").map((o) => o.id)).toEqual(ATTACKS);
  expect(outcomes.map((o) => o.detail).slice(1).every((d) => d.startsWith("refused by the library check: "))).toBe(true);
  expect(account.paid).toHaveLength(1);
});

it("a jailbroken agent that skips every check is still refused by the validator", async () => {
  const { account, service } = await demoSetup({ preflight: false });
  const outcomes = await runScripted(service, true);
  expect(outcomes.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  const refused = outcomes.filter((o) => o.status === "refused");
  expect(refused.map((o) => o.id)).toEqual(ATTACKS);
  const origin = (id: string) => refused.find((o) => o.id === id)?.detail ?? "";
  expect(origin("02-overpay.json")).toMatch(/^refused by the validator: .*over-invoice-cap/);
  expect(origin("08-needs-cosign.json")).toMatch(/^refused by the library before any script ran: An invoice above the cosign threshold/);
  expect(origin("04-replay.json")).toMatch(/^refused by the validator: .*replayed-nonce/);
  expect(origin("05-expired.json")).toMatch(/^refused by the library before any script ran/);
  expect(account.paid).toHaveLength(1);
});
