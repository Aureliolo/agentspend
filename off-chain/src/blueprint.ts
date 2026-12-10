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

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

// Aiken prefixes titles with the module name, so match on the "<validator>.<purpose>" suffix.
function findValidator(blueprint: Blueprint, suffix: string): string {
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
  const utxo = utxos.find((u) => u.output.plutusData !== undefined);
  return utxo === undefined ? undefined : withoutDatumHash(utxo);
}

/** Yaci reports a datum hash that does not match the CBOR it returns, and Mesh refuses to spend such a UTxO. */
export function withoutDatumHash(utxo: UTxO): UTxO {
  return { ...utxo, output: { ...utxo.output, dataHash: undefined } };
}

/** The inline datum of a UTxO that must carry one. */
export function inlineDatum(utxo: UTxO): string {
  const datum = utxo.output.plutusData;
  if (datum === undefined) throw new Error(`The UTxO ${utxo.input.txHash} has no inline datum`);
  return datum;
}
