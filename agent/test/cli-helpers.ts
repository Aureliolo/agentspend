import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, expect } from "vitest";

const execFileAsync = promisify(execFile);
export const main = resolve(import.meta.dirname, "../src/main.ts");
export const tsx = resolve(import.meta.dirname, "../node_modules/tsx/dist/cli.mjs");

/** A temp folder for one test file, made before its tests and removed after, with the given files in it. */
export function useTmp(prefix: string, files: Record<string, string> = {}): () => string {
  let dir = "";
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), prefix));
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));
  return () => dir;
}

/** The process environment with every setting the CLI reads pinned, and the temp folder redirected. */
export const cliEnv = (pinned: Record<string, string>, tmp: string, extra: Record<string, string>) => ({
  ...process.env,
  ...pinned,
  TEMP: tmp,
  TMP: tmp,
  TMPDIR: tmp,
  ...extra,
});

/** Runs the CLI and returns how it failed, or undefined when it exited 0. */
export const runFailing = (args: string[], env: NodeJS.ProcessEnv) =>
  execFileAsync(process.execPath, [tsx, main, ...args], { env }).then(
    () => undefined,
    (e: unknown) => e as { stdout: string; stderr: string; code: number },
  );

/** A config error exits 1 with one line on stderr that names the setting. */
export function expectOneLineError(failed: { stderr: string; code: number } | undefined, says: string): void {
  expect(failed?.code).toBe(1);
  expect(failed?.stderr.trim().split("\n")).toHaveLength(1);
  expect(failed?.stderr).toContain(says);
}
