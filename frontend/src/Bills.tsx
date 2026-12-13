import { useState, type ReactNode } from "react";
import {
  buildFeed,
  billStatus,
  type BillStatus,
  type FeedItem,
} from "./lib/feed";
import {
  explorerTx,
  formatAmount,
  invoiceUnit,
  REASON_TEXT,
  shortHex,
  supplierLabel,
} from "./lib/format";
import { useSession } from "./session";
import { Card, Time } from "./ui";

type Tab = "all" | BillStatus;

const TABS: [Tab, string][] = [
  ["all", "All"],
  ["paid", "Paid"],
  ["refused", "Refused"],
  ["cosign", "Needs co-sign"],
];

const STATUS_LABEL: Record<BillStatus, string> = {
  paid: "Paid",
  cosign: "Needs co-sign",
  refused: "Refused",
};

function itemFields(item: FeedItem) {
  return item.kind === "paid"
    ? {
        who: item.payment.invoice.supplier,
        nonce: item.payment.invoice.nonce,
        unit: item.payment.invoice.unit,
        amount: item.payment.invoice.amount,
        txHash: item.payment.txHash,
      }
    : {
        who: item.attempt.supplier,
        nonce: item.attempt.nonce,
        unit: item.attempt.unit,
        amount: item.attempt.amount,
        txHash: item.attempt.txHash,
      };
}

const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;

/** Every bill the agent tried, paid or not, filtered by status, with the sign-by-hand tool beside it. */
export function Bills({ tool }: { tool?: ReactNode }) {
  const { payments, attempts, state, backend } = useSession();
  const [tab, setTab] = useState<Tab>("all");
  const name = (key: string) => supplierLabel(state?.suppliers, key);
  const feed = buildFeed(payments, attempts);
  const rows = feed.filter((i) => tab === "all" || billStatus(i) === tab);
  const demo = backend.mode === "demo";
  const first = state?.suppliers[0];
  const hasReceipts = !demo && rows.some((i) => itemFields(i).txHash);
  const csv = [
    ["When (UTC)", "Supplier", "Invoice", "Amount", "Status", "Receipt"],
    ...rows.map((i) => {
      const f = itemFields(i);
      return [
        new Date(i.time).toISOString(),
        name(f.who),
        f.nonce.toString(),
        formatAmount(f.unit, f.amount),
        STATUS_LABEL[billStatus(i)],
        f.txHash ?? "",
      ];
    }),
  ]
    .map((r) => r.map(quote).join(","))
    .join("\n");

  return (
    <div className={tool ? "split bills" : "solo"}>
      <Card
        title="Bills"
        className="fill"
        action={
          <a
            className="btn"
            download="bills.csv"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}
            aria-disabled={rows.length === 0}
          >
            Export CSV
          </a>
        }
      >
        <div role="tablist" aria-label="Bill status" className="tabs">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? "tab on" : "tab"}
              onClick={() => {
                setTab(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {demo ? (
          <p className="muted">
            Bills here are simulated, so they carry no receipt.
          </p>
        ) : null}
        {rows.length === 0 ? (
          <p className="muted">No bills here yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="grid-table stack-table">
              <caption className="sr-only">
                Bills the agent paid or tried to pay
              </caption>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Invoice</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">Status</th>
                  {hasReceipts ? <th scope="col">Receipt</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const f = itemFields(i);
                  const status = billStatus(i);
                  return (
                    <tr key={i.key}>
                      <td data-label="When">
                        <Time ms={i.time} />
                      </td>
                      <td data-label="Supplier">{name(f.who)}</td>
                      <td data-label="Invoice">#{f.nonce.toString()}</td>
                      <td data-label="Amount" className="num">
                        {formatAmount(f.unit, f.amount)}
                      </td>
                      <td data-label="Status">
                        <span className={`pill ${status}`}>
                          {STATUS_LABEL[status]}
                        </span>
                        {i.kind === "refused" ? (
                          <span className="feed-note muted">
                            {i.attempt.reasons
                              .map((r) => REASON_TEXT[r])
                              .join(" ")}
                          </span>
                        ) : null}
                      </td>
                      {hasReceipts ? (
                        <td data-label="Receipt">
                          {f.txHash !== undefined ? (
                            <a
                              href={explorerTx(f.txHash)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {shortHex(f.txHash, 6)}
                              <span className="sr-only">
                                {" "}
                                (opens the explorer)
                              </span>
                            </a>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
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
