import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  readRows,
  rowProblems,
  rowsFrom,
  SupplierFields,
  blankRow,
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

function SupplierTable({
  onOpen,
}: {
  onOpen?: ((supplier: string, opener: HTMLElement) => void) | undefined;
}) {
  const { state, backend } = useSession();
  const [now] = useState(Date.now);
  if (!state) return null;
  const { periodCap: cap } = state;
  const periodOver = backend.readOnly === true && cap.periodEnd <= now;
  return (
    <Card title="Approved suppliers" className="fill">
      {onOpen ? (
        <p className="muted">Select a supplier to edit its limits.</p>
      ) : null}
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
                <tr key={t.supplier} className={onOpen ? "pick" : undefined}>
                  <td>
                    {onOpen ? (
                      <button
                        type="button"
                        className="link"
                        onClick={(e) => {
                          onOpen(t.supplier, e.currentTarget);
                        }}
                      >
                        {supplierLabel(state.suppliers, t.supplier)}
                      </button>
                    ) : (
                      supplierLabel(state.suppliers, t.supplier)
                    )}
                  </td>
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

export function Suppliers({ barSlot }: { barSlot: HTMLElement | null }) {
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
      <div className="solo">
        <SupplierTable />
      </div>
    );
  return <SuppliersForm barSlot={barSlot} />;
}

function SuppliersForm({ barSlot }: { barSlot: HTMLElement | null }) {
  const { state, actOn, busy, canSign, signHint, rememberNames, clearNotice } =
    useSession();
  const saved = rowsFrom(state?.suppliers ?? []);
  // The index in the saved list, or the length for a new supplier.
  const [at, setAt] = useState<number>();
  const [draft, setDraft] = useState<SupplierRow>(blankRow());
  const [errors, setErrors] = useState<RowErrors>({});
  const [error, setError] = useState<string>();
  const adding = at === saved.length;
  const dialog = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement>(null);

  const open = (n: number, row: SupplierRow, from: HTMLElement) => {
    opener.current = from;
    clearNotice();
    setAt(n);
    setDraft(row);
    setErrors({});
    setError(undefined);
  };
  const close = () => {
    setAt(undefined);
    opener.current?.focus();
  };
  // The drawer is an aside, so focus moves in when it opens and Escape closes it.
  useEffect(() => {
    if (at === undefined) return undefined;
    dialog.current?.querySelector<HTMLElement>("input, select")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !dialog.current?.closest("[hidden]")) {
        setAt(undefined);
        opener.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [at]);

  const save = () => {
    if (at === undefined) return;
    const next = saved.map((r, n) => (n === at ? draft : r));
    if (adding) next.push(draft);
    const { errors: found, terms } = readRows(next);
    setErrors(found[at] ?? {});
    if (terms === undefined) {
      const mine = Object.values(found[at] ?? {})[0];
      setError(
        mine
          ? `${draft.name.trim() || "This supplier"}: ${mine}`
          : rowProblems(found)[0],
      );
      return;
    }
    setError(undefined);
    void actOn("Update suppliers", (wallet, account) =>
      account.setSuppliers(terms, state?.adaPerOutput ?? 0n, wallet),
    ).then((ok) => {
      if (ok) {
        rememberNames(terms);
        close();
      }
    });
  };

  const original = at === undefined || adding ? undefined : saved[at];
  const dirty =
    original === undefined ||
    JSON.stringify(original) !== JSON.stringify(draft);
  const title = adding ? "New supplier" : "Edit supplier";

  return (
    <div className="solo">
      {barSlot
        ? createPortal(
            <button
              type="button"
              className="btn primary"
              disabled={busy || !canSign}
              title={signHint}
              onClick={(e) => {
                open(saved.length, blankRow(), e.currentTarget);
              }}
            >
              Add supplier
            </button>,
            barSlot,
          )
        : null}
      <SupplierTable
        onOpen={(key, from) => {
          const n = saved.findIndex((r) => r.supplier === key);
          const row = saved[n];
          if (row) open(n, row, from);
        }}
      />
      {at !== undefined ? (
        <div className="drawer" role="dialog" aria-label={title} ref={dialog}>
          <header className="drawer-head">
            <h2>{title}</h2>
            <button
              type="button"
              className="btn quiet close"
              aria-label="Close"
              onClick={close}
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M3 3l10 10M13 3 3 13" />
              </svg>
            </button>
          </header>
          <div className="drawer-body">
            <p className="muted">
              Only invoices signed by this key can be paid, in its own currency
              and within its own limits. A supplier cannot be deleted from the
              account. Setting its limits to zero stops it, and the change takes
              effect when you save.
            </p>
            <div className="supplier-row">
              <SupplierFields
                row={draft}
                errors={errors}
                onChange={(patch) => {
                  clearNotice();
                  setDraft({ ...draft, ...patch });
                }}
              />
            </div>
            {error ? (
              <p role="alert" className="error">
                {error}
              </p>
            ) : null}
          </div>
          <div className="drawer-foot">
            {original ? (
              <button
                type="button"
                className="link danger"
                onClick={() => {
                  setDraft({ ...draft, max: "0", cosign: "0", period: "0" });
                }}
              >
                Set limits to zero
              </button>
            ) : null}
            <span className="bar-gap" />
            <button className="btn" type="button" onClick={close}>
              Cancel
            </button>
            <button
              className="btn primary"
              type="button"
              onClick={save}
              disabled={busy || !canSign || !dirty}
              title={signHint}
            >
              Save
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
