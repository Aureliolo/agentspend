import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

const run = promisify(execFile);
const tsx = resolve(import.meta.dirname, "../node_modules/tsx/dist/cli.mjs");
const cli = resolve(import.meta.dirname, "cli.ts");

const failure = (words: string[], options?: { env: Record<string, string | undefined> }) =>
  run(process.execPath, [tsx, cli, ...words], options).then(
    () => undefined,
    (e: unknown) => e as { stderr: string; code: number },
  );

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

it("an unknown account fails before the slow-read line", async () => {
  const out = (await cliRun("state", "nosuch")) as { stderr: string; code: number };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/No account named nosuch/);
  expect(out.stderr).not.toMatch(/Reading the account/);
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
    const failed = await failure(words);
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

it("fund-agent needs a whole amount before it connects", async () => {
  const out = (await cliRun("fund-agent", "ten")) as { stderr: string; code: number };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/lovelace must be a whole number/);
}, 60_000);

it("attempt needs an invoice file before it connects", async () => {
  const out = (await cliRun("attempt", "acct")) as { stderr: string; code: number };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/^usage:/);
}, 60_000);

it("--help describes each command and the key it needs", async () => {
  const out = (await cliRun("--help")).stdout;
  expect(out).not.toContain("[status]");
  expect(out).toMatch(/state <name> \[--json\]\s+the account's balance.*No key needed/);
  expect(out).toMatch(/freeze <name>\s+stop all payments. Needs the owner key/);
}, 60_000);

// The commands the Justfile recipes and the README call.
it.each([
  "open", "deploy", "fund", "fund-agent", "supplier-key", "invoice", "pay", "attempt", "state", "history", "freeze", "unfreeze",
])("--help lists %s", async (name) => {
  const out = (await cliRun("--help")).stdout;
  expect(out).toMatch(new RegExp(`^  ${name}\\b`, "m"));
}, 60_000);

it.each([
  [["fund", "acct", "ten"], /quantity must be a whole number, got "ten"/],
  [["invoice", "acct", "payee", "1.5", "1"], /amount must be a whole number, got "1.5"/],
  [["open", "acct", "k:1:x:3"], /cosignAbove must be a whole number, got "x"/],
  [["open", "acct", "k:1:2:3", "--fund=1.5"], /--fund must be a whole number, got "1.5"/],
])("%j is refused with a clear amount error before it connects", async (words, message) => {
  const out = (await cliRun(...words)) as { stderr: string; code: number };
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(message);
}, 60_000);

it("invoice signs with only the supplier key, no owner key and no chain connection", async () => {
  const { newSupplierKey, publicKeyOf, verifyInvoice } = await import("./invoice.js");
  const { secretKey } = newSupplierKey();
  const account = "ab".repeat(28) + "cd";
  const env = { PATH: process.env.PATH, SUPPLIER_SECRET_KEY: secretKey };
  const cwd = join(mkdtempSync(join(tmpdir(), "invoice-")), "empty", "work");
  mkdirSync(cwd, { recursive: true });
  const out = await run(
    process.execPath,
    [tsx, cli, "invoice", account, "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp", "10", "1"],
    { env, cwd },
  );
  const signed = JSON.parse(out.stdout) as { invoice: Record<string, string>; signature: string };
  expect(signed.invoice.account).toBe(account);
  expect(signed.invoice.supplier).toBe(publicKeyOf(secretKey));
  const i = signed.invoice;
  expect(
    verifyInvoice({
      signature: signed.signature,
      invoice: {
        account: i.account ?? "",
        supplier: i.supplier ?? "",
        nonce: BigInt(i.nonce ?? 0),
        payee: i.payee ?? "",
        policy: i.policy ?? "",
        asset: i.asset ?? "",
        amount: BigInt(i.amount ?? 0),
        due: Number(i.due),
        reference: i.reference ?? "",
      },
    }),
  ).toBe(true);
}, 60_000);

it.each([["demo"], ["AB".repeat(28)], ["ab".repeat(27)], ["ab".repeat(61)]])(
  "invoice refuses the account id %s",
  async (account) => {
    const { newSupplierKey } = await import("./invoice.js");
    const failed = await failure(["invoice", account, "addr_test1x", "10", "1"], {
      env: { PATH: process.env.PATH, SUPPLIER_SECRET_KEY: newSupplierKey().secretKey },
    });
    expect(failed?.code).toBe(1);
    expect(failed?.stderr).toMatch(/accountId must be the wallet policy id/);
  },
  60_000,
);
