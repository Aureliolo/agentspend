import { resolve } from "node:path";

import { expect, it } from "vitest";

import { loadRef, refPath } from "./node.js";

it("the committed live account loads as a preprod account", () => {
  const ref = loadRef(resolve(import.meta.dirname, "..", refPath("preprod", "agentspend-demo")));
  expect(ref.network).toBe("preprod");
  expect(ref.walletAddress).toMatch(/^addr_test1/);
});
