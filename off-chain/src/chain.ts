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
      { purpose: string; script_hash: string; redeemer_data_hash?: string }[]
    >,
  ]);
  // `datum_hash` on Yaci is the spent output's, not the redeemer's, so it is no fallback.
  // A redeemer whose data is missing (404) is left out, so only its own payment drops from the history.
  const redeemers = (
    await Promise.all(
      listed
        .filter((r) => r.purpose === "reward")
        .map(async (r): Promise<Redeemer[]> => {
          if (r.redeemer_data_hash === undefined) return [];
          try {
            const { cbor } = (await getJson(fetcher, `scripts/datum/${r.redeemer_data_hash}/cbor`)) as { cbor: string };
            return [{ scriptHash: r.script_hash, data: deserializeDatum<Json>(cbor) }];
          } catch (e) {
            if (String(e).includes('"status":404')) return [];
            throw e;
          }
        }),
    )
  ).flat();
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

async function addressSettled(fetcher: IFetcher, txHash: string, address: string): Promise<boolean> {
  const listed = await fetcher.fetchAddressUTxOs(address);
  if (!listed.some((u) => u.input.txHash === txHash)) return false;
  if (fetcher instanceof KoiosProvider) return true;
  const listedInputs = ((await getJson(fetcher, `txs/${txHash}/utxos`)).inputs ?? []) as {
    tx_hash: string;
    output_index: number;
    collateral?: boolean;
    reference?: boolean;
  }[];
  // Blockfrost also lists collateral and reference inputs, which a valid tx leaves unspent.
  const spent = listedInputs.filter((s) => !s.collateral && !s.reference);
  return !spent.some((s) => listed.some((u) => u.input.txHash === s.tx_hash && u.input.outputIndex === s.output_index));
}

/**
 * Wait until a submitted tx is on chain. With `address`, also until that
 * address lists the tx's outputs and no longer lists the inputs it spent, since an
 * indexer can serve a tx before its address index catches up and the next build
 * would pick spent UTxOs.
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
        (address === undefined || (await addressSettled(fetcher, txHash, address)))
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

/** The offset just past the CBOR item that starts at `at`. */
function cborEnd(b: Uint8Array, at: number): number {
  const head = b[at];
  if (head === undefined) throw new Error("Truncated CBOR while locating the script-validity flag");
  const major = head >> 5;
  const info = head & 31;
  let pos = at + 1;
  if (info === 31) {
    while (b[pos] !== 0xff) pos = cborEnd(b, pos);
    return pos + 1;
  }
  let arg = info;
  if (info >= 24) {
    const width = 2 ** (info - 24);
    arg = 0;
    for (let i = 0; i < width; i++) arg = arg * 256 + (b[pos++] ?? 0);
  }
  if (major === 2 || major === 3) return pos + arg;
  if (major === 4 || major === 5) {
    for (let i = 0; i < arg * (major === 5 ? 2 : 1); i++) pos = cborEnd(b, pos);
    return pos;
  }
  return major === 6 ? cborEnd(b, pos) : pos;
}

/**
 * The transaction with its script-validity flag set false. The flag is outside the body, so the hash and
 * the signatures stay valid. A node only accepts it when the scripts really fail.
 */
export function withScriptsFailed(txHex: string): string {
  const bytes = Uint8Array.from(txHex.match(/../g) ?? [], (h) => parseInt(h, 16));
  const flagAt = cborEnd(bytes, cborEnd(bytes, 1));
  if (bytes[0] !== 0x84 || bytes[flagAt] !== 0xf5) throw new Error("Not a transaction with its script-validity flag set");
  bytes[flagAt] = 0xf4;
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}
