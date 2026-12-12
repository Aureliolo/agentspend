import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { YaciProvider } from "@meshsdk/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createProvider, loadRef, selectProvider, sendLovelace, StrictKoiosProvider, topupOnDevnet } from "./node.js";
import { TestLedger } from "./test-ledger.js";

afterEach(() => vi.restoreAllMocks());

const fast = { pauseMs: 1, timeoutMs: 50 };
const funds = (lovelace: string) => [{ output: { amount: [{ unit: "lovelace", quantity: lovelace }] } }] as never;

function devnet(balances: string[]) {
  const provider = new YaciProvider("http://indexer.invalid/", "http://admin.invalid");
  const fetch = vi.spyOn(provider, "fetchAddressUTxOs");
  for (const b of balances) fetch.mockResolvedValueOnce(funds(b));
  fetch.mockResolvedValue(funds(balances[balances.length - 1] ?? "0"));
  return provider;
}

it("retries a failed topup until it succeeds", async () => {
  const provider = devnet(["0"]);
  const topup = vi
    .spyOn(provider, "addressTopup")
    .mockRejectedValueOnce(new Error("Topup failed"))
    .mockResolvedValueOnce(undefined);
  expect(await topupOnDevnet(provider, "addr", "10", fast)).toBe(true);
  expect(topup).toHaveBeenCalledTimes(2);
});

it("does not topup twice when a failed call had landed", async () => {
  const provider = devnet(["0", "10000000"]);
  const topup = vi.spyOn(provider, "addressTopup").mockRejectedValue(new Error("Topup failed"));
  expect(await topupOnDevnet(provider, "addr", "10", fast)).toBe(true);
  expect(topup).toHaveBeenCalledTimes(1);
});

it("gives up on a faucet that hangs, after the attempts", async () => {
  const provider = devnet(["0"]);
  const topup = vi.spyOn(provider, "addressTopup").mockReturnValue(new Promise(() => undefined));
  await expect(topupOnDevnet(provider, "addr", "10", { ...fast, attempts: 3 })).rejects.toThrow(/timed out/);
  expect(topup).toHaveBeenCalledTimes(3);
});

describe("selectProvider", () => {
  it("prefers a devnet over a Demeter key", () => {
    const vars = { INDEXER_URL: " http://localhost:8080/api/v1/ ", DEMETER_API_KEY: "k" };
    expect(selectProvider(vars, "preprod")).toEqual({ kind: "yaci", url: "http://localhost:8080/api/v1/", adminUrl: undefined });
  });

  it("uses Demeter when only its key is set", () => {
    expect(selectProvider({ DEMETER_API_KEY: " k " }, "preview")).toEqual({
      kind: "blockfrost",
      url: "https://k.cardano-preview.blockfrost-m1.demeter.run/api/v0",
    });
  });

  it("falls back to public Koios when both are blank", () => {
    expect(selectProvider({ INDEXER_URL: "", DEMETER_API_KEY: " " }, "preprod")).toEqual({ kind: "koios", network: "preprod" });
  });
});

describe("StrictKoiosProvider tx lookup", () => {
  it("reads an unknown transaction as no outputs", async () => {
    const p = new StrictKoiosProvider("preprod");
    vi.spyOn(p, "post").mockResolvedValue([] as never);
    expect(await p.fetchUTxOs("aa")).toEqual([]);
  });

  it("throws on a failed lookup", async () => {
    const p = new StrictKoiosProvider("preprod");
    vi.spyOn(p, "post").mockRejectedValue(new Error("429"));
    await expect(p.fetchUTxOs("aa")).rejects.toThrow("429");
  });
});

describe("StrictKoiosProvider big integers", () => {
  it("keeps an integer above 2^53 exact", async () => {
    const p = new StrictKoiosProvider("preprod");
    const axios = (p as unknown as { _axiosInstance: { defaults: { adapter: unknown } } })._axiosInstance;
    axios.defaults.adapter = (config: unknown) =>
      Promise.resolve({ data: '[{"int":12345678901234567890,"n":7,"f":1.5}]', status: 200, statusText: "OK", headers: {}, config });
    expect(await p.post("tx_info", {})).toEqual([{ int: 12345678901234567890n, n: 7, f: 1.5 }]);
  });
});

describe("StrictKoiosProvider tx lookup, bad answers", () => {
  it("does not read a Koios 404 as not found", async () => {
    const p = new StrictKoiosProvider("preprod");
    vi.spyOn(p, "post").mockRejectedValue(JSON.stringify({ status: 404 }));
    const error: unknown = await p.fetchUTxOs("aa").then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
  });

  it.each([["html", "<html>bad gateway</html>"], ["object", { error: "x" }], ["empty body", ""], ["no outputs", [{ tx_hash: "aa" }]]])(
    "throws on a 200 with %s",
    async (_name, body) => {
      const p = new StrictKoiosProvider("preprod");
      vi.spyOn(p, "post").mockResolvedValue(body);
      await expect(p.fetchUTxOs("aa")).rejects.toThrow(/Koios/);
    },
  );
});

describe("createProvider", () => {
  it("builds the provider each config names", () => {
    expect(createProvider({ kind: "koios", network: "preprod" })).toBeInstanceOf(StrictKoiosProvider);
    expect(createProvider({ kind: "yaci", url: "http://localhost:8080/api/v1/" })).toBeInstanceOf(YaciProvider);
  });
});

it("a missing account names the accounts that exist, sorted", () => {
  const dir = mkdtempSync(join(tmpdir(), "refs-"));
  try {
    writeFileSync(join(dir, "b-live.json"), "{}");
    writeFileSync(join(dir, "a-demo.json"), "{}");
    expect(() => loadRef(join(dir, "nosuch.json"))).toThrow("No account named nosuch. Accounts here: a-demo, b-live.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("sends lovelace from one wallet to another and returns the hash once the output shows", async () => {
  const ledger = new TestLedger();
  const [from, to] = [await ledger.newWallet(), await ledger.newWallet()];
  ledger.add(await from.getChangeAddress(), [{ unit: "lovelace", quantity: "50000000" }]);
  const toAddress = await to.getChangeAddress();
  const hash = await sendLovelace(ledger.asProvider(), from, toAddress, 10_000_000n);
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
  const received = (await ledger.fetchAddressUTxOs(toAddress)).flatMap((u) => u.output.amount);
  expect(received).toEqual([{ unit: "lovelace", quantity: "10000000" }]);
});
