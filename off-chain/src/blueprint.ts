import type { IFetcher, ISubmitter, UTxO } from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

export interface Blueprint {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
}

/** Reads the chain and submits. Give a MeshWallet the same provider object, since its UTxO cache is cleared on submit. */
export type Provider = IFetcher & ISubmitter;

/** The settings NFT and the address of the UTxO holding it. */
export interface SettingsRef {
  policyId: string;
  tokenName: string;
  address: string;
}

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

// Aiken prefixes titles with the module name, so match on the "<validator>.<purpose>" suffix.
export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return validator.compiledCode;
}

/** Compiled code of the invoice_mandate validator from the bundled blueprint. */
export function mandateCode(): string {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Run the on-chain build, then the off-chain build.",
    );
  }
  return findValidator(bundledBlueprint, "invoice_mandate.withdraw");
}

/** The UTxO holding the settings NFT, or undefined if it is not on chain. */
export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(settings.address, settings.policyId + settings.tokenName);
  return utxos.find((u) => u.output.plutusData !== undefined);
}
