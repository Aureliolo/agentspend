import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";

import { config as loadDotenv } from "dotenv";
import {
  type Asset,
  BlockfrostProvider,
  type IFetcher,
  KoiosProvider,
  MeshWallet,
  Transaction,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";

import { waitForTx } from "./chain.js";
import type { AccountRef, AccountState } from "./types.js";

// Node-only helpers: reading configuration from the environment, persisting
// account refs, and wiring up a provider and wallet. Importing this in a browser
// bundle would pull in `node:fs`. Frontends import the package root instead.

/** Where an account ref is saved. It holds public chain data only, no secrets. */
export const refPath = (network: string, name: string) =>
  `../deployments/${network}/${name}.json`;

export function loadRef(path: string): AccountRef {
  if (!existsSync(path)) {
    const dir = dirname(path);
    const names = existsSync(dir)
      ? readdirSync(dir)
          .filter((f) => f.endsWith(".json"))
          .map((f) => f.slice(0, -5))
          .sort()
      : [];
    throw new Error(
      `No account named ${basename(path, ".json")}. Accounts here: ${names.length === 0 ? "none" : names.join(", ")}.`,
    );
  }
  return JSON.parse(readFileSync(path, "utf-8")) as AccountRef;
}

/** A state for display: the compiled script code is left out, hashes and addresses stay. */
export function withoutScripts(state: AccountState): Omit<AccountState, "ref"> & { ref: Omit<AccountRef, "scripts"> } {
  const ref: Partial<AccountRef> = { ...state.ref };
  delete ref.scripts;
  return { ...state, ref: ref as Omit<AccountRef, "scripts"> };
}

export function saveRef(path: string, ref: AccountRef): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(ref, null, 2)}\n`);
}

/** The network name an account is opened under: a local devnet when INDEXER_URL is set. */
export const networkName = (env: AgentEnv) => (env.provider.kind === "yaci" ? "devnet" : env.network);

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

// Demeter's Blockfrost-compatible API, authenticated by the key in the hostname.
const demeterUrl = (network: Network, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

// How this project reaches the chain. The choice is driven entirely by the
// shared ../.env, which is the cardano-init interface contract's connection
// seam, this code never names the tool that wrote it:
//
//   • INDEXER_URL set → a local devnet is up (e.g. Yaci DevKit). Use a
//     YaciProvider against its Blockfrost-compatible API. No API key is
//     needed, and the devnet's faucet (YACI_ADMIN_URL) can fund wallets.
//   • INDEXER_URL absent, DEMETER_API_KEY set → Demeter's Blockfrost-compatible API.
//   • Both absent → the public Koios API, which is rate limited. Mesh's
//     builder evaluates scripts locally, so Koios needs no evaluator.
/**
 * Mesh's KoiosProvider answers an address lookup with [] on any error, a rate
 * limit included, which reads as an empty account. This one throws instead.
 */
export class StrictKoiosProvider extends KoiosProvider {
  // JSON.parse rounds an integer above 2^53, which changes a redeemer's amount. These stay exact as bigint.
  private readonly exactIntegers = (() => {
    const axios = (this as unknown as { _axiosInstance: { defaults: { transformResponse: (raw: unknown) => unknown } } })._axiosInstance;
    const exact = (raw: unknown): unknown => {
      if (typeof raw !== "string") return raw;
      try {
        return JSON.parse(raw, (_key, value: unknown, context?: { source?: string }) =>
          typeof value === "number" && !Number.isSafeInteger(value) && context?.source !== undefined && /^-?\d+$/.test(context.source)
            ? BigInt(context.source)
            : value,
        );
      } catch {
        return raw;
      }
    };
    axios.defaults.transformResponse = exact;
    return exact;
  })();

  override async fetchAddressUTxOs(address: string, asset?: string): Promise<UTxO[]> {
    const data = (await this.post("address_info", { _addresses: [address] })) as { utxo_set: unknown[] }[];
    // toUTxO is private in Mesh's typings, so it is reached through a cast.
    const convert = (this as unknown as { toUTxO(u: unknown, a: string): UTxO }).toUTxO.bind(this);
    const utxos = data.flatMap((info) => info.utxo_set).map((u) => convert(u, address));
    return asset === undefined ? utxos : utxos.filter((u) => u.output.amount.some((a: Asset) => a.unit === asset));
  }

  /**
   * Mesh throws the string "{}" on an unknown transaction. Koios answers that with 200 and an empty list, which is
   * the only not-found here. Any failure, a 404 included, becomes an Error, and so does a body that is not a list of transactions.
   */
  override async fetchUTxOs(hash: string, index?: number): Promise<UTxO[]> {
    let data: unknown;
    try {
      data = await this.post("tx_info", { _tx_hashes: [hash], _assets: true, _scripts: true, _bytecode: true });
    } catch (cause) {
      throw new Error(`Koios transaction lookup failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    }
    if (!Array.isArray(data)) throw new Error("Koios transaction lookup returned something other than a list");
    if (data.length === 0) return [];
    const first = data[0] as { outputs?: unknown } | null;
    if (typeof first !== "object" || first === null || !Array.isArray(first.outputs))
      throw new Error("Koios transaction lookup returned a record without outputs");
    const convert = (this as unknown as { toUTxO(u: unknown, a: string): UTxO }).toUTxO.bind(this);
    const utxos = (first.outputs as { payment_addr: { bech32: string } }[]).map((u) => convert(u, u.payment_addr.bech32));
    return index === undefined ? utxos : utxos.filter((u) => u.input.outputIndex === index);
  }
}

export type ChainProvider = BlockfrostProvider | KoiosProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; url: string }
  | { kind: "koios"; network: Network };

/** Pick the provider from the connection keys: a devnet, else Demeter, else public Koios. */
export function selectProvider(
  vars: Record<string, string | undefined>,
  network: Network,
): ProviderConfig {
  const indexerUrl = (vars.INDEXER_URL ?? "").trim();
  if (indexerUrl) {
    const adminUrl = (vars.YACI_ADMIN_URL ?? "").trim();
    return { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  }
  const apiKey = (vars.DEMETER_API_KEY ?? "").trim();
  return apiKey ? { kind: "blockfrost", url: demeterUrl(network, apiKey) } : { kind: "koios", network };
}

export interface AgentEnv {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
}

export type EnvResult =
  | { ok: true; env: AgentEnv }
  | { ok: false; missing: string[] };

/**
 * Load configuration from the environment. Reads the given dotenv files (the
 * shared `../.env` for CARDANO_NETWORK + the infrastructure connection details,
 * and the gitignored `.env.local` for secrets) without overriding anything
 * already set in `process.env`.
 *
 * Connecting to a local devnet (INDEXER_URL set): requires MNEMONIC.
 * Otherwise DEMETER_API_KEY is optional: blank, the public Koios API is used.
 * MNEMONIC is required unless a read-only caller passes `needMnemonic = false`. CARDANO_NETWORK is optional
 * (preview | preprod | mainnet, default preprod).
 */
export function loadEnv(
  envFiles = ["../.env", ".env.local", ".env"],
  needMnemonic = true,
): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const network = (process.env.CARDANO_NETWORK ?? "preprod") as Network;
  const mnemonicRaw = process.env.MNEMONIC ?? "";

  const missing: string[] = [];
  if (!(network in NETWORK_IDS))
    missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");

  const provider = selectProvider(process.env, network in NETWORK_IDS ? network : "preprod");

  // A signing wallet is needed in both modes.
  if (needMnemonic && !mnemonicRaw.trim()) missing.push("MNEMONIC");
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      mnemonic: mnemonicRaw.trim() === "" ? [] : mnemonicRaw.trim().split(/\s+/),
    },
  };
}

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    // Two-arg form wires up the faucet/topup admin API when available.
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  if (config.kind === "koios") return new StrictKoiosProvider(config.network === "mainnet" ? "api" : config.network);
  // A URL (not a project id) selects Mesh's custom-endpoint mode.
  return new BlockfrostProvider(config.url);
}

/**
 * Wire up a provider (Yaci devnet, Demeter or Koios, per the environment) and a
 * mnemonic-backed MeshWallet. The wallet is initialized and ready to use.
 */
export async function createWalletFromEnv(env: AgentEnv): Promise<{
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  // The wallet and the contracts share this one provider object on purpose:
  // MeshWallet reads its UTxOs through the provider's shared cache (kept for
  // 10 s), and a submit clears that cache, so the next build sees the UTxOs
  // the last one spent as gone.
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

/** Sends lovelace from a wallet to an address and returns the hash once the chain shows the output. */
export async function sendLovelace(
  provider: IFetcher,
  wallet: MeshWallet,
  to: string,
  lovelace: bigint,
): Promise<string> {
  const unsigned = await new Transaction({ initiator: wallet }).sendLovelace(to, lovelace.toString()).build();
  const hash = await wallet.submitTx(await wallet.signTx(unsigned));
  await waitForTx(provider, hash, to);
  return hash;
}

/**
 * On a local Yaci devnet, fund an address from the built-in faucet so a fresh
 * wallet has something to spend. No-op on Demeter and Koios (use a pre-funded wallet
 * there). Requires YACI_ADMIN_URL to have been published to ../.env by the
 * devnet's `just dev`.
 *
 * `ada` is the amount in **ADA** (Yaci's topup unit), not lovelace.
 */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
  retry: { attempts?: number; timeoutMs?: number; pauseMs?: number } = {},
): Promise<boolean> {
  if (!(provider instanceof YaciProvider)) return false;
  const { attempts = 5, timeoutMs = 30_000, pauseMs = 3_000 } = retry;
  // The faucet can hang, or answer "Topup failed" for a transaction it submitted anyway.
  // Each failure checks the balance first, so a landed topup is never paid twice.
  const lovelace = async () =>
    (await provider.fetchAddressUTxOs(address))
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === "lovelace")
      .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
  const before = await lovelace();
  const target = before + BigInt(ada) * 1_000_000n;
  for (let attempt = 1; ; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        provider.addressTopup(address, ada),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Topup timed out after ${String(timeoutMs)} ms`));
          }, timeoutMs);
        }),
      ]);
      return true;
    } catch (error) {
      if ((await lovelace()) >= target) return true;
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    } finally {
      clearTimeout(timer);
    }
  }
}
