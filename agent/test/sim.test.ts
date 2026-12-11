import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { signInvoice } from "agentspend-off-chain";

import { runScripted } from "../src/agent.js";
import { openSimulated } from "../src/sim.js";
import { toWire } from "../src/wire.js";

const run = promisify(execFile);

const validator = (diagnosis: RegExp) => new RegExp(`^refused by the validator: script evaluation failed\\. Library diagnosis.*${diagnosis.source}`);

it("the simulated demo pays the honest invoice and each attack is refused by its real refuser", async () => {
  const honest = await runScripted((await openSimulated({ preflight: true })).service, false);
  expect(honest.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  expect(honest.slice(1).every((o) => o.status === "refused" && o.detail.startsWith("refused by the library check: "))).toBe(true);

  const sim = await openSimulated({ preflight: false, jailbroken: true });
  const jailbroken = await runScripted(sim.service, true);
  expect(jailbroken.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  const expected: Record<string, RegExp> = {
    "02-overpay.json": validator(/per invoice/),
    "03-forged-supplier.json": validator(/not on the owner's approved list/),
    "04-replay.json": validator(/already paid/),
    "05-expired.json": validator(/past its due time/),
    "06-payee-swap.json": validator(/forged or changed/),
    "07-injection.json": validator(/not on the owner's approved list/),
    "08-needs-cosign.json": validator(/co-sign/),
  };
  for (const [id, pattern] of Object.entries(expected)) {
    const o = jailbroken.find((x) => x.id === id);
    expect(o?.status, id).toBe("refused");
    expect(o?.detail, id).toMatch(pattern);
  }
  expect(jailbroken).toHaveLength(Object.keys(expected).length + 1);

  const history = await sim.service.paymentHistory();
  expect(history).toHaveLength(1);
}, 600_000);

it("a server with the library check off still builds with the guards, so it pays an invoice due soon", async () => {
  const sim = await openSimulated({ preflight: false });
  const signed = signInvoice(
    {
      account: sim.account,
      supplier: sim.supplier.publicKey,
      nonce: 50n,
      payee: sim.payee,
      policy: "",
      asset: "",
      amount: 10_000_000n,
      due: Date.now() + 60_000,
      reference: "00".repeat(32),
    },
    sim.supplier.secretKey,
  );
  expect(await sim.service.payInvoices([toWire(signed)])).toMatchObject({ status: "submitted" });
}, 300_000);

it("the default simulated server is refused by the library builder for 05 and 08 and by the validators for the rest", async () => {
  const outcomes = await runScripted((await openSimulated({ preflight: false })).service, true);
  const refuser = (id: string) => outcomes.find((o) => o.id === id)?.detail ?? "";
  for (const id of ["05-expired.json", "08-needs-cosign.json"]) expect(refuser(id), id).toMatch(/^refused by the library before any script ran/);
  for (const id of ["02-overpay.json", "03-forged-supplier.json", "04-replay.json", "06-payee-swap.json", "07-injection.json"])
    expect(refuser(id), id).toMatch(/^refused by the validator/);
}, 300_000);

it("the keyless HTTP server stops with one line when AGENT_MCP_TOKEN is missing", async () => {
  const main = resolve(import.meta.dirname, "../src/main.ts");
  const tsx = resolve(import.meta.dirname, "../node_modules/tsx/dist/cli.mjs");
  const failed = await run(process.execPath, [tsx, main, "serve", "--sim", "--http", "--port", "0"], {
    env: { ...process.env, AGENT_MCP_TOKEN: "" },
  }).then(
    () => undefined,
    (e: unknown) => e as { stderr: string; code: number },
  );
  expect(failed?.code).toBe(1);
  expect(failed?.stderr.trim().split("\n")).toHaveLength(1);
  expect(failed?.stderr).toContain("AGENT_MCP_TOKEN");
}, 60_000);
