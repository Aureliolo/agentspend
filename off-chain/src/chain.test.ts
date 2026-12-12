import type { UTxO } from "@meshsdk/core";
import { describe, expect, it, vi } from "vitest";

import { chainTime, txRecord, waitForTx, withScriptsFailed } from "./chain.js";
import { BlockfrostProvider } from "@meshsdk/core";
import { StrictKoiosProvider } from "./node.js";

const koios = () => new StrictKoiosProvider("preprod");

describe("Koios branches", () => {
  it("reads the latest block through fetchLatestBlock", async () => {
    const p = koios();
    vi.spyOn(p, "fetchLatestBlock").mockResolvedValue({ time: "1700000000" } as never);
    expect(await chainTime(p)).toBe(1_700_000_000_000);
  });

  it("asks tx_info for inputs and assets and maps them", async () => {
    const p = koios();
    const outputs = [{ input: { txHash: "h", outputIndex: 0 } }] as UTxO[];
    const post = vi.spyOn(p, "post").mockResolvedValue([
      { tx_timestamp: 5, inputs: [{ tx_hash: "prev", asset_list: [{ policy_id: "aa", asset_name: "bb" }, { policy_id: "cc", asset_name: null }] }] },
    ] as never);
    vi.spyOn(p, "fetchUTxOs").mockResolvedValue(outputs);
    expect(await txRecord(p, "h")).toEqual({
      time: 5000,
      outputs,
      redeemers: [],
      inputs: [{ txHash: "prev", units: ["aabb", "cc"] }],
    });
    expect(post).toHaveBeenCalledWith("tx_info", { _tx_hashes: ["h"], _inputs: true, _assets: true, _scripts: true });
  });

  it("throws when the transaction is unknown", async () => {
    const p = koios();
    vi.spyOn(p, "post").mockResolvedValue([] as never);
    vi.spyOn(p, "fetchUTxOs").mockResolvedValue([]);
    await expect(txRecord(p, "h")).rejects.toThrow("not found");
  });
});

describe("Blockfrost branch", () => {
  it("reads each withdrawal redeemer's datum from its own CBOR", async () => {
    const p = new BlockfrostProvider("http://localhost");
    const answers: Record<string, unknown> = {
      "txs/h": { block_time: 7 },
      "txs/h/utxos": { inputs: [] },
      "txs/h/redeemers": [
        { purpose: "spend", script_hash: "w", redeemer_data_hash: "d0" },
        { purpose: "reward", script_hash: "m", redeemer_data_hash: "d1" },
      ],
      "scripts/datum/d1/cbor": { cbor: "d87980" },
    };
    vi.spyOn(p, "get").mockImplementation((url) => Promise.resolve(answers[url]));
    vi.spyOn(p, "fetchUTxOs").mockResolvedValue([]);
    expect((await txRecord(p, "h")).redeemers).toEqual([{ scriptHash: "m", data: { constructor: 0n, fields: [] } }]);
  });

  const withRedeemers = (listed: unknown[], datum: (url: string) => Promise<unknown>) => {
    const p = new BlockfrostProvider("http://localhost");
    vi.spyOn(p, "get").mockImplementation((url) =>
      url === "txs/h/redeemers" ? Promise.resolve(listed) : url.startsWith("scripts/") ? datum(url) : Promise.resolve({ inputs: [] }),
    );
    vi.spyOn(p, "fetchUTxOs").mockResolvedValue([]);
    return p;
  };

  it("leaves out a redeemer with no data hash or no datum, and keeps the rest", async () => {
    const p = withRedeemers(
      [
        { purpose: "reward", script_hash: "a", datum_hash: "spent-output" },
        { purpose: "reward", script_hash: "b", redeemer_data_hash: "gone" },
        { purpose: "reward", script_hash: "m", redeemer_data_hash: "d1" },
      ],
      (url) =>
        url.endsWith("/gone/cbor") ? Promise.reject(new Error(JSON.stringify({ status: 404 }))) : Promise.resolve({ cbor: "d87980" }),
    );
    expect((await txRecord(p, "h")).redeemers).toEqual([{ scriptHash: "m", data: { constructor: 0n, fields: [] } }]);
  });

  it("still fails on an error other than not found", async () => {
    const p = withRedeemers([{ purpose: "reward", script_hash: "m", redeemer_data_hash: "d1" }], () =>
      Promise.reject(new Error(JSON.stringify({ status: 429 }))),
    );
    await expect(txRecord(p, "h")).rejects.toThrow();
  });
});

describe("StrictKoiosProvider", () => {
  it("throws on a failed address lookup instead of returning an empty list", async () => {
    const p = koios();
    vi.spyOn(p, "post").mockRejectedValue(new Error("429"));
    await expect(p.fetchAddressUTxOs("addr_test1x")).rejects.toThrow("429");
  });

});

describe("waitForTx", () => {
  const utxo = (txHash: string, outputIndex: number) => ({ input: { txHash, outputIndex }, output: { address: "addr", amount: [] } });
  const fetcher = (listings: ReturnType<typeof utxo>[][]) => {
    const fetchAddressUTxOs = vi.fn();
    for (const l of listings) fetchAddressUTxOs.mockResolvedValueOnce(l);
    return {
      fetchUTxOs: vi.fn().mockResolvedValue([utxo("tx", 0)]),
      fetchAddressUTxOs,
      get: vi.fn().mockResolvedValue({ inputs: [{ tx_hash: "old", output_index: 1 }] }),
    };
  };

  it("keeps waiting while the address still lists an input the tx spent", async () => {
    const f = fetcher([[utxo("tx", 0), utxo("old", 1)], [utxo("tx", 0), utxo("old", 0)]]);
    await waitForTx(f as never, "tx", "addr", 10_000);
    expect(f.fetchAddressUTxOs).toHaveBeenCalledTimes(2);
  });

  it("ignores collateral and reference inputs, which stay unspent", async () => {
    const f = fetcher([[utxo("tx", 0), utxo("coll", 0), utxo("ref", 0)]]);
    f.get.mockResolvedValue({
      inputs: [
        { tx_hash: "old", output_index: 1, collateral: false },
        { tx_hash: "coll", output_index: 0, collateral: true },
        { tx_hash: "ref", output_index: 0, reference: true },
      ],
    });
    await waitForTx(f as never, "tx", "addr", 10_000);
    expect(f.fetchAddressUTxOs).toHaveBeenCalledTimes(1);
  });
});

describe("withScriptsFailed", () => {
  it("clears the validity flag after skipping nested and indefinite items", () => {
    // body {0: [1, 2]}, witnesses {0: indefinite list}, flag true, no auxiliary data
    expect(withScriptsFailed("84a10082" + "0102" + "a100" + "9f0102ff" + "f5f6")).toBe("84a10082" + "0102" + "a100" + "9f0102ff" + "f4f6");
  });

  it("refuses bytes that are not a transaction", () => {
    expect(() => withScriptsFailed("84a0a0f4f6")).toThrow(/validity flag/);
  });

  it("refuses a first byte that is not a four-item array", () => {
    expect(() => withScriptsFailed("83a0a0f5f6")).toThrow(/validity flag/);
  });

  it("stops on a truncated indefinite item instead of looping", () => {
    expect(() => withScriptsFailed("849f0102")).toThrow(/Truncated/);
    expect(() => withScriptsFailed("84")).toThrow(/Truncated/);
  });
});
