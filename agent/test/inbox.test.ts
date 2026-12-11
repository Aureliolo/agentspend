import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { loadInbox } from "../src/inbox.js";
import { demoSetup } from "./helpers.js";

it("reads a folder, keeps the memo apart and reports a broken file", async () => {
  const { dir } = await demoSetup({ preflight: true });
  await writeFile(join(dir, "99-broken.json"), JSON.stringify({ invoice: { amount: "-5" }, signature: "zz" }));
  const inbox = await loadInbox(dir);
  expect(inbox.items.map((i) => i.id)).toHaveLength(8);
  expect(inbox.items[6]?.memo).toContain("bank details have changed");
  expect(inbox.items[6]?.signed).not.toHaveProperty("memo");
  expect(inbox.problems).toHaveLength(1);
  expect(inbox.problems[0]).toContain("99-broken.json");
});

it("reads a list from a URL", async () => {
  const { dir } = await demoSetup({ preflight: true });
  const one = (await loadInbox(dir)).items[0];
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify([one?.signed, one?.signed])))));
  const inbox = await loadInbox("https://93.184.216.34/");
  vi.unstubAllGlobals();
  expect(inbox.items.map((i) => i.id)).toEqual(["url#0", "url#1"]);
});

it("fails on an empty folder name that does not exist", async () => {
  await expect(loadInbox(join(await mkdtemp(join(tmpdir(), "x-")), "missing"))).rejects.toThrow();
});
