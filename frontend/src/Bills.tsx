import type { ReactNode } from "react";
import {
  buildFeed,
  billStatus,
  type BillStatus,
  type BillTab,
  type FeedItem,
} from "./lib/feed";
import {
  billSupplier,
  explorerTx,
  formatAmount,
  REASON_TEXT,
  shortHex,
} from "./lib/format";
import { useSession } from "./session";
import { Tabs, tabPanel } from "./Tabs";
import { Time } from "./ui";

const TABS: [BillTab, string][] = [
  ["all", "All"],
  ["paid", "Paid"],
  ["refused", "Refused"],
  ["cosign", "Needs co-sign"],
];

const EMPTY: Record<BillTab, string> = {
  all: "No bills yet.",
  paid: "No bills have been paid yet.",
  refused: "No bills have been refused.",
  cosign: "No bills need your co-signature.",
};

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

// A cell that starts with one of these is read as a formula by a spreadsheet.
const quote = (s: string) =>
  `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;

/** The rows of the bills register. The compact form is the Overview's short preview. */
export function BillsTable({
  rows,
  compact = false,
}: {
  rows: FeedItem[];
  compact?: boolean;
}) {
  const { state, backend, startedAt } = useSession();
  const demo = backend.mode === "demo";
  const seeded = (i: FeedItem) => demo && i.time < startedAt;
  const hasReceipts =
    !compact && !demo && rows.some((i) => itemFields(i).txHash);
  const who = (key: string) => billSupplier(state?.suppliers, key);
  return (
    <>
      {rows.some(seeded) ? (
        <p className="muted note">
          The oldest rows are the demo account's starting history.
        </p>
      ) : null}
      <div className="table-wrap">
        <table className="grid-table bills-table stack-table">
          <caption className="sr-only">
            Bills the agent paid or tried to pay
          </caption>
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Supplier</th>
              {compact ? null : <th scope="col">Invoice</th>}
              <th scope="col" className="num">
                Amount
              </th>
              <th scope="col">Status</th>
              {compact ? null : <th scope="col">Reason</th>}
              {hasReceipts ? <th scope="col">Receipt</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const f = itemFields(i);
              const status = billStatus(i);
              const reasons = i.kind === "refused" ? i.attempt.reasons : [];
              const [first, ...more] = reasons;
              return (
                <tr
                  key={i.key}
                  className={`feed-item ${i.kind}${seeded(i) ? " seeded" : ""}`}
                >
                  <td data-label="When" className="when">
                    <Time ms={i.time} />
                  </td>
                  <td data-label="Supplier" className="who" title={f.who}>
                    {who(f.who)}
                    {compact ? (
                      <span className="muted"> #{f.nonce.toString()}</span>
                    ) : null}
                  </td>
                  {compact ? null : (
                    <td data-label="Invoice" className="inv">
                      #{f.nonce.toString()}
                    </td>
                  )}
                  <td data-label="Amount" className="num">
                    {formatAmount(f.unit, f.amount)}
                  </td>
                  <td data-label="Status" className="status">
                    <span className={`pill ${status}`}>
                      {STATUS_LABEL[status]}
                    </span>
                  </td>
                  {compact ? null : (
                    <td data-label="Reason" className="reason muted">
                      {first ? REASON_TEXT[first] : null}
                      {more.length > 0 ? (
                        <details className="more">
                          <summary>+{more.length.toString()} more</summary>
                          <ul>
                            {more.map((r) => (
                              <li key={r}>{REASON_TEXT[r]}</li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </td>
                  )}
                  {hasReceipts ? (
                    <td data-label="Receipt" className="receipt">
                      {f.txHash !== undefined ? (
                        <a
                          href={explorerTx(f.txHash)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {shortHex(f.txHash, 6)}
                          <span className="sr-only"> (opens the explorer)</span>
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
    </>
  );
}

/** Every bill the agent tried, paid or not, filtered by status. A live account also gets the sign-by-hand tool. */
export function Bills({
  tab,
  onTab,
  tool,
}: {
  tab: BillTab;
  onTab: (tab: BillTab) => void;
  tool?: ReactNode;
}) {
  const { payments, attempts, state, backend } = useSession();
  const feed = buildFeed(payments, attempts);
  const rows = feed.filter((i) => tab === "all" || billStatus(i) === tab);
  const hasReceipts =
    backend.mode !== "demo" && rows.some((i) => itemFields(i).txHash);
  const name = (key: string) => billSupplier(state?.suppliers, key);
  const csv = [
    [
      "When (UTC)",
      "Supplier",
      "Invoice",
      "Amount",
      "Status",
      "Reason",
      ...(hasReceipts ? ["Receipt"] : []),
    ],
    ...rows.map((i) => {
      const f = itemFields(i);
      return [
        new Date(i.time).toISOString(),
        name(f.who),
        f.nonce.toString(),
        formatAmount(f.unit, f.amount),
        STATUS_LABEL[billStatus(i)],
        (i.kind === "refused" ? i.attempt.reasons : [])
          .map((r) => REASON_TEXT[r])
          .join("; "),
        ...(hasReceipts ? [f.txHash ?? ""] : []),
      ];
    }),
  ]
    .map((r) => r.map(quote).join(","))
    .join("\n");

  return (
    <div className={tool ? "split bills" : "solo"}>
      <section className="card fill">
        <header className="card-head toolbar">
          <Tabs
            label="Bill status"
            base="bills"
            tabs={TABS}
            value={tab}
            onChange={onTab}
          />
          {rows.length === 0 ? (
            <button type="button" className="btn" disabled>
              Export CSV
            </button>
          ) : (
            <a
              className="btn"
              download="bills.csv"
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}
            >
              Export CSV
            </a>
          )}
        </header>
        <div className="card-body" {...tabPanel("bills", tab)}>
          {backend.readOnly && tab !== "paid" ? (
            <p className="muted note">
              A refused bill is a failed transaction that took only its
              collateral. The reason is the off-chain code's own check of the
              same invoice. The chain records no reason.
            </p>
          ) : null}
          {rows.length === 0 ? (
            <p className="muted">{EMPTY[tab]}</p>
          ) : (
            <BillsTable rows={rows} />
          )}
        </div>
      </section>
      {tool ? <div className="side">{tool}</div> : null}
    </div>
  );
}
