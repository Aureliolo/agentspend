// The library's public API, as agreed with its builder. Remove this file once
// the package ships its own declarations.
declare module "agentspend-off-chain" {
  import type { IFetcher, ISubmitter, IWallet } from "@meshsdk/core";

  export type Hex = string;
  export type Provider = IFetcher & ISubmitter;
  export interface Invoice {
    account: Hex;
    supplier: Hex;
    nonce: bigint;
    payee: string;
    policy: Hex;
    asset: Hex;
    amount: bigint;
    due: number;
    reference: Hex;
  }
  export interface SignedInvoice {
    invoice: Invoice;
    signature: Hex;
  }
  export interface SupplierTerms {
    supplier: Hex;
    name?: string;
    maxPerInvoice: bigint;
    lastNonce: bigint;
  }
  export interface AccountRef {
    network: string;
    walletScriptHash: Hex;
    walletTokenName: Hex;
    walletAddress: string;
    mandateScriptHash: Hex;
    settings: { policyId: Hex; tokenName: Hex };
    owner: Hex;
    agent: Hex;
    scripts: Record<string, Hex>;
  }
  export interface AccountState {
    ref: AccountRef;
    balance: { unit: string; quantity: bigint }[];
    suppliers: SupplierTerms[];
    cosignAbove: bigint;
    adaPerOutput: bigint;
    periodCap: {
      periodMs: number;
      maxLovelace: bigint;
      spentThisPeriod: bigint;
      periodEnd: number;
    };
    feeCap: bigint;
    allowedAssets: string[];
    frozen: boolean;
  }
  export type CheckReason =
    | "unknown-supplier"
    | "bad-signature"
    | "wrong-account"
    | "replayed-nonce"
    | "expired"
    | "over-invoice-cap"
    | "needs-owner-cosign"
    | "over-period-cap"
    | "asset-not-allowed"
    | "frozen"
    | "insufficient-funds";
  export interface CheckResult {
    ok: boolean;
    perInvoice: { invoice: Invoice; ok: boolean; reasons: CheckReason[] }[];
  }
  export interface Payment {
    txHash: Hex;
    time: number;
    invoice: {
      supplier: Hex;
      nonce: bigint;
      payee: string;
      unit: string;
      amount: bigint;
    };
  }
  export interface OpenOptions {
    provider: Provider;
    ownerWallet: IWallet;
    agentKeyHash: Hex;
    suppliers: SupplierTerms[];
    cosignAbove: bigint;
    adaPerOutput: bigint;
    periodMs: number;
    periodMaxLovelace: bigint;
    feeCap: bigint;
    allowedAssets: string[];
    settings?: { policyId: Hex; tokenName: Hex };
    initialFunds?: { unit: string; quantity: bigint }[];
  }

  export function newSupplierKey(): { secretKey: Hex; publicKey: Hex };
  export function signInvoice(
    i: Invoice,
    supplierSecretKey: Hex,
  ): SignedInvoice;
  export function verifyInvoice(s: SignedInvoice): boolean;
  export class AgentSpend {
    static open(o: OpenOptions): Promise<{ txHashes: Hex[]; ref: AccountRef }>;
    static load(ref: AccountRef, provider: Provider): AgentSpend;
    state(): Promise<AccountState>;
    check(invoices: SignedInvoice[], at?: number): Promise<CheckResult>;
    pay(
      invoices: SignedInvoice[],
      agentWallet: IWallet,
      ownerWallet?: IWallet,
    ): Promise<Hex>;
    fund(
      assets: { unit: string; quantity: bigint }[],
      wallet: IWallet,
    ): Promise<Hex>;
    setSuppliers(
      suppliers: SupplierTerms[],
      cosignAbove: bigint,
      adaPerOutput: bigint,
      ownerWallet: IWallet,
    ): Promise<Hex>;
    freeze(ownerWallet: IWallet): Promise<Hex>;
    unfreeze(ownerWallet: IWallet): Promise<Hex>;
    history(): Promise<Payment[]>;
  }
}
