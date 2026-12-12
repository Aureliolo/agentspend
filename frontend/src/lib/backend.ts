import type { Signer, TxWallet } from "@meshsdk/core";
import type {
  AccountRef,
  AgentSpend,
  Hex,
  OpenOptions,
} from "agentspend-off-chain";

import type { Attempt } from "./attempts";

export type Account = Pick<
  AgentSpend,
  | "state"
  | "check"
  | "history"
  | "fund"
  | "setSuppliers"
  | "freeze"
  | "unfreeze"
  | "pay"
> & {
  /** Refused attempts a read-only view carries with it. */
  attempts?: () => Promise<Attempt[]>;
};

export type OpenParams = Omit<
  OpenOptions,
  "provider" | "ownerWallet" | "network"
>;

/** A CIP-30 wallet that builds, signs and co-signs. */
export type Wallet = TxWallet & Signer;

export const LIVE_NETWORK = "preprod";

/** The network name a demo account file carries, so live mode can recognise and refuse it. */
export const DEMO_NETWORK = "demo";

/** What the dashboard needs from the chain, so demo mode can stand in for it. */
export interface Backend {
  mode: "demo" | "live";
  /** A view of a saved snapshot that never signs. */
  readOnly?: boolean;
  /** When the snapshot of a read-only view was read from the chain, as an ISO time. */
  readAt?: string;
  /** When a demo backend was made, so rows older than it are its starting history. */
  createdAt?: number;
  /** A ready account for demo mode. */
  seed?: AccountRef;
  open: (
    params: OpenParams,
    ownerWallet: Wallet,
  ) => Promise<{ txHashes: Hex[]; ref: AccountRef }>;
  /** Puts the account's scripts into reference UTxOs where they are missing. */
  deploy: (
    ref: AccountRef,
    ownerWallet: Wallet,
  ) => Promise<{ txHashes: Hex[]; ref: AccountRef }>;
  load: (ref: AccountRef) => Account;
  /** Live mode only: true when the provider turns the key away, which Mesh reports as an empty read. */
  keyRefused?: () => Promise<boolean>;
}
