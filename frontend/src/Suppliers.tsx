import { useState } from "react";
import {
  readRows,
  rowProblems,
  rowsFrom,
  SupplierEditor,
  type RowErrors,
  type SupplierRow,
} from "./SupplierEditor";
import { useSession } from "./session";
import { supplierLabel } from "./lib/format";
import { Card, SupplierLimits } from "./ui";

export function Suppliers() {
  const { state, backend, loadFailed } = useSession();
  if (!state)
    return loadFailed ? null : (
      <p role="status">
        {backend.mode === "demo"
          ? "Loading the demo account…"
          : "Reading the account from the chain…"}
      </p>
    );
  if (backend.readOnly)
    return (
      <Card title="Approved suppliers">
        {state.suppliers.map((t) => (
          <section key={t.supplier} aria-label={supplierLabel([t], t.supplier)}>
            <h3>{supplierLabel([t], t.supplier)}</h3>
            <SupplierLimits terms={t} />
          </section>
        ))}
      </Card>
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
  const { state, actOn, busy, canSign, signHint, rememberNames, clearNotice } =
    useSession();
  const [saved] = useState(() => rowsFrom(state?.suppliers ?? []));
  const [rows, setRows] = useState<SupplierRow[]>(saved);
  const [errors, setErrors] = useState<RowErrors[]>([]);
  const [error, setError] = useState<string>();
  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);

  const save = () => {
    const { errors: found, terms } = readRows(rows);
    setErrors(found);
    if (terms === undefined) {
      setError(rowProblems(found)[0]);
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
          account. Removing one sets its limits to zero here, and the change
          takes effect when you save it.
        </p>
        <SupplierEditor
          rows={rows}
          errors={errors}
          onChange={(next) => {
            clearNotice();
            setRows(next);
          }}
        />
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
          disabled={busy || !canSign || !dirty}
          title={signHint}
        >
          Save changes
        </button>
        {dirty ? <span className="muted"> Not saved yet.</span> : null}
      </p>
    </div>
  );
}
