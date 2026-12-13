import type { SupplierSetup, SupplierTerms } from "agentspend-off-chain";
import {
  ADA_ERROR,
  assetText,
  formatAda,
  parseAmount,
  parseAsset,
} from "./lib/format";
import { Field } from "./ui";

export interface SupplierRow {
  supplier: string;
  name: string;
  /** "policy.nameHex", empty for ADA. Every amount below is in this asset. */
  asset: string;
  max: string;
  cosign: string;
  period: string;
  /** Already on the account, so it cannot be deleted, only stopped. */
  existing?: boolean;
}

export type RowErrors = Partial<
  Record<"supplier" | "asset" | "max" | "cosign" | "period", string>
>;

const isZero = (v: string): boolean => /^0+(\.0*)?$/.test(v.trim());

export const blankRow = (): SupplierRow => ({
  supplier: "",
  name: "",
  asset: "",
  max: "",
  cosign: "",
  period: "",
});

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
      existing: true,
    };
  });
}

/** Per-row errors, and the terms when no row has one. */
export function readRows(rows: SupplierRow[]): {
  errors: RowErrors[];
  terms: SupplierSetup[] | undefined;
} {
  const terms: SupplierSetup[] = [];
  const errors = rows.map((r, n) => {
    const e: RowErrors = {};
    const asset = parseAsset(r.asset);
    if (!/^[0-9a-f]{64}$/.test(r.supplier))
      e.supplier = "The key must be 64 hex characters";
    else if (rows.findIndex((o) => o.supplier === r.supplier) !== n)
      e.supplier = "This key is listed twice";
    if (asset === undefined)
      e.asset = "Write policyId.assetNameHex, or leave blank for ADA";
    const ada = asset?.policy === "";
    const [max, cosign, period] = (["max", "cosign", "period"] as const).map(
      (k) => {
        const v = asset && parseAmount(r[k], ada);
        if (asset && v === undefined)
          e[k] = ada ? ADA_ERROR : "Enter a whole number";
        return v;
      },
    );
    if (
      Object.keys(e).length === 0 &&
      asset &&
      max !== undefined &&
      cosign !== undefined &&
      period !== undefined
    )
      terms.push({
        supplier: r.supplier,
        name: r.name,
        policy: asset.policy,
        asset: asset.asset,
        maxPerInvoice: max,
        cosignAbove: cosign,
        maxPerPeriod: period,
      });
    return e;
  });
  return { errors, terms: terms.length === rows.length ? terms : undefined };
}

export const rowProblems = (errors: RowErrors[]): string[] =>
  errors.flatMap((r, n) =>
    Object.values(r).map((m) => `Supplier ${(n + 1).toString()}: ${m}`),
  );

/** The fields of one supplier, shared by the onboarding list and the Suppliers drawer. */
export function SupplierFields({
  row: r,
  errors = {},
  onChange,
}: {
  row: SupplierRow;
  errors?: RowErrors;
  onChange: (patch: Partial<SupplierRow>) => void;
}) {
  const field = (
    key: "max" | "cosign" | "period",
    label: string,
    hint?: string,
  ) => (
    <Field
      label={`${label} (${r.asset.trim() === "" ? "ADA" : "token units"})`}
      {...(hint ? { hint } : {})}
      error={errors[key]}
    >
      <input
        inputMode="decimal"
        value={r[key]}
        onChange={(e) => {
          onChange({ [key]: e.target.value });
        }}
      />
    </Field>
  );
  return (
    <>
      <Field label="Name (a label only you see)">
        <input
          value={r.name}
          onChange={(e) => {
            onChange({ name: e.target.value });
          }}
        />
      </Field>
      <Field label="Supplier ID (public key, hex)" wide error={errors.supplier}>
        <input
          className="mono"
          value={r.supplier}
          spellCheck={false}
          onChange={(e) => {
            onChange({ supplier: e.target.value.trim().toLowerCase() });
          }}
        />
      </Field>
      <Field
        label="Currency"
        wide
        hint="The one currency this supplier invoices in. Blank is ADA, otherwise policyId.assetNameHex."
        error={errors.asset}
      >
        <input
          className="mono"
          value={r.asset}
          spellCheck={false}
          onChange={(e) => {
            onChange({ asset: e.target.value.trim().toLowerCase() });
          }}
        />
      </Field>
      {field("max", "Max per invoice")}
      {field(
        "cosign",
        "Owner co-signs above",
        "An invoice above this needs your signature too.",
      )}
      {field("period", "Max per period")}
      {r.existing && [r.max, r.cosign, r.period].every(isZero) ? (
        <p className="muted wide">
          Stopped: every limit is zero, so no invoice from this supplier can be
          paid.
        </p>
      ) : null}
    </>
  );
}

export function SupplierEditor({
  rows,
  errors = [],
  onChange,
}: {
  rows: SupplierRow[];
  errors?: RowErrors[];
  onChange: (rows: SupplierRow[]) => void;
}) {
  return (
    <div className="supplier-editor">
      {rows.map((r, i) => (
        <fieldset key={i} className="supplier-row">
          <legend>Supplier {i + 1}</legend>
          <SupplierFields
            row={r}
            errors={errors[i] ?? {}}
            onChange={(patch) => {
              onChange(rows.map((o, n) => (n === i ? { ...o, ...patch } : o)));
            }}
          />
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
          onChange([...rows, blankRow()]);
        }}
      >
        Add a supplier
      </button>
    </div>
  );
}
