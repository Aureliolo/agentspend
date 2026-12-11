import { BlockfrostProvider } from "@meshsdk/core";
import { AgentSpend } from "agentspend-off-chain";
import account from "../../../deployments/preprod/agentspend-live.json?raw";
import { LIVE_NETWORK, type Backend } from "./backend";
import { parseAccountRef } from "./ref";

export interface ProviderKeys {
  blockfrost?: string | undefined;
  demeter?: string | undefined;
}

/** A Blockfrost project id wins over a Demeter key, which Mesh reaches by its Blockfrost-compatible URL. */
export function providerEndpoint({
  blockfrost,
  demeter,
}: ProviderKeys): string | undefined {
  const project = blockfrost?.trim();
  if (project) return project;
  const key = demeter?.trim();
  return key
    ? `https://${key}.cardano-${LIVE_NETWORK}.blockfrost-m1.demeter.run/api/v0`
    : undefined;
}

export function createLiveBackend(keys: ProviderKeys): Backend {
  const endpoint = providerEndpoint(keys);
  if (!endpoint) throw new Error("Live mode needs a provider key");
  const provider = new BlockfrostProvider(endpoint);
  return {
    mode: "live",
    // The committed account opens read-only, so no file is needed to look around.
    seed: parseAccountRef(account),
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
