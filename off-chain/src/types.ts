export type Hex = string;

export interface Invoice {
  account: Hex;
  supplier: Hex;
  nonce: bigint;
  /** bech32 */
  payee: string;
  policy: Hex;
  asset: Hex;
  amount: bigint;
  /** POSIX ms */
  due: number;
  reference: Hex;
}

export interface SignedInvoice {
  invoice: Invoice;
  signature: Hex;
}

/** What one supplier may invoice. Every amount is in the supplier's one asset (empty policy: ADA). */
export interface SupplierTerms {
  /** Ed25519 verification key */
  supplier: Hex;
  /** Off-chain label only */
  name?: string;
  policy: Hex;
  asset: Hex;
  maxPerInvoice: bigint;
  /** An invoice above this needs the owner's signature. */
  cosignAbove: bigint;
  maxPerPeriod: bigint;
  /** Index of the period spentInPeriod counts. */
  period: bigint;
  spentInPeriod: bigint;
  lastNonce: bigint;
}

/** A supplier as the owner sets it: the counters start at zero and an existing supplier keeps its own. */
export type SupplierSetup = Pick<SupplierTerms, "supplier" | "maxPerInvoice" | "cosignAbove" | "maxPerPeriod"> &
  Partial<Pick<SupplierTerms, "name" | "policy" | "asset">>;

/** A script placed in a reference UTxO. */
export interface ScriptRef {
  txHash: Hex;
  outputIndex: number;
}

export interface AccountRef {
  network: string;
  walletScriptHash: Hex;
  walletTokenName: Hex;
  walletAddress: string;
  mandateScriptHash: Hex;
  /** The freeze flag's Settings NFT. */
  settings: { policyId: Hex; tokenName: Hex };
  owner: Hex;
  agent: Hex;
  /** Applied script CBORs, which deploy places in reference UTxOs. */
  scripts: Record<string, Hex>;
  /** The reference UTxO of each applied script, by the same names as scripts. */
  refScripts: Record<string, ScriptRef>;
  /** What the freeze flag's Settings instance is derived from. */
  freezeSettings: SettingsDeployment;
  /** Script parameters of the ContractsLibrary spenders, which the datum does not carry. */
  caps: { periodMs: number; periodMaxLovelace: number; feeCap: number; allowedAssets: string[] };
}

export interface AccountState {
  ref: AccountRef;
  balance: { unit: string; quantity: bigint }[];
  suppliers: SupplierTerms[];
  adaPerOutput: bigint;
  /** Chain parameter the min-UTxO rules use. */
  coinsPerUtxoSize: number;
  /** Least lovelace the wallet output must keep, with its current datum and tokens. */
  walletMinLovelace: bigint;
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
  | "invalid-amount"
  | "wrong-asset"
  | "over-supplier-period-cap"
  | "over-period-cap"
  | "below-min-utxo"
  | "wallet-below-min-utxo"
  | "asset-not-allowed"
  | "frozen"
  | "insufficient-funds";

export interface CheckResult {
  ok: boolean;
  /** Each invoice's own reasons, as if it were paid alone. */
  perInvoice: { invoice: Invoice; ok: boolean; reasons: CheckReason[] }[];
  /** Reasons only the invoices that pass alone raise together, such as a cap or the balance. */
  batch: CheckReason[];
}

export interface Payment {
  txHash: Hex;
  time: number;
  invoice: { supplier: Hex; nonce: bigint; payee: string; unit: string; amount: bigint };
}

import type { SettingsDeployment } from "./settings.js";
