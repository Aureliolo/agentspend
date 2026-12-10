// The off-chain library contract the agent codes against. The library is loaded at runtime
// (see lib.ts), so these types are the seam and the tests swap in a fake behind them.

export type Hex = string;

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
interface SupplierTerms {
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
  periodCap: { periodMs: number; maxLovelace: bigint; spentThisPeriod: bigint; periodEnd: number };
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
  invoice: { supplier: Hex; nonce: bigint; payee: string; unit: string; amount: bigint };
}

export interface AgentSpendApi {
  state(): Promise<AccountState>;
  check(invoices: SignedInvoice[], at?: number): Promise<CheckResult>;
  pay(invoices: SignedInvoice[], agentWallet: unknown, ownerWallet?: unknown): Promise<Hex>;
  history(): Promise<Payment[]>;
}

interface OpenOptions {
  provider: unknown;
  ownerWallet: unknown;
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

type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; url: string };

export interface ChainEnv {
  network: string;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
}

export interface Lib {
  encodeInvoice(i: Invoice): Hex;
  signInvoice(i: Invoice, supplierSecretKey: Hex): SignedInvoice;
  verifyInvoice(s: SignedInvoice): boolean;
  newSupplierKey(): { secretKey: Hex; publicKey: Hex };
  AgentSpend: {
    load(ref: AccountRef, provider: unknown): AgentSpendApi;
    open(o: OpenOptions): Promise<{ txHashes: Hex[]; ref: AccountRef }>;
  };
  createWalletFromEnv(env: ChainEnv): Promise<{ wallet: WalletLike; provider: unknown }>;
}

interface WalletLike {
  getChangeAddress(): Promise<string>;
}
