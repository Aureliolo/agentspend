import { BlockfrostProvider, type IWallet } from "@meshsdk/core";
import { AgentSpend, newSupplierKey, signInvoice } from "agentspend-off-chain";
import type { Backend } from "./backend";

export function createLiveBackend(blockfrostKey: string): Backend {
  const provider = new BlockfrostProvider(blockfrostKey);
  return {
    mode: "live",
    newSupplierKey,
    signInvoice,
    open: (params, ownerWallet: IWallet) =>
      AgentSpend.open({ ...params, provider, ownerWallet }),
    load: (ref) => AgentSpend.load(ref, provider),
  };
}
