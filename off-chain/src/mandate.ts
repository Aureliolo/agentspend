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
  adaPerOutput: bigint;
  periodMs: number;
}

export interface PeriodState {
  period: number;
  accSpend: number;
}

/** The four spenders a wallet delegates to, with the datum each carries. */
export interface SpenderScripts {
  mandate: PlutusScript;
  periodLimit: PlutusScript;
  feeCap: PlutusScript;
  assetAllow: PlutusScript;
}

/** A decoded Plutus data value, as the indexer's datum decoder returns it. */
export interface Json {
  constructor?: number | bigint;
  fields?: Json[];
  int?: number | bigint;
  bytes?: string;
  map?: { k: Json; v: Json }[];
  list?: Json[];
}

const intOf = (j: Json | undefined) => BigInt(j?.int ?? 0);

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

/** The validator's `MandateState`, field for field. */
export function mandateStateData(m: MandateState): Data {
  const suppliers = new Map<Data, Data>(
    m.suppliers.map((s) => [
      s.supplier,
      mConStr0([
        s.policy,
        s.asset,
        s.maxPerInvoice,
        s.cosignAbove,
        s.maxPerPeriod,
        s.period,
        s.spentInPeriod,
        s.lastNonce,
      ]),
    ]),
  );
  return mConStr0([suppliers, m.adaPerOutput, m.periodMs]);
}

/** Reads the mandate state back from the wallet datum's entry for this script. */
export function decodeMandate(state: Json): MandateState {
  const m = state.fields ?? [];
  return {
    suppliers: (m[0]?.map ?? []).map((e) => {
      const t = e.v.fields ?? [];
      return {
        supplier: e.k.bytes ?? "",
        policy: t[0]?.bytes ?? "",
        asset: t[1]?.bytes ?? "",
        maxPerInvoice: intOf(t[2]),
        cosignAbove: intOf(t[3]),
        maxPerPeriod: intOf(t[4]),
        period: intOf(t[5]),
        spentInPeriod: intOf(t[6]),
        lastNonce: intOf(t[7]),
      };
    }),
    adaPerOutput: intOf(m[1]),
    periodMs: Number(intOf(m[2])),
  };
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
