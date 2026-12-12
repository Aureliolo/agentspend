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

export function Activity() {
  const { payments, attempts, state, backend, startedAt } = useSession();
  const name = (key: string) => supplierLabel(state?.suppliers, key);
  const feed = buildFeed(payments, attempts);
  return (
    <Card title="What the agent is doing">
      <p className="muted">
        {backend.mode === "demo"
          ? "The agent's inbox. Each invoice you submit as the agent in the Supplier tool tab lands here, paid or refused, with the rule that decided it. Payments marked Seeded came with the demo account."
          : backend.readOnly
            ? "A snapshot of the chain taken when this site was built. Paid invoices come from the chain. Each refused attempt is a failed transaction on chain that took only its collateral. The reason shown is the off-chain package's own check of the same invoice. The chain records no reason."
            : "Updates every few seconds. Paid invoices come from the chain. Refusals show why the rules said no."}
      </p>
      {feed.length > 0 ? (
        <div className="timeline" aria-hidden="true">
          {[...feed].reverse().map((item) => (
            <span key={item.key} className={`tick ${item.kind}`} />
          ))}
        </div>
      ) : null}
      {feed.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <ol className="feed" aria-live="polite">
          {feed.map((item) => {
            const seeded = backend.mode === "demo" && item.time < startedAt;
            return (
              <li
                key={item.key}
                className={`feed-item ${item.kind}${seeded ? " seeded" : ""}`}
              >
                <span className="pill">
                  {seeded
                    ? "Seeded"
                    : item.kind === "paid"
                      ? "Paid"
                      : "Refused"}
                </span>
                {item.kind === "paid" ? (
                  <span className="feed-main">
                    {formatAmount(
                      item.payment.invoice.unit,
                      item.payment.invoice.amount,
                    )}{" "}
                    to {name(item.payment.invoice.supplier)}, invoice #
                    {item.payment.invoice.nonce.toString()}
                  </span>
                ) : (
                  <span className="feed-main">
                    {formatAmount(item.attempt.unit, item.attempt.amount)} to{" "}
                    {name(item.attempt.supplier)}, invoice #
                    {item.attempt.nonce.toString()}
                    <span className="feed-reason muted">
                      {item.attempt.reasons
                        .map((r) => REASON_TEXT[r])
                        .join(" ")}
                    </span>
                  </span>
                )}
                <span className="feed-meta">
                  <time dateTime={new Date(item.time).toISOString()}>
                    {formatTime(item.time)}
                  </time>
                  {item.kind === "refused" &&
                  item.attempt.txHash !== undefined ? (
                    <a
                      href={explorerTx(item.attempt.txHash)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {shortHex(item.attempt.txHash, 6)}
                      <span className="sr-only"> (opens the explorer)</span>
                    </a>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
