import type {
  AccountRef,
  AgentSpend,
  OpenOptions,
  Hex,
  SignedInvoice,
  Invoice,
} from "agentspend-off-chain";
import type { IWallet } from "@meshsdk/core";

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
>;

export type OpenParams = Omit<OpenOptions, "provider" | "ownerWallet">;

/** What the dashboard needs from the off-chain library, so demo mode can stand in for it. */
export interface Backend {
  mode: "demo" | "live";
  /** A ready account for demo mode. */
  seed?: AccountRef;
  newSupplierKey: () => { secretKey: Hex; publicKey: Hex };
  signInvoice: (i: Invoice, secretKey: Hex) => SignedInvoice;
  open: (
    params: OpenParams,
    ownerWallet: IWallet,
  ) => Promise<{ ref: AccountRef }>;
  load: (ref: AccountRef) => Account;
}
