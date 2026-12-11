import type { UTxO } from "@meshsdk/core";
import { describe, expect, it, vi } from "vitest";

import { chainTime, txRecord } from "./chain.js";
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
});

describe("StrictKoiosProvider", () => {
  it("throws on a failed address lookup instead of returning an empty list", async () => {
    const p = koios();
    vi.spyOn(p, "post").mockRejectedValue(new Error("429"));
    await expect(p.fetchAddressUTxOs("addr_test1x")).rejects.toThrow("429");
  });

});
