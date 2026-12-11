import { describe, expect, it } from "vitest";

import { missingScripts } from "./account.js";
import type { Provider } from "./blueprint.js";
import type { AccountRef } from "./types.js";

const known = { txHash: "aa", outputIndex: 0 };
const ref = {
  refScripts: { wallet: known, mandate: known, periodLimit: known, feeCap: known, assetAllow: known },
} as unknown as AccountRef;
// Mesh providers reject with a JSON string, not an Error.
// eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
const rejectWith = (status: number) => Promise.reject(JSON.stringify({ data: {}, status }));
const providerThat = (fetchUTxOs: () => Promise<unknown[]>) => ({ fetchUTxOs }) as unknown as Provider;

describe("missingScripts", () => {
  it("counts a script whose lookup answers not found as missing", async () => {
    const p = providerThat(() => rejectWith(404));
    expect(await missingScripts(ref, p)).toHaveLength(5);
  });

  it("counts an empty answer as missing", async () => {
    expect(await missingScripts(ref, providerThat(() => Promise.resolve([])))).toHaveLength(5);
  });

  it("counts a script with no recorded reference as missing", async () => {
    expect(await missingScripts({ refScripts: {} } as unknown as AccountRef, providerThat(() => Promise.reject(new Error("unused"))))).toHaveLength(5);
  });

  it("reports none missing when every reference is on chain", async () => {
    expect(await missingScripts(ref, providerThat(() => Promise.resolve([{}])))).toEqual([]);
  });

  it("throws on a rate limit instead of reading it as missing", async () => {
    const p = providerThat(() => rejectWith(429));
    await expect(missingScripts(ref, p)).rejects.toThrow("nothing was deployed");
  });

  it("throws on a network failure", async () => {
    const p = providerThat(() => Promise.reject(new Error("socket hang up")));
    await expect(missingScripts(ref, p)).rejects.toThrow("nothing was deployed");
  });
});
