import { useState } from "react";
import {
  rowsFrom,
  SupplierEditor,
  termsFrom,
  type SupplierRow,
} from "./SupplierEditor";
import { useSession } from "./session";
import { Card } from "./ui";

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
  const { state, actOn, busy, canSign, rememberNames } = useSession();
  const [rows, setRows] = useState<SupplierRow[]>(() =>
    rowsFrom(state?.suppliers ?? []),
  );
  const [error, setError] = useState<string>();

  const save = () => {
    const terms = termsFrom(rows);
    if (typeof terms === "string") {
      setError(terms);
      return;
    }
    setError(undefined);
    void actOn("Update suppliers", (wallet, account) =>
      account.setSuppliers(terms, state?.adaPerOutput ?? 0n, wallet),
    ).then((ok) => {
      if (ok) rememberNames(terms);
    });
  };

  return (
    <div className="stack">
      <Card title="Approved suppliers">
        <p className="muted">
          Only invoices signed by these keys can be paid, each in its own asset
          and within its own limits. A supplier cannot be deleted from the
          account. Removing one sets its limits to zero, which stops its
          invoices.
        </p>
        <SupplierEditor rows={rows} onChange={setRows} />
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
