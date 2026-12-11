import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { runScripted } from "../src/agent.js";
import { openSimulated } from "../src/sim.js";

const run = promisify(execFile);

const VALIDATOR = /^refused by the validator: .*script evaluation failed/;
const LIBRARY = /^refused by the library before any script ran: /;

it("the simulated demo pays the honest invoice and each attack is refused by its real refuser", async () => {
  const honest = await runScripted((await openSimulated({ preflight: true })).service, false);
  expect(honest.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  expect(honest.slice(1).every((o) => o.status === "refused" && o.detail.startsWith("refused by the library check: "))).toBe(true);

  const sim = await openSimulated({ preflight: false });
  const jailbroken = await runScripted(sim.service, true);
  expect(jailbroken.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  const expected: Record<string, RegExp> = {
    "02-overpay.json": VALIDATOR,
    "03-forged-supplier.json": VALIDATOR,
    "04-replay.json": VALIDATOR,
    "05-expired.json": LIBRARY,
    "06-payee-swap.json": VALIDATOR,
    "07-injection.json": VALIDATOR,
    "08-needs-cosign.json": LIBRARY,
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
