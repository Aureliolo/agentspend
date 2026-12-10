import type { SupplierSetup, SupplierTerms } from "agentspend-off-chain";
import { assetText, formatAda, parseAmount, parseAsset } from "./lib/format";

export interface SupplierRow {
  supplier: string;
  name: string;
  /** "policy.nameHex", empty for ADA. Every amount below is in this asset. */
  asset: string;
  max: string;
  cosign: string;
  period: string;
}

const show = (ada: boolean, v: bigint) =>
  ada ? formatAda(v).replaceAll(",", "") : v.toString();

export function rowsFrom(terms: SupplierTerms[]): SupplierRow[] {
  return terms.map((t) => {
    const ada = t.policy === "";
    return {
      supplier: t.supplier,
      name: t.name ?? "",
      asset: assetText(t),
      max: show(ada, t.maxPerInvoice),
      cosign: show(ada, t.cosignAbove),
      period: show(ada, t.maxPerPeriod),
    };
  });
}

export function termsFrom(rows: SupplierRow[]): SupplierSetup[] | string {
  const out: SupplierSetup[] = [];
  for (const [n, r] of rows.entries()) {
    const who = `Supplier ${(n + 1).toString()}`;
    const asset = parseAsset(r.asset);
    if (!/^[0-9a-f]{64}$/.test(r.supplier))
      return `${who}: the key must be 64 hex characters`;
    if (asset === undefined)
      return `${who}: write the asset as policyId.assetNameHex, or leave it blank for ADA`;
    const ada = asset.policy === "";
    const [max, cosign, period] = [r.max, r.cosign, r.period].map((v) =>
      parseAmount(v, ada),
    );
    if (max === undefined || cosign === undefined || period === undefined) {
      return `Supplier ${(n + 1).toString()}: enter the three limits as ${ada ? "amounts in ADA" : "whole token amounts"}`;
    }
    if (out.some((t) => t.supplier === r.supplier))
      return `${who}: key listed twice`;
    out.push({
      supplier: r.supplier,
      name: r.name,
      policy: asset.policy,
      asset: asset.asset,
      maxPerInvoice: max,
      cosignAbove: cosign,
      maxPerPeriod: period,
    });
  }
  return out;
}

export function SupplierEditor({
  rows,
  onChange,
}: {
  rows: SupplierRow[];
  onChange: (rows: SupplierRow[]) => void;
}) {
  const edit = (i: number, patch: Partial<SupplierRow>) => {
    onChange(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  };
  const field = (
    i: number,
    r: SupplierRow,
    key: "max" | "cosign" | "period",
    label: string,
    hint?: string,
  ) => (
    <label className="field">
      <span className="field-label">
        {label} ({r.asset.trim() === "" ? "ADA" : "token units"})
      </span>
      <input
        inputMode="decimal"
        value={r[key]}
        onChange={(e) => {
          edit(i, { [key]: e.target.value });
        }}
      />
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
  return (
    <div className="supplier-editor">
      {rows.map((r, i) => (
        <fieldset key={i} className="supplier-row">
          <legend>Supplier {i + 1}</legend>
          <label className="field">
            <span className="field-label">Name (a label only you see)</span>
            <input
              value={r.name}
              onChange={(e) => {
                edit(i, { name: e.target.value });
              }}
            />
          </label>
          <label className="field wide">
            <span className="field-label">Public key (Ed25519, hex)</span>
            <input
              className="mono"
              value={r.supplier}
              spellCheck={false}
              onChange={(e) => {
                edit(i, { supplier: e.target.value.trim().toLowerCase() });
              }}
            />
          </label>
          <label className="field wide">
            <span className="field-label">Asset</span>
            <input
              className="mono"
              value={r.asset}
              spellCheck={false}
              onChange={(e) => {
                edit(i, { asset: e.target.value.trim().toLowerCase() });
              }}
            />
            <span className="field-hint">
              The one asset this supplier invoices in. Blank is ADA, otherwise
              policyId.assetNameHex.
            </span>
          </label>
          {field(i, r, "max", "Max per invoice")}
          {field(
            i,
            r,
            "cosign",
            "Owner co-signs above",
            "An invoice above this needs your signature too.",
          )}
          {field(i, r, "period", "Max per period")}
          <button
            type="button"
            className="btn quiet"
            onClick={() => {
              onChange(rows.filter((_, n) => n !== i));
            }}
          >
            Remove supplier {i + 1}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="btn"
        onClick={() => {
          onChange([
            ...rows,
            {
              supplier: "",
              name: "",
              asset: "",
              max: "",
              cosign: "",
              period: "",
            },
          ]);
        }}
      >
        Add a supplier
      </button>
    </div>
  );
}
