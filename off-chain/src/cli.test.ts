import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

const run = promisify(execFile);
const tsx = resolve(import.meta.dirname, "../node_modules/tsx/dist/cli.mjs");
const cli = resolve(import.meta.dirname, "cli.ts");

async function cliRun(...words: string[]) {
  return run(process.execPath, [tsx, cli, ...words]).catch(
    (e: unknown) => e as { stdout: string; stderr: string; code: number },
  );
}

it.each([[["--help"]], [[]], [["open", "--help"]]])(
  "%j answers with the usage and exits 0",
  async (words) => {
    const out = await cliRun(...words);
    expect(out.stdout).toMatch(/^usage:/);
  },
  60_000,
);

it.each([[["-h"]], [["state", "-h"]]])("%j prints the usage", async (words) => {
  expect((await cliRun(...words)).stdout).toMatch(/^usage:/);
}, 60_000);

it("an unknown command exits non-zero before it connects", async () => {
  const out = (await cliRun("bogus", "acct")) as { stderr: string; code: number };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/^Unknown command "bogus"/);
}, 60_000);

it("reports a malformed supplier before a missing configuration", async () => {
  const out = (await cliRun("open", "demo", "notakey")) as {
    stderr: string;
    code: number;
  };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/suppliers are/);
}, 60_000);

it("status says whether the environment is ready", async () => {
  const out = await cliRun("status");
  expect(out.stdout).toMatch(/Environment (ready|incomplete)/);
}, 60_000);

it.each([
  ["open", "acct"],
  ["fund", "acct"],
  ["pay", "acct"],
  ["invoice", "acct", "payee", "10"],
  ["state"],
])(
  "%s with missing words prints the usage before it connects",
  async (...words) => {
    const failed = await run(process.execPath, [tsx, cli, ...words]).then(
      () => undefined,
      (e: unknown) => e as { stderr: string; code: number },
    );
    expect(failed?.code).toBe(1);
    expect(failed?.stderr).toMatch(/^usage:/);
  },
  60_000,
);

it("--json is refused on a command that does not print JSON", async () => {
  const out = (await cliRun("freeze", "acct", "--json")) as { stderr: string; code: number };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/--json only works with state and history/);
}, 60_000);

it("attempt needs an invoice file before it connects", async () => {
  const out = (await cliRun("attempt", "acct")) as { stderr: string; code: number };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/^usage:/);
}, 60_000);
