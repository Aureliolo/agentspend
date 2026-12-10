import {
  credentialToData,
  plutusVersion,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  type DelegatedScript,
  type WalletDatum,
} from "@contracts-library/meshjs";
import {
  applyParamsToScript,
  type Data,
  mConStr0,
  mConStr1,
  type PlutusScript,
  resolveScriptHash,
} from "@meshsdk/core";

import { mandateCode } from "./blueprint.js";
import { signedInvoiceData } from "./invoice.js";
import type { SignedInvoice, SupplierTerms } from "./types.js";

export interface MandateState {
  suppliers: SupplierTerms[];
  cosignAbove: bigint;
  adaPerOutput: bigint;
}

export interface PeriodState { period: number; accSpend: number }

/** The four spenders a wallet delegates to, with the datum each carries. */
export interface SpenderScripts {
  mandate: PlutusScript;
  periodLimit: PlutusScript;
  feeCap: PlutusScript;
  assetAllow: PlutusScript;
}

export const hashOf = (script: PlutusScript) => resolveScriptHash(script.code, script.version);

export function mandateScript(p: {
  walletHash: string;
  walletTokenName: string;
  owner: string;
  settingsPolicy: string;
  settingsTokenName: string;
}): PlutusScript {
  return {
    code: applyParamsToScript(
      mandateCode(),
      [
        credentialToData({ kind: "script", hash: p.walletHash }),
        p.walletTokenName,
        p.owner,
        p.settingsPolicy,
        p.settingsTokenName,
      ],
      "Mesh",
    ),
    version: plutusVersion,
  };
}

export function mandateStateData(m: MandateState): Data {
  const suppliers = new Map<Data, Data>(
    m.suppliers.map((s) => [s.supplier, mConStr0([s.maxPerInvoice, s.lastNonce])]),
  );
  return mConStr0([suppliers, m.cosignAbove, m.adaPerOutput]);
}

export const payRedeemer = (invoices: SignedInvoice[]): Data =>
  mConStr0([invoices.map(signedInvoiceData)]);

export const manageRedeemer = (): Data => mConStr1([]);

/** The wallet datum: the mandate and period states move, the other spenders hold the marker 0. */
export function walletDatum(s: SpenderScripts, mandate: MandateState, period: PeriodState): WalletDatum {
  const spenders: DelegatedScript[] = [
    { scriptHash: hashOf(s.mandate), data: mandateStateData(mandate) },
    { scriptHash: hashOf(s.periodLimit), data: spendingPeriodStateToData(period) },
    { scriptHash: hashOf(s.feeCap), data: 0 },
    { scriptHash: hashOf(s.assetAllow), data: 0 },
  ];
  return { spenders, depositors: [] };
}

export { smartWalletScript, smartWalletScriptAddress };
