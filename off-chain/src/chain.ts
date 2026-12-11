import { customNetwork, deserializeDatum, type IFetcher, KoiosProvider, type NetworkInput, type UTxO } from "@meshsdk/core";

import type { Json } from "./mandate.js";

const PUBLIC = ["preview", "preprod", "mainnet"];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A GET on the indexer, whose body the fetcher types as `any`. */
const getJson = async (fetcher: IFetcher, url: string): Promise<Record<string, unknown>> =>
  (await fetcher.get(url)) as Record<string, unknown>;

/**
 * The chain's "now": the latest block's time (POSIX ms). Validity ranges built
 * from it never start ahead of the slot the node checks them against.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  return Number((await latestBlock(fetcher)).time) * 1000;
}

/** The latest block. Koios has no `blocks/latest` route, so it goes through its own method. */
const latestBlock = async (fetcher: IFetcher): Promise<Record<string, unknown>> =>
  fetcher instanceof KoiosProvider
    ? await fetcher.fetchLatestBlock()
    : getJson(fetcher, "blocks/latest");

interface KoiosTx {
  tx_timestamp: number;
  plutus_contracts?: { script_hash: string; input?: { redeemer?: { purpose: string; datum?: { value: Json } } } }[];
  inputs: { tx_hash: string; asset_list: { policy_id: string; asset_name: string | null }[] }[];
}

/** A withdrawal script's redeemer, as the same JSON shape `deserializeDatum` gives. */
export interface Redeemer {
  scriptHash: string;
  data: Json;
}

/** A transaction's outputs, the transactions and tokens it spent, the redeemers of its withdrawal scripts, and its block time (POSIX ms). Yaci's `fetchTxInfo` returns no inputs or outputs, so this reads them from the indexer. */
export async function txRecord(
  fetcher: IFetcher,
  hash: string,
): Promise<{ time: number; outputs: UTxO[]; inputs: { txHash: string; units: string[] }[]; redeemers: Redeemer[] }> {
  if (fetcher instanceof KoiosProvider) {
    const [[tx], outputs] = await Promise.all([
      fetcher.post("tx_info", { _tx_hashes: [hash], _inputs: true, _assets: true, _scripts: true }) as Promise<KoiosTx[]>,
      fetcher.fetchUTxOs(hash),
    ]);
    if (tx === undefined) throw new Error(`transaction ${hash} not found`);
    return {
      time: tx.tx_timestamp * 1000,
      outputs,
      redeemers: (tx.plutus_contracts ?? []).flatMap((c) =>
        c.input?.redeemer?.purpose === "reward" && c.input.redeemer.datum !== undefined
          ? [{ scriptHash: c.script_hash, data: c.input.redeemer.datum.value }]
          : [],
      ),
      inputs: tx.inputs.map((i) => ({
        txHash: i.tx_hash,
        units: i.asset_list.map((a) => a.policy_id + (a.asset_name ?? "")),
      })),
    };
  }
  const [info, outputs, io, listed] = await Promise.all([
    getJson(fetcher, `txs/${hash}`),
    fetcher.fetchUTxOs(hash),
    getJson(fetcher, `txs/${hash}/utxos`),
    fetcher.get(`txs/${hash}/redeemers`) as Promise<
      { purpose: string; script_hash: string; redeemer_data_hash?: string; datum_hash?: string }[]
    >,
  ]);
  const redeemers = await Promise.all(
    listed
      .filter((r) => r.purpose === "reward")
      .map(async (r) => ({
        scriptHash: r.script_hash,
        data: deserializeDatum<Json>(
          ((await getJson(fetcher, `scripts/datum/${r.redeemer_data_hash ?? r.datum_hash ?? ""}/cbor`)) as { cbor: string }).cbor,
        ),
      })),
  );
  const spent = (io.inputs ?? []) as { tx_hash: string; amount: { unit: string }[] }[];
  return {
    time: Number(info.block_time ?? 0) * 1000,
    outputs,
    redeemers,
    inputs: spent.map((i) => ({ txHash: i.tx_hash, units: i.amount.map((a) => a.unit) })),
  };
}

/** The chain's current `coinsPerUtxoSize`, which sets every output's min-UTxO. */
export async function coinsPerUtxoSize(fetcher: IFetcher): Promise<number> {
  const block = await latestBlock(fetcher);
  return (await fetcher.fetchProtocolParameters(Number(block.epoch))).coinsPerUtxoSize;
}

/**
 * A public network is known by name. Anything else is a local devnet, described
 * by its own slot clock: it restarts with a new genesis, so the clock comes from
 * the indexer's genesis (else 1 s slots) and the latest block.
 */
export async function resolveNetwork(name: string, fetcher: IFetcher): Promise<NetworkInput> {
  if (PUBLIC.includes(name)) return name as NetworkInput;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await getJson(fetcher, "genesis");
    if (Number(genesis.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis.network_magic)) magic = Number(genesis.network_magic);
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await getJson(fetcher, "blocks/latest");
  const slot = Number(block.slot);
  const time = Number(block.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/**
 * Wait until a submitted tx is on chain. With `address`, also until that
 * address lists the tx's outputs, since an indexer can serve a tx before its
 * address index catches up and the next build would see stale UTxOs.
 */
export async function waitForTx(
  fetcher: IFetcher,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (
        (await fetcher.fetchUTxOs(txHash)).length > 0 &&
        (address === undefined ||
          (await fetcher.fetchAddressUTxOs(address)).some((u) => u.input.txHash === txHash))
      )
        return;
    } catch {
      // not indexed yet
    }
    await wait(2000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/** Wait until the chain's latest block reaches `time` (POSIX ms). */
export async function waitUntil(fetcher: IFetcher, time: number, timeoutMs = 600_000): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(fetcher)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}
