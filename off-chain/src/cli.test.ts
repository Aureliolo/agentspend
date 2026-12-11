import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

const run = promisify(execFile);
const tsx = resolve(import.meta.dirname, "../node_modules/tsx/dist/cli.mjs");
const cli = resolve(import.meta.dirname, "cli.ts");

it.each([["open", "acct"], ["fund", "acct"], ["pay", "acct"], ["invoice", "acct", "payee", "10"], ["state"]])(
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
