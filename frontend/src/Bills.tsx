import type { ReactNode } from "react";
import {
  explorerTx,
  formatAmount,
  formatTime,
  invoiceUnit,
  shortHex,
  supplierLabel,
} from "./lib/format";
import { useSession } from "./session";
import { Card } from "./ui";

/** The payment history, with the pay-as-the-agent tool beside it when there is one. */
export function Bills({ tool }: { tool?: ReactNode }) {
  const { payments, state, backend } = useSession();
  const name = (key: string) => supplierLabel(state?.suppliers, key);
  const first = state?.suppliers[0];
  const rows = [...payments].sort((a, b) => b.time - a.time);
  return (
    <div className={tool ? "split bills" : "split"}>
      <Card title="Payment history" className="fill">
        {rows.length === 0 ? (
          <p className="muted">No payments yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="grid-table stack-table">
              <caption className="sr-only">
                Payments made from the account
              </caption>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Invoice</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr
                    key={`${p.txHash}-${p.invoice.supplier}-${p.invoice.nonce.toString()}`}
                  >
                    <td data-label="When">{formatTime(p.time)}</td>
                    <td data-label="Supplier">{name(p.invoice.supplier)}</td>
                    <td data-label="Invoice">#{p.invoice.nonce.toString()}</td>
                    <td data-label="Amount" className="num">
                      {formatAmount(p.invoice.unit, p.invoice.amount)}
                    </td>
                    <td data-label="Receipt">
                      {backend.mode === "demo" ? (
                        <span>{shortHex(p.txHash, 6)} (demo, no receipt)</span>
                      ) : (
                        <a
                          href={explorerTx(p.txHash)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {shortHex(p.txHash, 6)}
                          <span className="sr-only"> (opens the explorer)</span>
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {tool ? (
        <div className="side">
          <p className="muted">
            To try an attack,{" "}
            {first
              ? `with ${first.name ?? "the first supplier"}, sign more than ${formatAmount(invoiceUnit(first), first.maxPerInvoice)}, its cap per invoice`
              : "sign an amount above the supplier's cap per invoice"}
            , or use a key that is not approved.
          </p>
          {tool}
        </div>
      ) : null}
    </div>
  );
}
