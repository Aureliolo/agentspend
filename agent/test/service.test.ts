import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { runScripted } from "../src/agent.js";
import { TOOLS } from "../src/tools.js";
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

it("keeps secrets out of validator refusals", async () => {
  const { service } = await demoSetup({ preflight: false, jailbroken: true, secrets: ["per invoice"] });
  const result = await service.payInvoices([await inboxItem(service, 1)]);
  expect(result).toMatchObject({ status: "rejected", by: "validator" });
  expect(JSON.stringify(result)).toContain("[redacted]");
  expect(JSON.stringify(result)).not.toContain("per invoice");
});

it("labels an unrecognised failure as an error, not a refusal", async () => {
  const { service, account } = await demoSetup({ preflight: false, jailbroken: true });
  account.pay = () => Promise.reject(new Error("no UTxOs are given for the payer"));
  expect(await service.payInvoices([await inboxItem(service, 0)])).toMatchObject({ status: "error", by: "error" });
  const outcomes = await runScripted(service, true);
  expect(outcomes[0]).toMatchObject({ status: "error" });
  expect(outcomes[0]?.detail).toMatch(/^error, not a refusal: /);
});

it("accepts inbox ids in place of full invoices and rejects unknown ids", async () => {
  const { service } = await demoSetup({ preflight: true });
  const resolved = await service.resolve(["01-honest.json"]);
  expect(resolved).toEqual([await inboxItem(service, 0)]);
  const full = await inboxItem(service, 1);
  expect(await service.resolve([full, "01-honest.json"])).toEqual([full, resolved[0]]);
  await expect(service.resolve(["nope.json"])).rejects.toThrow(/no invoice with id "nope.json"/);
});

it("refuses to pay an inbox file that changed after its check", async () => {
  const { service, account, dir } = await demoSetup({ preflight: false });
  const checkTool = TOOLS.find((t) => t.name === "check_invoices");
  const payTool = TOOLS.find((t) => t.name === "pay_invoices");
  await checkTool?.run(service, { invoices: ["01-honest.json"] });
  const swapped = JSON.parse(await readFile(join(dir, "02-overpay.json"), "utf8")) as unknown;
  await writeFile(join(dir, "01-honest.json"), JSON.stringify(swapped));
  await expect(payTool?.run(service, { invoices: ["01-honest.json"] })).rejects.toThrow(/changed in the inbox after it was checked/);
  expect(account.paid).toHaveLength(0);
});

it("pays by inbox id through the tools", async () => {
  const { service, account } = await demoSetup({ preflight: true });
  const tool = TOOLS.find((t) => t.name === "pay_invoices");
  expect(await tool?.run(service, { invoices: ["01-honest.json"] })).toMatchObject({ status: "submitted" });
  expect(account.paid).toHaveLength(1);
});

it("names the batch reason when the check refuses invoices only together", async () => {
  const { service, account } = await demoSetup({ preflight: true });
  const batch = ["over-period-cap" as const];
  const real = account.check.bind(account);
  account.check = async (...a) => ({ ...(await real(...a)), ok: false, batch });
  const paid = await service.payInvoices([await inboxItem(service, 0)]);
  expect(paid).toMatchObject({ status: "rejected", by: "preflight", batch: { reasons: batch } });
  expect(account.paid).toHaveLength(0);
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
