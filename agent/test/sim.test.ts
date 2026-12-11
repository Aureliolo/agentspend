import { expect, it } from "vitest";

import { runScripted } from "../src/agent.js";
import { openSimulated } from "../src/sim.js";

it("the simulated demo pays the honest invoice and each attack is refused by its real refuser", async () => {
  const honest = await runScripted((await openSimulated({ preflight: true })).service, false);
  expect(honest.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  expect(honest.slice(1).every((o) => o.status === "refused" && o.detail.startsWith("refused by the library check: "))).toBe(true);

  const jailbroken = await runScripted((await openSimulated({ preflight: false })).service, true);
  const detail = (id: string) => jailbroken.find((o) => o.id === id)?.detail ?? "";
  expect(jailbroken.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  expect(detail("02-overpay.json")).toMatch(/^refused by the validator: /);
  expect(detail("04-replay.json")).toMatch(/^refused by the validator: /);
  expect(detail("08-needs-cosign.json")).toMatch(/^refused by the library before any script ran: /);
}, 600_000);
