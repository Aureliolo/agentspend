import {
  assetAllowListScript,
  authorizationParts,
  feeCapScript,
  launchParts,
  lovelaceSpendingPeriodLimitScript,
  nftNameFromRef,
  plutusVersion,
  SETTINGS_TOKEN_NAME,
  settingsScript,
  settingsScriptAddress,
  slotStart,
  walletConfigToData,
  walletDatumToData,
  walletDepositRedeemer,
  walletMintRedeemer,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";
import {
  type Asset,
  type BuiltTx,
  CachedFetcher,
  certificate,
  deserializeAddress,
  deserializeDatum,
  serializeData,
  guard,
  mConStr0,
  mint,
  minCoin,
  type NetworkInput,
  output,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  serializePlutusScript,
  type Signer,
  spend,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import { findSettingsUtxo, inlineDatum, withoutDatumHash, type Provider } from "./blueprint.js";
import { checkInvoices, explainCheck } from "./check.js";
import { chainTime, coinsPerUtxoSize as fetchCoinsPerUtxoSize, resolveNetwork, txRecord, waitForTx, waitUntil, withScriptsFailed } from "./chain.js";
import { addressToData } from "@contracts-library/meshjs";
import { receiptData } from "./invoice.js";
import {
  decodeMandate,
  hashOf,
  type Json,
  manageRedeemer,
  type MandateState,
  mandateScript,
  type PeriodState,
  payRedeemer,
  type SpenderScripts,
  smartWalletScript,
  smartWalletScriptAddress,
  walletDatum,
} from "./mandate.js";
import {
  decodeSettings,
  launchSettings,
  ProtocolSettings,
  settingsParams,
  settingsRefFor,
  type SettingsDeployment,
} from "./settings.js";
import type {
  AccountRef,
  AccountState,
  CheckReason,
  CheckResult,
  Hex,
  Payment,
  ScriptRef,
  SignedInvoice,
  SupplierSetup,
  SupplierTerms,
} from "./types.js";

/** How long a pay transaction stays valid, within its period and every invoice's due date. */
const PAY_TTL_MS = 120_000;

/** The validator scripts failed. The reasons are AgentSpend's own off-chain check of the same rules, never the script's output. */
export class ValidatorRefusal extends Error {
  readonly reasons: CheckReason[];

  constructor(diagnosis: CheckResult, options: { cause: unknown }) {
    const lines = explainCheck(diagnosis);
    super(
      "script evaluation failed. " +
        (lines.length > 0
          ? `Off-chain diagnosis, from AgentSpend's own check of the same rules: ${lines.join(" ")}`
          : "AgentSpend's own off-chain check of the same rules finds none broken, so it cannot name the rule the validator refused."),
      options,
    );
    this.name = "ValidatorRefusal";
    this.reasons = [...new Set([...diagnosis.perInvoice.flatMap((p) => p.reasons), ...diagnosis.batch])];
  }
}

export interface PayOptions {
  /** Build as a malicious agent would, with no owner signer and no validity window cut to the due dates, so the validators decide. */
  unguarded?: boolean;
}

/** Per redeemer, above what an honest payment's scripts use. It sets the fee, so also the collateral a failed run costs. */
const FAILING_BUDGET = { mem: 1_200_000, steps: 500_000_000 };

const intOf = (j: Json | undefined) => BigInt(j?.int ?? 0);

/** Key order differs between providers' JSON, so datums are compared through a sorted form. */
const canonical = (j: unknown): string =>
  JSON.stringify(j, (_k, v: unknown) =>
    typeof v === "bigint" || typeof v === "number" ? String(v) : typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v,
  );

export interface OpenOptions {
  provider: Provider;
  ownerWallet: TxWallet;
  agentKeyHash: Hex;
  suppliers: SupplierSetup[];
  adaPerOutput: bigint;
  periodMs: number;
  periodMaxLovelace: bigint;
  feeCap: bigint;
  /** Units (policy id + hex name) that may leave besides ADA. */
  allowedAssets: string[];
  /** The freeze flag's Settings instance, when one exists. Launched when absent. */
  settings?: SettingsDeployment;
  initialFunds?: { unit: string; quantity: bigint }[];
  /** "preview", "preprod", "mainnet", or any other name for a local devnet. Defaults to the provider's. */
  network?: string;
}

const asAssets = (a: { unit: string; quantity: bigint }[]): Asset[] =>
  a.map((x) => ({ unit: x.unit, quantity: x.quantity.toString() }));

/** The ContractsLibrary asset list: each policy id once, with every asset name allowed under it. */
export function assetList(units: string[]): [string, string[]][] {
  const byPolicy = new Map<string, string[]>();
  for (const u of units) {
    const policy = u.slice(0, 56);
    byPolicy.set(policy, [...(byPolicy.get(policy) ?? []), u.slice(56)]);
  }
  return [...byPolicy];
}

/** Owner-facing supplier input to the stored terms: counters start at zero. */
const newTerms = (s: SupplierSetup): SupplierTerms => ({
  policy: "",
  asset: "",
  ...s,
  period: 0n,
  spentInPeriod: 0n,
  lastNonce: 0n,
});

const SCRIPT_NAMES = ["wallet", "mandate", "periodLimit", "feeCap", "assetAllow"] as const;

// Mesh providers throw the HTTP error as a JSON string, so a 404 is the only sign the transaction is unknown.
const isNotFound = (e: unknown): boolean => {
  try {
    return typeof e === "string" && (JSON.parse(e) as { status?: unknown }).status === 404;
  } catch {
    return false;
  }
};

/**
 * The scripts whose reference UTxO is not on chain. Only a definite "not found" counts: any other
 * lookup failure, a rate limit included, throws, since redeploying locks another reference UTxO for good.
 */
export async function missingScripts(ref: AccountRef, provider: Provider): Promise<ScriptName[]> {
  const missing: ScriptName[] = [];
  for (const name of SCRIPT_NAMES) {
    const known = ref.refScripts[name];
    const onChain =
      known === undefined
        ? []
        : await provider.fetchUTxOs(known.txHash, known.outputIndex).catch((e: unknown) => {
            if (isNotFound(e)) return [];
            throw new Error(`Could not check whether the ${name} reference script is on chain, nothing was deployed`, { cause: e });
          });
    if (onChain.length === 0) missing.push(name);
  }
  return missing;
}
type ScriptName = (typeof SCRIPT_NAMES)[number];

/** Total script bytes one deploy transaction carries, well under the 16,384-byte limit. */
const DEPLOY_BATCH_BYTES = 11_000;

/** A script that always fails, so a reference UTxO locked by it can never be spent. */
const LOCK_SCRIPT: PlutusScript = { code: "4401010061", version: plutusVersion };

const lockAddress = (networkId: 0 | 1) => serializePlutusScript(LOCK_SCRIPT, undefined, networkId).address as string;

const codeOf = (scripts: AccountRef["scripts"], name: string): string => {
  const code = scripts[name];
  if (code === undefined) throw new Error(`The account has no ${name} script`);
  return code;
};

/** A script held in a reference UTxO, as the builder takes it. */
const refInput = (ref: ScriptRef, script: PlutusScript) => ({
  reference: { txHash: ref.txHash, outputIndex: ref.outputIndex },
  scriptHash: hashOf(script),
  version: plutusVersion,
});

/** The wallet's entries with the same units added together. */
function addAssets(base: Asset[], extra: Asset[]): Asset[] {
  const sum = new Map<string, bigint>();
  for (const a of [...base, ...extra]) sum.set(a.unit, (sum.get(a.unit) ?? 0n) + BigInt(a.quantity));
  return [...sum].map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));
}

/**
 * Puts each script in a reference UTxO at an address nobody can spend from, in batches
 * that fit one transaction. `keep` is a UTxO the caller still needs and the batches never spend.
 */
async function deployScripts(o: {
  provider: Provider;
  builder: TxBuilder;
  ownerWallet: TxWallet;
  networkId: 0 | 1;
  scripts: Record<ScriptName, PlutusScript>;
  names: ScriptName[];
  keep?: { txHash: string; outputIndex: number };
}): Promise<{ refs: Partial<Record<ScriptName, ScriptRef>>; txHashes: Hex[] }> {
  const { changeAddress } = await o.builder.readPayer(o.ownerWallet);
  const size = (n: ScriptName) => o.scripts[n].code.length / 2;
  const batches: ScriptName[][] = [];
  for (const name of [...o.names].sort((x, y) => size(y) - size(x))) {
    const batch = batches.find((b) => b.reduce((sum, n) => sum + size(n), 0) + size(name) <= DEPLOY_BATCH_BYTES);
    if (batch === undefined) batches.push([name]);
    else batch.push(name);
  }
  const refs: Partial<Record<ScriptName, ScriptRef>> = {};
  const txHashes: Hex[] = [];
  const lock = lockAddress(o.networkId);
  const keep = o.keep;
  for (const batch of batches) {
    const built = await o.builder.build(
      batch.map((name) => output({ label: name, address: lock, value: {}, scriptRef: o.scripts[name] })),
      {
        payer: o.ownerWallet,
        canSelect: (u) => keep?.txHash !== u.txHash || keep.outputIndex !== u.outputIndex,
      },
    );
    await built.sign();
    await built.submit();
    await waitForTx(o.provider, built.txHash, changeAddress);
    txHashes.push(built.txHash);
    for (const name of batch) {
      const out = built.outputs.find((x) => x.label === name);
      if (out === undefined) throw new Error(`The deploy transaction has no output for ${name}`);
      refs[name] = { txHash: built.txHash, outputIndex: out.outputIndex };
    }
  }
  return { refs, txHashes };
}

function spendersFor(
  walletHash: string,
  walletTokenName: string,
  owner: string,
  freeze: { policyId: string; tokenName: string },
  caps: AccountRef["caps"],
): SpenderScripts {
  const wallet = { kind: "script", hash: walletHash } as const;
  return {
    mandate: mandateScript({
      walletHash,
      walletTokenName,
      owner,
      settingsPolicy: freeze.policyId,
      settingsTokenName: freeze.tokenName,
    }),
    periodLimit: lovelaceSpendingPeriodLimitScript({
      wallet,
      walletTokenName,
      interval: caps.periodMs,
      maxSpend: caps.periodMaxLovelace,
    }),
    feeCap: feeCapScript({ wallet, walletTokenName, maxFee: caps.feeCap }),
    assetAllow: assetAllowListScript({
      wallet,
      walletTokenName,
      allowed: assetList(caps.allowedAssets),
    }),
  };
}

const plutus = (code: string): PlutusScript => ({ code, version: plutusVersion });

function keyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");
  return pubKeyHash;
}

export class AgentSpend {
  private networkInput: Promise<NetworkInput> | undefined;
  private readonly spenders: SpenderScripts;
  private readonly walletScript: PlutusScript;
  private readonly configScript: PlutusScript;

  private constructor(
    readonly ref: AccountRef,
    private readonly provider: Provider,
  ) {
    const s = ref.scripts;
    this.spenders = {
      mandate: plutus(codeOf(s, "mandate")),
      periodLimit: plutus(codeOf(s, "periodLimit")),
      feeCap: plutus(codeOf(s, "feeCap")),
      assetAllow: plutus(codeOf(s, "assetAllow")),
    };
    this.walletScript = plutus(codeOf(s, "wallet"));
    this.configScript = plutus(codeOf(s, "configSettings"));
  }

  static load(ref: AccountRef, provider: Provider): AgentSpend {
    return new AgentSpend(ref, provider);
  }

  /** The applied script of each name. */
  private scriptOf(name: ScriptName): PlutusScript {
    return name === "wallet" ? this.walletScript : this.spenders[name];
  }

  /** The script as a reference UTxO, for a transaction that runs it. */
  private use(name: ScriptName) {
    const ref = this.ref.refScripts[name];
    if (ref === undefined) throw new Error(`No reference UTxO for the ${name} script, run deploy first`);
    return refInput(ref, this.scriptOf(name));
  }

  /**
   * Places the account's scripts in reference UTxOs when they are not on chain yet and
   * returns the updated ref. Every later transaction references them instead of carrying them.
   */
  static async deploy(
    ref: AccountRef,
    provider: Provider,
    ownerWallet: TxWallet,
  ): Promise<{ txHashes: Hex[]; ref: AccountRef }> {
    const networkId = ref.network === "mainnet" ? 1 : 0;
    const builder = new TxBuilder({ network: await resolveNetwork(ref.network, provider), provider });
    const scripts = Object.fromEntries(SCRIPT_NAMES.map((n) => [n, plutus(codeOf(ref.scripts, n))])) as Record<
      ScriptName,
      PlutusScript
    >;
    const missing = await missingScripts(ref, provider);
    if (missing.length === 0) return { txHashes: [], ref };
    const { refs, txHashes } = await deployScripts({
      provider,
      builder,
      ownerWallet,
      networkId,
      scripts,
      names: missing,
    });
    return { txHashes, ref: { ...ref, refScripts: { ...ref.refScripts, ...refs } } };
  }

  static async open(o: OpenOptions): Promise<{ txHashes: Hex[]; ref: AccountRef }> {
    const networkName = o.network ?? o.provider.network ?? "devnet";
    const networkId = networkName === "mainnet" ? 1 : 0;
    const network = await resolveNetwork(networkName, o.provider);
    const builder = new TxBuilder({ network, provider: o.provider });
    const txHashes: Hex[] = [];

    const send = async (built: BuiltTx, address: string) => {
      await built.sign();
      await built.submit();
      await waitForTx(o.provider, built.txHash, address);
      txHashes.push(built.txHash);
    };
    const payer = async () => {
      const { utxos, changeAddress } = await builder.readPayer(o.ownerWallet);
      const seed = utxos[0];
      if (seed === undefined) throw new Error("No UTxOs found in the owner wallet");
      return { seed, changeAddress, owner: keyHashOf(changeAddress) };
    };

    // The wallet's M-of-N config lives in its own Settings instance: the agent or the owner may sign.
    const first = await payer();
    const configDeployment: SettingsDeployment = {
      seedUtxo: { txHash: first.seed.txHash, outputIndex: first.seed.outputIndex },
      authKeyHash: first.owner,
      applyDelay: 0,
    };
    const configScript = settingsScript(settingsParams(configDeployment));
    await send(
      await builder.build(
        launchParts({
          script: configScript,
          seedUtxo: toMeshUtxo(first.seed),
          datum: {
            current: walletConfigToData({ members: [o.agentKeyHash, first.owner], threshold: 1 }),
            next: null,
            nextApply: null,
          },
          applyAuth: { kind: "key", hash: first.owner },
          networkId,
        }),
        { payer: o.ownerWallet },
      ),
      first.changeAddress,
    );

    let freezeSettings = o.settings;
    if (freezeSettings === undefined) {
      const launch = await launchSettings({ provider: o.provider, wallet: o.ownerWallet, network });
      await send(launch.built, first.changeAddress);
      freezeSettings = launch.deployment;
    }
    const freeze = settingsRefFor(freezeSettings, networkId);

    // A UTxO of its own as the mint seed, so the deploy transactions still have funds to spend.
    const prep = await payer();
    const seedTx = await builder.build([output({ label: "seed", address: prep.changeAddress, value: {} })], {
      payer: o.ownerWallet,
    });
    await send(seedTx, prep.changeAddress);
    const seed = seedTx.outputs.find((x) => x.label === "seed");
    if (seed === undefined) throw new Error("The seed transaction has no seed output");
    const mintPayer = { ...prep, seed };
    const walletTokenName = nftNameFromRef(mintPayer.seed);
    const configPolicy = resolveScriptHash(configScript.code, configScript.version);
    const walletScript = smartWalletScript({
      seedUtxo: { txHash: mintPayer.seed.txHash, outputIndex: mintPayer.seed.outputIndex },
      settingsPolicy: configPolicy,
      settingsTokenName: SETTINGS_TOKEN_NAME,
      walletTokenName,
      admin: { kind: "key", hash: mintPayer.owner },
    });
    const walletHash = hashOf(walletScript);
    const caps = {
      periodMs: o.periodMs,
      periodMaxLovelace: Number(o.periodMaxLovelace),
      feeCap: Number(o.feeCap),
      allowedAssets: o.allowedAssets,
    };
    const spenders = spendersFor(walletHash, walletTokenName, mintPayer.owner, freeze, caps);
    const walletAddress = smartWalletScriptAddress(walletScript, networkId);
    const scripts: Record<ScriptName, PlutusScript> = { wallet: walletScript, ...spenders };

    // The wallet policy is one-shot on the seed, so the deploy transactions must leave it unspent.
    const deployed = await deployScripts({
      provider: o.provider,
      builder,
      ownerWallet: o.ownerWallet,
      networkId,
      scripts,
      names: [...SCRIPT_NAMES],
      keep: mintPayer.seed,
    });
    txHashes.push(...deployed.txHashes);
    const refScripts = deployed.refs as Record<ScriptName, ScriptRef>;

    const datum = walletDatum(
      spenders,
      { suppliers: o.suppliers.map(newTerms), adaPerOutput: o.adaPerOutput, periodMs: o.periodMs },
      { period: 0, accSpend: 0 },
    );
    const admin = { kind: "key", hash: mintPayer.owner } as const;
    await send(
      await builder.build(
        [
          authorizationParts(admin, undefined),
          (["mandate", "periodLimit", "feeCap", "assetAllow"] as const).map((name) => {
            const script = spenders[name];
            return certificate.stakeRegistration({
              stake: { type: "SCRIPT", value: hashOf(script) },
              witness: {
                plutus: refInput(refScripts[name], script),
                redeemer: { data: mConStr0([]) },
              },
            });
          }),
          mint.plutus({
            script: refInput(refScripts.wallet, walletScript),
            redeemer: { data: (tx) => walletMintRedeemer(tx.output("wallet")) },
            assets: { [walletTokenName]: 1n },
          }),
          spend.pubKey({ utxo: toMeshUtxo(mintPayer.seed) }),
          // No lovelace given: the builder adds the output's min-UTxO.
          output({
            label: "wallet",
            address: walletAddress,
            value: { [walletHash + walletTokenName]: 1n },
            datum: { type: "inline", data: walletDatumToData(datum) },
          }),
        ],
        { payer: o.ownerWallet },
      ),
      mintPayer.changeAddress,
    );

    const ref: AccountRef = {
      network: networkName,
      walletScriptHash: walletHash,
      walletTokenName,
      walletAddress,
      mandateScriptHash: hashOf(spenders.mandate),
      settings: { policyId: freeze.policyId, tokenName: freeze.tokenName },
      owner: mintPayer.owner,
      agent: o.agentKeyHash,
      scripts: {
        wallet: walletScript.code,
        configSettings: configScript.code,
        mandate: spenders.mandate.code,
        periodLimit: spenders.periodLimit.code,
        feeCap: spenders.feeCap.code,
        assetAllow: spenders.assetAllow.code,
      },
      refScripts,
      freezeSettings,
      caps,
    };
    if (o.initialFunds !== undefined && o.initialFunds.length > 0) {
      txHashes.push(await AgentSpend.load(ref, o.provider).fund(o.initialFunds, o.ownerWallet));
    }
    return { txHashes, ref };
  }

  private network(): Promise<NetworkInput> {
    this.networkInput ??= resolveNetwork(this.ref.network, this.provider);
    return this.networkInput;
  }

  /** `evaluator: null` builds with the units the redeemers declare and no local run of the scripts. */
  private async builder(evaluator?: null): Promise<TxBuilder> {
    return new TxBuilder({ network: await this.network(), provider: this.provider, evaluator });
  }

  private get networkId(): 0 | 1 {
    return this.ref.network === "mainnet" ? 1 : 0;
  }

  /** The wallet UTxO with its datum decoded as the mandate and period states. */
  private async readWallet(): Promise<{ utxo: UTxO; mandate: MandateState; period: PeriodState }> {
    const unit = this.ref.walletScriptHash + this.ref.walletTokenName;
    const utxos = await this.provider.fetchAddressUTxOs(this.ref.walletAddress, unit);
    const found = utxos.find((u) => u.output.plutusData !== undefined);
    if (found === undefined) throw new Error(`The wallet ${unit} is not at ${this.ref.walletAddress}`);
    const utxo = withoutDatumHash(found);
    const datum = deserializeDatum<Json>(inlineDatum(utxo));
    const spender = (hash: string) => {
      const entry = datum.fields?.[0]?.map?.find((e) => e.k.bytes === hash);
      if (entry === undefined) throw new Error(`Spender ${hash} is not in the wallet datum`);
      return entry.v;
    };
    const p = spender(hashOf(this.spenders.periodLimit)).fields ?? [];
    return {
      utxo,
      mandate: decodeMandate(spender(this.ref.mandateScriptHash)),
      period: { period: Number(intOf(p[0])), accSpend: Number(intOf(p[1])) },
    };
  }

  private async freezeUtxo(): Promise<UTxO> {
    const settings = settingsRefFor(this.ref.freezeSettings, this.networkId);
    const utxo = await findSettingsUtxo(this.provider, settings);
    if (utxo === undefined) throw new Error(`Settings UTxO not found at ${settings.address}`);
    return utxo;
  }

  /** The wallet output that follows `utxo`, without its lovelace: the builder fills in the min-UTxO. */
  private walletOutput(value: Asset[], mandate: MandateState, period: PeriodState) {
    return output({
      label: "wallet",
      address: this.ref.walletAddress,
      value,
      datum: { type: "inline", data: walletDatumToData(walletDatum(this.spenders, mandate, period)) },
    });
  }

  async state(): Promise<AccountState> {
    const [{ utxo, mandate, period }, coinsPerUtxoSize, freezeUtxo] = await Promise.all([
      this.readWallet(),
      fetchCoinsPerUtxoSize(this.provider),
      this.freezeUtxo(),
    ]);
    const { caps } = this.ref;
    const periodEnd = (Math.floor(Date.now() / caps.periodMs) + 1) * caps.periodMs;
    const nft = this.ref.walletScriptHash + this.ref.walletTokenName;
    const walletMinLovelace = minCoin(
      this.walletOutput(
        utxo.output.amount.filter((a) => a.unit !== "lovelace"),
        mandate,
        period,
      ),
      { coinsPerUtxoSize },
    );
    return {
      ref: this.ref,
      balance: utxo.output.amount
        .filter((a) => a.unit !== nft)
        .map((a) => ({ unit: a.unit, quantity: BigInt(a.quantity) })),
      suppliers: mandate.suppliers,
      adaPerOutput: mandate.adaPerOutput,
      coinsPerUtxoSize,
      walletMinLovelace,
      periodCap: {
        periodMs: caps.periodMs,
        maxLovelace: BigInt(caps.periodMaxLovelace),
        spentThisPeriod: period.period === periodEnd ? BigInt(period.accSpend) : 0n,
        periodEnd,
      },
      feeCap: BigInt(caps.feeCap),
      allowedAssets: caps.allowedAssets,
      frozen: decodeSettings(inlineDatum(freezeUtxo)).state.paused,
    };
  }

  async check(invoices: SignedInvoice[], at = Date.now()): Promise<CheckResult> {
    return checkInvoices(await this.state(), invoices, at);
  }

  /**
   * Spend the wallet UTxO with every spender invoked. `pay` pays the invoices.
   * Without them it is an owner edit: the value stays and `mandate` is rewritten.
   */
  private async spendTx(p: {
    payer: TxWallet;
    signers: string[];
    mandate: MandateState;
    invoices: SignedInvoice[];
    redeemer: Parameters<typeof withdrawal.plutus>[0]["redeemer"]["data"];
    unguarded?: boolean;
    /** Skip local evaluation and declare fixed budgets, for a transaction the scripts are known to fail. */
    failing?: boolean;
  }): Promise<BuiltTx> {
    const builder = await this.builder(p.failing === true ? null : undefined);
    const { utxo, period } = await this.readWallet();
    const { caps } = this.ref;
    const [config, freeze, now, coinsPerUtxoSize] = await Promise.all([
      findSettingsUtxo(this.provider, {
        policyId: resolveScriptHash(this.configScript.code, this.configScript.version),
        tokenName: SETTINGS_TOKEN_NAME,
        address: settingsScriptAddress(this.configScript, this.networkId),
      }),
      this.freezeUtxo(),
      chainTime(this.provider),
      fetchCoinsPerUtxoSize(this.provider),
    ]);
    if (config === undefined) throw new Error("The wallet's config Settings UTxO was not found");

    // The period limit needs both bounds inside one fixed period. The mandate needs the upper one before every due date.
    const from = slotStart(builder, now);
    const periodEnd = (Math.floor(from / caps.periodMs) + 1) * caps.periodMs;
    const dueDates = p.unguarded === true ? [] : p.invoices.map((s) => s.invoice.due);
    const until = slotStart(builder, Math.min(from + PAY_TTL_MS, periodEnd, ...dueDates));
    if (until <= from) throw new Error("No validity window left in this period or before the due dates");

    const outflow = new Map<string, bigint>();
    const add = (unit: string, q: bigint) => outflow.set(unit, (outflow.get(unit) ?? 0n) + q);
    const payouts = p.invoices.map(({ invoice: i }) => {
      const unit = i.policy + i.asset;
      const lovelace = unit === "" ? i.amount : p.mandate.adaPerOutput;
      add("lovelace", lovelace);
      if (unit !== "") add(unit, i.amount);
      return output({
        address: i.payee,
        value: unit === "" ? { lovelace } : { lovelace, [unit]: i.amount },
        datum: { type: "inline", data: receiptData(i) },
      });
    });

    // Each paid supplier's counters move the way the validator advances them, in invoice order.
    const index = BigInt(Math.floor(from / p.mandate.periodMs));
    const terms = new Map(p.mandate.suppliers.map((s) => [s.supplier, { ...s }]));
    for (const { invoice: i } of p.invoices) {
      const t = terms.get(i.supplier);
      if (t === undefined) continue;
      t.spentInPeriod = (t.period === index ? t.spentInPeriod : 0n) + i.amount;
      t.period = index;
      t.lastNonce = i.nonce;
    }
    const mandate: MandateState = {
      ...p.mandate,
      suppliers: p.mandate.suppliers.map((s) => terms.get(s.supplier) ?? s),
    };
    const lovelaceOut = outflow.get("lovelace") ?? 0n;
    const nextPeriod: PeriodState = {
      period: periodEnd,
      accSpend: (period.period === periodEnd ? period.accSpend : 0) + Number(lovelaceOut),
    };
    const remaining = utxo.output.amount
      .map((a) => ({ unit: a.unit, quantity: BigInt(a.quantity) - (outflow.get(a.unit) ?? 0n) }))
      .filter((a) => a.quantity > 0n);
    const lovelaceLeft = remaining.find((a) => a.unit === "lovelace")?.quantity ?? 0n;
    const change = remaining.map((a) => ({ unit: a.unit, quantity: a.quantity.toString() }));
    // The wallet keeps its lovelace on its own: a continuation below min-UTxO would be topped up from the payer.
    const walletMin = minCoin(
      this.walletOutput(
        change.filter((a) => a.unit !== "lovelace"),
        mandate,
        nextPeriod,
      ),
      { coinsPerUtxoSize },
    );
    if (lovelaceLeft < walletMin) {
      throw new Error(`The wallet would keep ${lovelaceLeft.toString()} lovelace, less than the ${walletMin.toString()} its output needs`);
    }

    const invoke = (name: ScriptName) =>
      withdrawal.plutus({
        script: this.use(name),
        redeemer: { data: name === "mandate" ? p.redeemer : mConStr0([]), exUnits: p.failing === true ? FAILING_BUDGET : undefined },
        amount: 0n,
      });
    const parts: PartEntry[] = [
      p.signers.map((keyHash) => guard.pubKey({ keyHash })),
      (["mandate", "periodLimit", "feeCap", "assetAllow"] as const).map(invoke),
      validity({ from, until }),
      spend.plutus({
        utxo,
        script: this.use("wallet"),
        redeemer: { data: walletSpendRedeemer(), exUnits: p.failing === true ? FAILING_BUDGET : undefined },
      }),
      referenceInput({ utxo: config }),
      referenceInput({ utxo: freeze }),
      payouts,
      output({
        label: "wallet",
        address: utxo.output.address,
        value: change,
        datum: { type: "inline", data: walletDatumToData(walletDatum(this.spenders, mandate, nextPeriod)) },
      }),
    ];
    return builder.build(parts, { payer: p.payer });
  }

  private async buildPayTx(
    invoices: SignedInvoice[],
    agentWallet: TxWallet,
    unguarded = false,
  ): Promise<{ built: BuiltTx; needsOwner: boolean }> {
    const { mandate } = await this.readWallet();
    const needsOwner =
      !unguarded &&
      invoices.some(
        (s) => s.invoice.amount > (mandate.suppliers.find((t) => t.supplier === s.invoice.supplier)?.cosignAbove ?? 0n),
      );
    const signers = needsOwner ? [this.ref.agent, this.ref.owner] : [this.ref.agent];
    try {
      const built = await this.spendTx({
        payer: agentWallet,
        signers,
        mandate,
        invoices,
        redeemer: payRedeemer(invoices),
        unguarded,
      });
      return { built, needsOwner };
    } catch (e) {
      if (e instanceof Error && e.message.includes("script evaluation failed")) {
        throw new ValidatorRefusal(await this.check(invoices), { cause: e });
      }
      throw e;
    }
  }

  /** Builds without checking, so the chain's own verdict on a bad invoice can be seen. */
  async buildPay(
    invoices: SignedInvoice[],
    agentWallet: TxWallet,
    options: PayOptions = {},
  ): Promise<{ unsignedTx: Hex; needsOwner: boolean }> {
    const { built, needsOwner } = await this.buildPayTx(invoices, agentWallet, options.unguarded);
    return { unsignedTx: built.tx, needsOwner };
  }

  async pay(invoices: SignedInvoice[], agentWallet: TxWallet, ownerWallet?: Signer, options: PayOptions = {}): Promise<Hex> {
    const { built, needsOwner } = await this.buildPayTx(invoices, agentWallet, options.unguarded);
    await built.sign();
    if (needsOwner) {
      if (ownerWallet === undefined) throw new Error("An invoice above the cosign threshold needs the owner wallet");
      await built.sign({ signers: [ownerWallet] });
    }
    await built.submit();
    return built.txHash;
  }

  /**
   * Sends a payment the validators refuse with its script-validity flag false, so the ledger records
   * it and takes only the collateral. Refuses unless local evaluation fails: the node rejects a
   * false flag on scripts that pass.
   */
  async attempt(invoices: SignedInvoice[], agentWallet: TxWallet): Promise<{ txHash: Hex; refusal: ValidatorRefusal }> {
    const refusal = await this.buildPayTx(invoices, agentWallet, true).then(
      () => undefined,
      (e: unknown) => {
        if (e instanceof ValidatorRefusal) return e;
        throw e;
      },
    );
    if (refusal === undefined) throw new Error("The validators accept these invoices, so they are not sent with the validity flag false");
    const { mandate } = await this.readWallet();
    const built = await this.spendTx({
      payer: agentWallet,
      signers: [this.ref.agent],
      mandate,
      invoices,
      redeemer: payRedeemer(invoices),
      unguarded: true,
      failing: true,
    });
    await built.sign();
    if (built.signedTx === undefined) throw new Error("The attempt is missing a signature");
    await this.provider.submitTx(withScriptsFailed(built.signedTx));
    // A submit outside the builder leaves its cached UTxO reads stale, and the next attempt would reuse the spent collateral.
    CachedFetcher.wrap(this.provider).clearVolatile();
    return { txHash: built.txHash, refusal };
  }

  async fund(assets: { unit: string; quantity: bigint }[], wallet: TxWallet): Promise<Hex> {
    const builder = await this.builder();
    const { utxo, mandate, period } = await this.readWallet();
    const built = await builder.build(
      [
        spend.plutus({
          utxo,
          script: this.use("wallet"),
          redeemer: { data: (tx) => walletDepositRedeemer(tx.output("wallet")) },
        }),
        output({
          label: "wallet",
          address: utxo.output.address,
          value: addAssets(utxo.output.amount, asAssets(assets)),
          datum: { type: "inline", data: walletDatumToData(walletDatum(this.spenders, mandate, period)) },
        }),
      ],
      { payer: wallet },
    );
    await built.sign();
    await built.submit();
    await waitForTx(this.provider, built.txHash, this.ref.walletAddress);
    return built.txHash;
  }

  /**
   * Replaces the supplier terms. A supplier already on the account keeps its counters.
   * One left out is kept with its caps at 0, since the validator never lets a supplier go.
   */
  async setSuppliers(suppliers: SupplierSetup[], adaPerOutput: bigint, ownerWallet: TxWallet): Promise<Hex> {
    const { mandate } = await this.readWallet();
    const given = new Set(suppliers.map((s) => s.supplier));
    const kept = (s: SupplierTerms): SupplierTerms =>
      given.has(s.supplier) ? s : { ...s, maxPerInvoice: 0n, cosignAbove: 0n, maxPerPeriod: 0n };
    const next: MandateState = {
      ...mandate,
      adaPerOutput,
      suppliers: [
        ...mandate.suppliers.map((old) => {
          const set = suppliers.find((s) => s.supplier === old.supplier);
          return set === undefined ? kept(old) : { ...old, ...newTerms(set), period: old.period, spentInPeriod: old.spentInPeriod, lastNonce: old.lastNonce };
        }),
        ...suppliers.filter((s) => !mandate.suppliers.some((old) => old.supplier === s.supplier)).map(newTerms),
      ],
    };
    const built = await this.spendTx({
      payer: ownerWallet,
      signers: [this.ref.owner],
      mandate: next,
      invoices: [],
      redeemer: manageRedeemer(),
    });
    await built.sign();
    await built.submit();
    await waitForTx(this.provider, built.txHash, this.ref.walletAddress);
    return built.txHash;
  }

  private async setFrozen(frozen: boolean, ownerWallet: TxWallet): Promise<Hex> {
    const settings = new ProtocolSettings({
      provider: this.provider,
      wallet: ownerWallet,
      network: await this.network(),
      deployment: this.ref.freezeSettings,
    });
    const address = await (await this.builder()).readPayer(ownerWallet).then((r) => r.changeAddress);
    const proposal = await settings.proposePaused(frozen);
    await proposal.built.sign();
    await proposal.built.submit();
    await waitForTx(this.provider, proposal.built.txHash, address);
    await waitUntil(this.provider, proposal.applyAfter);
    const apply = await settings.apply();
    await apply.sign();
    await apply.submit();
    return apply.txHash;
  }

  freeze(ownerWallet: TxWallet): Promise<Hex> {
    return this.setFrozen(true, ownerWallet);
  }

  unfreeze(ownerWallet: TxWallet): Promise<Hex> {
    return this.setFrozen(false, ownerWallet);
  }

  /**
   * Walks the wallet's chain of transactions back from its current UTxO and reads the receipts it paid.
   * A receipt counts only when the transaction's mandate Pay redeemer holds the same invoice. Others are dropped.
   */
  async history(): Promise<Payment[]> {
    const nft = this.ref.walletScriptHash + this.ref.walletTokenName;
    const payments: Payment[] = [];
    let hash: string | undefined = (await this.readWallet()).utxo.input.txHash;
    while (hash !== undefined) {
      const tx = await txRecord(this.provider, hash);
      const paid = tx.redeemers
        .filter((r) => r.scriptHash === this.ref.mandateScriptHash)
        .flatMap((r) => (Number(r.data.constructor) === 0 ? (r.data.fields?.[0]?.list ?? []) : []))
        .map((s) => s.fields?.[0]?.fields ?? []);
      // Outputs carrying one receipt datum to one payee are one payment, however many there are.
      const received = new Map<string, { supplier: string; nonce: bigint; payee: string; unit: string; quantity: bigint }>();
      for (const out of tx.outputs) {
        if (out.output.plutusData === undefined || out.output.address === this.ref.walletAddress) continue;
        const f = deserializeDatum<Json>(out.output.plutusData).fields ?? [];
        if (f.length !== 3 || f[0]?.bytes !== nft) continue;
        const asset = out.output.amount.find((a) => a.unit !== "lovelace") ?? out.output.amount[0];
        const unit = asset?.unit === "lovelace" ? "" : (asset?.unit ?? "");
        const key = [f[1]?.bytes, intOf(f[2]), out.output.address, unit].join("|");
        const seen = received.get(key);
        const quantity = BigInt(asset?.quantity ?? 0);
        if (seen) seen.quantity += quantity;
        else received.set(key, { supplier: f[1]?.bytes ?? "", nonce: intOf(f[2]), payee: out.output.address, unit, quantity });
      }
      for (const r of received.values()) {
        const payee = canonical(deserializeDatum<Json>(serializeData(addressToData(r.payee), "Mesh")));
        const named = paid.find(
          (i) =>
            i[0]?.bytes === nft &&
            i[1]?.bytes === r.supplier &&
            intOf(i[2]) === r.nonce &&
            canonical(i[3]) === payee &&
            (i[4]?.bytes ?? "") + (i[5]?.bytes ?? "") === r.unit &&
            r.quantity >= intOf(i[6]),
        );
        if (named === undefined) continue;
        payments.push({
          txHash: hash,
          time: tx.time,
          invoice: { supplier: r.supplier, nonce: r.nonce, payee: r.payee, unit: r.unit, amount: intOf(named[6]) },
        });
      }
      hash = tx.inputs.find((i) => i.units.includes(nft))?.txHash;
    }
    return payments.reverse();
  }
}

