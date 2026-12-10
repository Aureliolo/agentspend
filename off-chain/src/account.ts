import {
  assetAllowListScript,
  feeCapScript,
  invokeWithdrawalScript,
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
  walletDepositParts,
  walletMintParts,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";
import {
  type Asset,
  type BuiltTx,
  deserializeAddress,
  deserializeDatum,
  guard,
  type NetworkInput,
  output,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  type Signer,
  spend,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import { findSettingsUtxo, type Provider } from "./blueprint.js";
import { checkInvoices } from "./check.js";
import { chainTime, resolveNetwork, waitForTx, waitUntil } from "./chain.js";
import { receiptData } from "./invoice.js";
import {
  hashOf,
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
  CheckResult,
  Hex,
  Payment,
  SignedInvoice,
  SupplierTerms,
} from "./types.js";

/** How long a pay transaction stays valid, within its period and every invoice's due date. */
const PAY_TTL_MS = 600_000;

interface Json {
  constructor?: number | bigint;
  fields?: Json[];
  int?: number | bigint;
  bytes?: string;
  map?: { k: Json; v: Json }[];
}
const intOf = (j: Json | undefined) => BigInt(j?.int ?? 0);

export interface OpenOptions {
  provider: Provider;
  ownerWallet: TxWallet;
  agentKeyHash: Hex;
  suppliers: SupplierTerms[];
  cosignAbove: bigint;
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

/** The library's asset list: policy id with the one asset name allowed under it. */
const assetList = (units: string[]): [string, string[]][] =>
  units.map((u) => [u.slice(0, 56), [u.slice(56)]]);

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
      mandate: plutus(s.mandate!),
      periodLimit: plutus(s.periodLimit!),
      feeCap: plutus(s.feeCap!),
      assetAllow: plutus(s.assetAllow!),
    };
    this.walletScript = plutus(s.wallet!);
    this.configScript = plutus(s.configSettings!);
  }

  static load(ref: AccountRef, provider: Provider): AgentSpend {
    return new AgentSpend(ref, provider);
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

    const mint = await payer();
    const walletTokenName = nftNameFromRef(mint.seed);
    const configPolicy = resolveScriptHash(configScript.code, configScript.version);
    const walletScript = smartWalletScript({
      seedUtxo: { txHash: mint.seed.txHash, outputIndex: mint.seed.outputIndex },
      settingsPolicy: configPolicy,
      settingsTokenName: SETTINGS_TOKEN_NAME,
      walletTokenName,
      admin: { kind: "key", hash: mint.owner },
    });
    const walletHash = hashOf(walletScript);
    const caps = {
      periodMs: o.periodMs,
      periodMaxLovelace: Number(o.periodMaxLovelace),
      feeCap: Number(o.feeCap),
      allowedAssets: o.allowedAssets,
    };
    const spenders = spendersFor(walletHash, walletTokenName, mint.owner, freeze, caps);
    const walletAddress = smartWalletScriptAddress(walletScript, networkId);
    await send(
      await builder.build(
        walletMintParts({
          script: walletScript,
          walletTokenName,
          seedUtxo: toMeshUtxo(mint.seed),
          datum: walletDatum(
            spenders,
            { suppliers: o.suppliers, cosignAbove: o.cosignAbove, adaPerOutput: o.adaPerOutput },
            { period: 0, accSpend: 0 },
          ),
          admin: { kind: "key", hash: mint.owner },
          registerScripts: Object.values(spenders),
          networkId: networkId === 1 ? 1 : 0,
        }),
        { payer: o.ownerWallet },
      ),
      mint.changeAddress,
    );

    const ref: AccountRef = {
      network: networkName,
      walletScriptHash: walletHash,
      walletTokenName,
      walletAddress,
      mandateScriptHash: hashOf(spenders.mandate),
      settings: { policyId: freeze.policyId, tokenName: freeze.tokenName },
      owner: mint.owner,
      agent: o.agentKeyHash,
      scripts: {
        wallet: walletScript.code,
        configSettings: configScript.code,
        mandate: spenders.mandate.code,
        periodLimit: spenders.periodLimit.code,
        feeCap: spenders.feeCap.code,
        assetAllow: spenders.assetAllow.code,
      },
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

  private async builder(): Promise<TxBuilder> {
    return new TxBuilder({ network: await this.network(), provider: this.provider });
  }

  private get networkId(): 0 | 1 {
    return this.ref.network === "mainnet" ? 1 : 0;
  }

  /** The wallet UTxO with its datum decoded as the mandate and period states. */
  private async readWallet(): Promise<{ utxo: UTxO; mandate: MandateState; period: PeriodState }> {
    const unit = this.ref.walletScriptHash + this.ref.walletTokenName;
    const utxos = await this.provider.fetchAddressUTxOs(this.ref.walletAddress, unit);
    const utxo = utxos.find((u) => u.output.plutusData !== undefined);
    if (utxo === undefined) throw new Error(`The wallet ${unit} is not at ${this.ref.walletAddress}`);
    const datum = deserializeDatum<Json>(utxo.output.plutusData!);
    const spender = (hash: string) => {
      const entry = datum.fields?.[0]?.map?.find((e) => e.k.bytes === hash);
      if (entry === undefined) throw new Error(`Spender ${hash} is not in the wallet datum`);
      return entry.v;
    };
    const m = spender(this.ref.mandateScriptHash).fields ?? [];
    const p = spender(hashOf(this.spenders.periodLimit)).fields ?? [];
    return {
      utxo,
      mandate: {
        suppliers: (m[0]?.map ?? []).map((e) => ({
          supplier: e.k.bytes ?? "",
          maxPerInvoice: intOf(e.v.fields?.[0]),
          lastNonce: intOf(e.v.fields?.[1]),
        })),
        cosignAbove: intOf(m[1]),
        adaPerOutput: intOf(m[2]),
      },
      period: { period: Number(intOf(p[0])), accSpend: Number(intOf(p[1])) },
    };
  }

  private async freezeUtxo(): Promise<UTxO> {
    const settings = settingsRefFor(this.ref.freezeSettings, this.networkId);
    const utxo = await findSettingsUtxo(this.provider, settings);
    if (utxo === undefined) throw new Error(`Settings UTxO not found at ${settings.address}`);
    return utxo;
  }

  async state(): Promise<AccountState> {
    const { utxo, mandate, period } = await this.readWallet();
    const { caps } = this.ref;
    const periodEnd = (Math.floor(Date.now() / caps.periodMs) + 1) * caps.periodMs;
    const nft = this.ref.walletScriptHash + this.ref.walletTokenName;
    return {
      ref: this.ref,
      balance: utxo.output.amount
        .filter((a) => a.unit !== nft)
        .map((a) => ({ unit: a.unit, quantity: BigInt(a.quantity) })),
      suppliers: mandate.suppliers,
      cosignAbove: mandate.cosignAbove,
      adaPerOutput: mandate.adaPerOutput,
      periodCap: {
        periodMs: caps.periodMs,
        maxLovelace: BigInt(caps.periodMaxLovelace),
        spentThisPeriod: period.period === periodEnd ? BigInt(period.accSpend) : 0n,
        periodEnd,
      },
      feeCap: BigInt(caps.feeCap),
      allowedAssets: caps.allowedAssets,
      frozen: decodeSettings((await this.freezeUtxo()).output.plutusData!).state.paused,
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
  }): Promise<BuiltTx> {
    const builder = await this.builder();
    const { utxo, period } = await this.readWallet();
    const { caps } = this.ref;
    const [config, freeze, now] = await Promise.all([
      findSettingsUtxo(this.provider, {
        policyId: resolveScriptHash(this.configScript.code, this.configScript.version),
        tokenName: SETTINGS_TOKEN_NAME,
        address: settingsScriptAddress(this.configScript, this.networkId),
      }),
      this.freezeUtxo(),
      chainTime(this.provider),
    ]);
    if (config === undefined) throw new Error("The wallet's config Settings UTxO was not found");

    // The period limit needs both bounds inside one fixed period. The mandate needs the upper one before every due date.
    const from = slotStart(builder, now);
    const periodEnd = (Math.floor(from / caps.periodMs) + 1) * caps.periodMs;
    const until = slotStart(
      builder,
      Math.min(from + PAY_TTL_MS, periodEnd, ...p.invoices.map((s) => s.invoice.due)),
    );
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

    const nonces = new Map(p.mandate.suppliers.map((s) => [s.supplier, s.lastNonce]));
    for (const { invoice: i } of p.invoices) {
      if (i.nonce > (nonces.get(i.supplier) ?? 0n)) nonces.set(i.supplier, i.nonce);
    }
    const mandate: MandateState = {
      ...p.mandate,
      suppliers: p.mandate.suppliers.map((s) => ({ ...s, lastNonce: nonces.get(s.supplier) ?? s.lastNonce })),
    };
    const lovelaceOut = outflow.get("lovelace") ?? 0n;
    const nextPeriod: PeriodState = {
      period: periodEnd,
      accSpend: (period.period === periodEnd ? period.accSpend : 0) + Number(lovelaceOut),
    };
    const change = utxo.output.amount
      .map((a) => ({ unit: a.unit, quantity: (BigInt(a.quantity) - (outflow.get(a.unit) ?? 0n)).toString() }))
      .filter((a) => BigInt(a.quantity) > 0n);

    const parts: PartEntry[] = [
      p.signers.map((keyHash) => guard.pubKey({ keyHash })),
      withdrawal.plutus({ script: this.spenders.mandate, redeemer: { data: p.redeemer }, amount: 0n }),
      [this.spenders.periodLimit, this.spenders.feeCap, this.spenders.assetAllow].map(invokeWithdrawalScript),
      validity({ from, until }),
      spend.plutus({ utxo, script: this.walletScript, redeemer: { data: walletSpendRedeemer() } }),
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
  ): Promise<{ built: BuiltTx; needsOwner: boolean }> {
    const { mandate } = await this.readWallet();
    const needsOwner = invoices.some((s) => s.invoice.amount > mandate.cosignAbove);
    const signers = needsOwner ? [this.ref.agent, this.ref.owner] : [this.ref.agent];
    const built = await this.spendTx({
      payer: agentWallet,
      signers,
      mandate,
      invoices,
      redeemer: payRedeemer(invoices),
    });
    return { built, needsOwner };
  }

  /** Builds without checking, so the chain's own verdict on a bad invoice can be seen. */
  async buildPay(
    invoices: SignedInvoice[],
    agentWallet: TxWallet,
  ): Promise<{ unsignedTx: Hex; needsOwner: boolean }> {
    const { built, needsOwner } = await this.buildPayTx(invoices, agentWallet);
    return { unsignedTx: built.tx, needsOwner };
  }

  async pay(invoices: SignedInvoice[], agentWallet: TxWallet, ownerWallet?: Signer): Promise<Hex> {
    const { built, needsOwner } = await this.buildPayTx(invoices, agentWallet);
    await built.sign();
    if (needsOwner) {
      if (ownerWallet === undefined) throw new Error("An invoice above the cosign threshold needs the owner wallet");
      await built.sign({ signers: [ownerWallet] });
    }
    await built.submit();
    return built.txHash;
  }

  async fund(assets: { unit: string; quantity: bigint }[], wallet: TxWallet): Promise<Hex> {
    const builder = await this.builder();
    const { utxo, mandate, period } = await this.readWallet();
    const built = await builder.build(
      walletDepositParts({
        script: this.walletScript,
        walletUtxo: utxo,
        datum: walletDatum(this.spenders, mandate, period),
        deposit: asAssets(assets),
      }),
      { payer: wallet },
    );
    await built.sign();
    await built.submit();
    return built.txHash;
  }

  async setSuppliers(
    suppliers: SupplierTerms[],
    cosignAbove: bigint,
    adaPerOutput: bigint,
    ownerWallet: TxWallet,
  ): Promise<Hex> {
    const built = await this.spendTx({
      payer: ownerWallet,
      signers: [this.ref.owner],
      mandate: { suppliers, cosignAbove, adaPerOutput },
      invoices: [],
      redeemer: manageRedeemer(),
    });
    await built.sign();
    await built.submit();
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

  /** Walks the wallet's chain of transactions back from its current UTxO and reads the receipts it paid. */
  async history(): Promise<Payment[]> {
    const nft = this.ref.walletScriptHash + this.ref.walletTokenName;
    const payments: Payment[] = [];
    let hash: string | undefined = (await this.readWallet()).utxo.input.txHash;
    while (hash !== undefined) {
      const tx = await this.provider.fetchTxInfo(hash);
      for (const out of tx.outputs) {
        if (out.output.plutusData === undefined || out.output.address === this.ref.walletAddress) continue;
        const f = deserializeDatum<Json>(out.output.plutusData).fields ?? [];
        if (f.length !== 3 || f[0]?.bytes !== this.ref.walletTokenName) continue;
        const asset = out.output.amount.find((a) => a.unit !== "lovelace") ?? out.output.amount[0];
        payments.push({
          txHash: tx.hash,
          time: (tx.blockTime ?? 0) * 1000,
          invoice: {
            supplier: f[1]?.bytes ?? "",
            nonce: intOf(f[2]),
            payee: out.output.address,
            unit: asset?.unit === "lovelace" ? "" : (asset?.unit ?? ""),
            amount: BigInt(asset?.quantity ?? 0),
          },
        });
      }
      hash = tx.inputs.find((i) => i.output.amount.some((a) => a.unit === nft))?.input.txHash;
    }
    return payments.reverse();
  }
}

