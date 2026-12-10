import { useState } from "react";
import { formatAda, parseAda } from "./lib/format";
import {
  rowsFrom,
  SupplierEditor,
  termsFrom,
  type SupplierRow,
} from "./SupplierEditor";
import { useSession } from "./session";
import { Card, Field } from "./ui";

export function Suppliers() {
  const { state, backend } = useSession();
  if (!state)
    return (
      <p role="status">
        {backend.mode === "demo"
          ? "Loading the demo account…"
          : "Reading the account from the chain…"}
      </p>
    );
  return (
    <SuppliersForm
      key={JSON.stringify(state.suppliers, (_k, v: unknown) =>
        typeof v === "bigint" ? v.toString() : v,
      )}
    />
  );
}

function SuppliersForm() {
  const { state, actOn, busy, canSign } = useSession();
  const [rows, setRows] = useState<SupplierRow[]>(() =>
    rowsFrom(state?.suppliers ?? []),
  );
  const [cosign, setCosign] = useState(() =>
    formatAda(state?.cosignAbove ?? 0n).replaceAll(",", ""),
  );
  const [error, setError] = useState<string>();

  const save = () => {
    const terms = termsFrom(rows);
    const above = parseAda(cosign);
    if (typeof terms === "string") {
      setError(terms);
      return;
    }
    if (above === undefined) {
      setError("The co-sign threshold must be an amount in ADA");
      return;
    }
    setError(undefined);
    void actOn("Update suppliers", (wallet, account) =>
      account.setSuppliers(terms, above, state?.adaPerOutput ?? 0n, wallet),
    );
  };

  return (
    <div className="stack">
      <Card title="Approved suppliers">
        <p className="muted">
          Only invoices signed by these keys can be paid. Removing a supplier
          takes effect on the next transaction.
        </p>
        <SupplierEditor rows={rows} onChange={setRows} />
      </Card>
      <Card title="Co-signing">
        <Field
          label="Owner co-signs above (ADA)"
          hint="An invoice above this needs your signature as well as the agent's."
        >
          <input
            inputMode="decimal"
            value={cosign}
            onChange={(e) => {
              setCosign(e.target.value);
            }}
          />
        </Field>
      </Card>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <p>
        <button
          className="btn primary"
          type="button"
          onClick={save}
          disabled={busy || !canSign}
        >
          Save changes
        </button>
      </p>
    </div>
  );
}
