import {
  explorerTx,
  formatAmount,
  formatTime,
  shortHex,
  supplierLabel,
} from "./lib/format";
import { useSession } from "./session";
import { Card } from "./ui";

export function Payments() {
  const { payments, state, backend } = useSession();
  const name = (key: string) => supplierLabel(state?.suppliers, key);
  const rows = [...payments].sort((a, b) => b.time - a.time);
  return (
    <Card title="Payment history">
      {rows.length === 0 ? (
        <p className="muted">No payments yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="stack-table">
            <caption className="sr-only">
              Payments made from the account
            </caption>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Supplier</th>
                <th scope="col">Invoice</th>
                <th scope="col">Amount</th>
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
                  <td data-label="Amount">
                    {formatAmount(p.invoice.unit, p.invoice.amount)}
                  </td>
                  <td data-label="Receipt">
                    {backend.mode === "demo" ? (
                      <span className="mono">
                        {shortHex(p.txHash, 6)} (demo, no receipt)
                      </span>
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
  );
}
