import type { SupplierTerms } from "agentspend-off-chain";
import { formatAda, parseAda } from "./lib/format";

export interface SupplierRow {
  supplier: string;
  name: string;
  max: string;
  lastNonce: bigint;
}

export function rowsFrom(terms: SupplierTerms[]): SupplierRow[] {
  return terms.map((t) => ({
    supplier: t.supplier,
    name: t.name ?? "",
    max: formatAda(t.maxPerInvoice).replaceAll(",", ""),
    lastNonce: t.lastNonce,
  }));
}

export function termsFrom(rows: SupplierRow[]): SupplierTerms[] | string {
  const out: SupplierTerms[] = [];
  for (const [n, r] of rows.entries()) {
    const max = parseAda(r.max);
    if (!/^[0-9a-f]{64}$/.test(r.supplier))
      return `Supplier ${(n + 1).toString()}: the key must be 64 hex characters`;
    if (max === undefined || max === 0n)
      return `Supplier ${(n + 1).toString()}: enter a cap in ADA`;
    if (out.some((t) => t.supplier === r.supplier))
      return `Supplier ${(n + 1).toString()}: key listed twice`;
    out.push({
      supplier: r.supplier,
      name: r.name,
      maxPerInvoice: max,
      lastNonce: r.lastNonce,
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
          <label className="field">
            <span className="field-label">Max per invoice (ADA)</span>
            <input
              inputMode="decimal"
              value={r.max}
              onChange={(e) => {
                edit(i, { max: e.target.value });
              }}
            />
          </label>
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
            { supplier: "", name: "", max: "", lastNonce: 0n },
          ]);
        }}
      >
        Add a supplier
      </button>
    </div>
  );
}
