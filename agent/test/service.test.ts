import { expect, it } from "vitest";

import { demoSetup, inboxItem } from "./helpers.js";

it("explains each refusal reason in plain words", async () => {
  const { service } = await demoSetup({ preflight: true });
  await service.payInvoices([await inboxItem(service, 0)]);
  const { items } = await service.readInbox();
  const check = await service.check(items.slice(1, 6).map((i) => i.signed));
  expect(check.results.map((r) => r.reasons[0])).toEqual([
    "over-invoice-cap",
    "unknown-supplier",
    "replayed-nonce",
    "expired",
    "bad-signature",
  ]);
  expect(check.results.every((r) => r.explanations[0]?.endsWith("."))).toBe(true);
});

it("keeps secrets out of chain errors", async () => {
  const { service } = await demoSetup({ preflight: false, secrets: ["over-invoice-cap"] });
  const result = await service.payInvoices([await inboxItem(service, 1)]);
  expect(result).toMatchObject({ status: "rejected", by: "chain" });
  expect(JSON.stringify(result)).toContain("[redacted]");
  expect(JSON.stringify(result)).not.toContain("over-invoice-cap");
});

it("refuses an empty payment", async () => {
  const { service } = await demoSetup({ preflight: true });
  await expect(service.payInvoices([])).rejects.toThrow("no invoices");
});

it("lists paid invoices in the history", async () => {
  const { service } = await demoSetup({ preflight: true });
  await service.payInvoices([await inboxItem(service, 0)]);
  expect(await service.paymentHistory()).toHaveLength(1);
});

it("leaves the applied script code out of the account state", async () => {
  const { service } = await demoSetup({ preflight: true });
  const state = JSON.stringify(await service.accountState());
  expect(state).toContain("devnet");
  expect(state).not.toContain("deadbeef");
});
