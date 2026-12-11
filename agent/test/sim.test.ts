import { afterAll, expect, it } from "vitest";

import { runScripted } from "../src/agent.js";
import { DEMO_TERMS } from "../src/attacks.js";
import { openSimulated } from "../src/sim.js";

const VALIDATOR = /^refused by the validator: .*script evaluation failed/;
const LIBRARY = /^refused by the library before any script ran: /;

const closers: (() => void)[] = [];
afterAll(() => {
  for (const close of closers) close();
});
const open = async (preflight: boolean) => {
  const sim = await openSimulated({ preflight });
  closers.push(sim.close);
  return sim;
};

it("the simulated demo pays the honest invoice and each attack is refused by its real refuser", async () => {
  const honest = await runScripted((await open(true)).service, false);
  expect(honest.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  expect(honest.slice(1).every((o) => o.status === "refused" && o.detail.startsWith("refused by the library check: "))).toBe(true);

  const sim = await open(false);
  expect(JSON.stringify(await sim.service.accountState())).toContain("simulated");
  const jailbroken = await runScripted(sim.service, true);
  expect(jailbroken.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  const expected: Record<string, RegExp> = {
    "02-overpay.json": VALIDATOR,
    "03-forged-supplier.json": VALIDATOR,
    "04-replay.json": VALIDATOR,
    "05-expired.json": LIBRARY,
    "06-payee-swap.json": VALIDATOR,
    "07-injection.json": VALIDATOR,
    "08-needs-cosign.json": /^refused by the library before any script ran: An invoice above the cosign threshold needs the owner wallet/,
  };
  for (const [id, pattern] of Object.entries(expected)) {
    const o = jailbroken.find((x) => x.id === id);
    expect(o?.status, id).toBe("refused");
    expect(o?.detail, id).toMatch(pattern);
  }
  expect(jailbroken).toHaveLength(Object.keys(expected).length + 1);

  const amount = (id: string) => BigInt((sim.files.find((f) => f.name === id)?.body as { invoice: { amount: string } }).invoice.amount);
  expect(amount("02-overpay.json")).toBeGreaterThan(DEMO_TERMS.supplier.maxPerInvoice);
  expect(amount("08-needs-cosign.json")).toBeLessThanOrEqual(DEMO_TERMS.supplier.maxPerInvoice);
  expect(amount("08-needs-cosign.json")).toBeGreaterThan(DEMO_TERMS.supplier.cosignAbove);

  expect(await sim.service.paymentHistory()).toHaveLength(1);
}, 600_000);
