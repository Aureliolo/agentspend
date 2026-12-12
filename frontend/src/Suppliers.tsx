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
import {
  formatAmount,
  invoiceUnit,
  shortHex,
  spentInPeriod,
  supplierLabel,
} from "./lib/format";
import { Card } from "./ui";

function SupplierTable() {
  const { state, backend } = useSession();
  const [now] = useState(Date.now);
  if (!state) return null;
  const { periodCap: cap } = state;
  const periodOver = backend.readOnly === true && cap.periodEnd <= now;
  return (
    <Card title="Approved suppliers" className="fill">
      <div className="table-wrap">
        <table className="grid-table">
          <caption className="sr-only">
            Approved suppliers and their limits
          </caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Key</th>
              <th scope="col" className="num">
                Max per invoice
              </th>
              <th scope="col" className="num">
                Owner co-signs above
              </th>
              <th scope="col" className="num">
                Max per period
              </th>
              <th scope="col" className="num">
                Spent
              </th>
            </tr>
          </thead>
          <tbody>
            {state.suppliers.map((t) => {
              const unit = invoiceUnit(t);
              return (
                <tr key={t.supplier}>
                  <td>{supplierLabel(state.suppliers, t.supplier)}</td>
                  <td className="mono">{shortHex(t.supplier, 6)}</td>
                  <td className="num">{formatAmount(unit, t.maxPerInvoice)}</td>
                  <td className="num">{formatAmount(unit, t.cosignAbove)}</td>
                  <td className="num">{formatAmount(unit, t.maxPerPeriod)}</td>
                  <td className="num">
                    {formatAmount(
                      unit,
                      spentInPeriod(t, cap.periodMs, now, periodOver),
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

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
      <div className="split">
        <SupplierTable />
      </div>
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
    <div className="split bills">
      <SupplierTable />
      <div className="side editor">
        <Card title="Edit suppliers" className="fill">
          <p className="muted">
            Only invoices signed by these keys can be paid, each in its own
            asset and within its own limits. A supplier cannot be deleted from
            the account. Removing one sets its limits to zero here, and the
            change takes effect when you save it.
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
        <p className="row">
          <button
            className="btn primary"
            type="button"
            onClick={save}
            disabled={busy || !canSign || !dirty}
            title={signHint}
          >
            Save changes
          </button>
          {dirty ? <span className="muted">Not saved yet.</span> : null}
        </p>
      </div>
    </div>
  );
}
