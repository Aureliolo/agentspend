import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Vitest runs from the frontend folder, and jsdom's URL cannot turn import.meta.url into a path.
const original = join(process.cwd(), "scripts", "local-snapshot.mjs");

/** Runs the script in an empty folder, with a stand-in for the snapshot script that leaves a mark. */
function run(opts: {
  env?: Record<string, string>;
  dotenv?: string;
  fail?: boolean;
  stale?: boolean;
  elsewhere?: boolean;
}) {
  const dir = mkdtempSync(join(tmpdir(), "local-snapshot-"));
  // The script finds public/ from its own location, so it runs from a copy in a frontend-shaped folder.
  mkdirSync(join(dir, "scripts"));
  const script = join(dir, "scripts", "local-snapshot.mjs");
  copyFileSync(original, script);
  const cwd = opts.elsewhere ? mkdtempSync(join(tmpdir(), "elsewhere-")) : dir;
  if (opts.stale) {
    mkdirSync(join(dir, "public"));
    writeFileSync(join(dir, "public", "live-snapshot.json"), "{}");
  }
  const stub = join(dir, "stub.mjs");
  writeFileSync(
    stub,
    `import { writeFileSync } from "node:fs"; writeFileSync("ran", "yes"); process.exit(${opts.fail ? "1" : "0"});`,
  );
  if (opts.dotenv !== undefined) writeFileSync(join(dir, ".env"), opts.dotenv);
  const out = spawnSync(process.execPath, [script, stub], {
    cwd,
    encoding: "utf-8",
    env: {
      PATH: process.env.PATH ?? "",
      VITE_BLOCKFROST_KEY: "",
      VITE_DEMETER_API_KEY: "",
      ...opts.env,
    },
  });
  const ran = existsSync(join(dir, "ran"));
  const stale = existsSync(join(dir, "public", "live-snapshot.json"));
  return { ran, stale, status: out.status, stdout: out.stdout };
}

describe("the keyless snapshot step of just frontend", () => {
  it("reads the preprod account when no key is set", () => {
    expect(
      run({ dotenv: "VITE_BLOCKFROST_KEY=\nVITE_DEMETER_API_KEY=\n" }),
    ).toMatchObject({
      ran: true,
      status: 0,
    });
  });

  it("leaves the chain to the dashboard when a key is set", () => {
    expect(run({ env: { VITE_DEMETER_API_KEY: "k" } }).ran).toBe(false);
    expect(run({ dotenv: "VITE_BLOCKFROST_KEY=preprodabc\n" }).ran).toBe(false);
  });

  it("drops a snapshot left by an earlier run before reading", () => {
    expect(run({ fail: true, stale: true }).stale).toBe(false);
    expect(run({ env: { VITE_DEMETER_API_KEY: "k" }, stale: true }).stale).toBe(
      false,
    );
  });

  it("drops the snapshot beside the script even from another folder", () => {
    expect(run({ fail: true, stale: true, elsewhere: true }).stale).toBe(false);
  });

  it("says so in one line and goes on when the read fails", () => {
    const out = run({ fail: true });
    expect(out.status).toBe(0);
    expect(out.stdout.trim().split("\n")).toHaveLength(1);
    expect(out.stdout).toMatch(/demo mode/);
  });
});
