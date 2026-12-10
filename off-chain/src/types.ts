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

export interface SupplierTerms {
  /** Ed25519 verification key */
  supplier: Hex;
  /** Off-chain label only */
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
  /** The freeze flag's Settings NFT. */
  settings: { policyId: Hex; tokenName: Hex };
  owner: Hex;
  agent: Hex;
  /** Applied script CBORs needed to rebuild transactions. */
  scripts: Record<string, Hex>;
  /** What the freeze flag's Settings instance is derived from. */
  freezeSettings: SettingsDeployment;
  /** Script parameters of the library spenders, which the datum does not carry. */
  caps: { periodMs: number; periodMaxLovelace: number; feeCap: number; allowedAssets: string[] };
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

import type { SettingsDeployment } from "./settings.js";
