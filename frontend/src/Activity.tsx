import { buildFeed } from "./lib/feed";
import {
  explorerTx,
  formatAmount,
  formatTime,
  REASON_TEXT,
  shortHex,
  supplierLabel,
} from "./lib/format";
import { useSession } from "./session";
import { Card } from "./ui";

/** The paid and refused items, newest first. */
export function FeedList({ limit, live }: { limit?: number; live?: boolean }) {
  const { payments, attempts, state, backend, startedAt } = useSession();
  const name = (key: string) => supplierLabel(state?.suppliers, key);
  const feed = buildFeed(payments, attempts).slice(0, limit);
  if (feed.length === 0) return <p className="muted">Nothing yet.</p>;
  return (
    <div className="table-wrap">
      <table className="grid-table" aria-live={live ? "polite" : undefined}>
        <caption className="sr-only">Paid and refused invoices</caption>
        <thead>
          <tr>
            <th scope="col">Result</th>
            <th scope="col">Supplier and invoice</th>
            <th scope="col" className="num">
              Amount
            </th>
            <th scope="col">When</th>
            <th scope="col">Receipt</th>
          </tr>
        </thead>
        <tbody>
          {feed.map((item) => {
            const paid = item.kind === "paid";
            const txHash = paid
              ? backend.mode === "demo"
                ? undefined
                : item.payment.txHash
              : item.attempt.txHash;
            const seeded = backend.mode === "demo" && item.time < startedAt;
            const who = paid
              ? item.payment.invoice.supplier
              : item.attempt.supplier;
            const nonce = paid
              ? item.payment.invoice.nonce
              : item.attempt.nonce;
            return (
              <tr
                key={item.key}
                className={`feed-item ${item.kind}${seeded ? " seeded" : ""}`}
              >
                <td>
                  <span className="pill">
                    {paid
                      ? "Paid"
                      : item.attempt.reasons.length === 1 &&
                          item.attempt.reasons[0] === "needs-owner-cosign"
                        ? "Needs co-sign"
                        : "Refused"}
                  </span>
                </td>
                <td>
                  {name(who)}, invoice #{nonce.toString()}
                  {paid ? null : (
                    <ul className="feed-reason muted">
                      {item.attempt.reasons.map((r) => (
                        <li key={r}>{REASON_TEXT[r]}</li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="num">
                  {paid
                    ? formatAmount(
                        item.payment.invoice.unit,
                        item.payment.invoice.amount,
                      )
                    : formatAmount(item.attempt.unit, item.attempt.amount)}
                </td>
                <td>
                  <time dateTime={new Date(item.time).toISOString()}>
                    {formatTime(item.time)}
                  </time>
                  {seeded ? (
                    <span className="feed-note muted">
                      Starting demo history
                    </span>
                  ) : null}
                </td>
                <td>
                  {txHash !== undefined ? (
                    <a
                      href={explorerTx(txHash)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {shortHex(txHash, 6)}
                      <span className="sr-only"> (opens the explorer)</span>
                    </a>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Activity() {
  const { backend } = useSession();
  return (
    <Card title="What the agent is doing" className="fill">
      <p className="muted">
        {backend.mode === "demo"
          ? "The agent's inbox. Each invoice the agent tries to pay lands here, paid or refused, with the rule that decided it. The oldest rows are the demo account's starting history."
          : backend.readOnly
            ? "A snapshot of the chain taken when this site was built. Paid invoices come from the chain. Each refused attempt is a failed transaction on chain that took only its collateral. The reason shown is the off-chain package's own check of the same invoice. The chain records no reason."
            : "Updates every few seconds. Paid invoices come from the chain. Refusals show why the rules said no."}
      </p>
      <FeedList live />
    </Card>
  );
}
