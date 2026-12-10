import { BlockfrostProvider } from "@meshsdk/core";
import { AgentSpend } from "agentspend-off-chain";
import { LIVE_NETWORK, type Backend } from "./backend";

export function createLiveBackend(blockfrostKey: string): Backend {
  const provider = new BlockfrostProvider(blockfrostKey);
  return {
    mode: "live",
    open: (params, ownerWallet) =>
      AgentSpend.open({
        ...params,
        provider,
        ownerWallet,
        network: LIVE_NETWORK,
      }),
    deploy: (ref, ownerWallet) => AgentSpend.deploy(ref, provider, ownerWallet),
    load: (ref) => AgentSpend.load(ref, provider),
  };
}
